// 车辆记录统一流水页（加油 / 保养 / 维修 / 支出），支持分页与下拉刷新
import { getStorage } from '../../store/index';
import { listRefuels, getConsumptions, removeRefuel } from '../../services/refuel.service';
import { listMaintains, listMaintainHandles, listMaintainLogs, removeMaintainHandle } from '../../services/maintain-record.service';
import { listRepairs, removeRepair } from '../../services/repair.service';
import { listCosts, listCategories, removeCost } from '../../services/cost.service';
import { displayIcon, isImageIcon } from '../../utils/icons';
import { getCar, listCars } from '../../services/car.service';
import { formatDateTime, formatDate, parsePageRange, inRange } from '../../utils/date';
import { resolveAgentParams, safeDecode } from '../../utils/agent-handoff';
import { Cost, FuelConsumption, RefuelLog } from '../../types/models';

type TabKey = 'all' | 'fuel' | 'maintain' | 'repair' | 'cost';

const PAGE_SIZE = 20;

const TAB_FIELD: Record<TabKey, string> = {
  // 「全部」是四类合并的时间倒序流水：用户问「有哪些记录」时看这个，
  // 猜成某一个 Tab（以前默认加油）会少一半记录
  all: 'mergedRecords',
  fuel: 'fuelRecords',
  maintain: 'maintainRecords',
  repair: 'repairRecords',
  cost: 'costRecords'
};

/** Tab 中文名：页头显示「车名 · 支出」，让用户一眼知道在看什么 */
const TAB_LABEL: Record<TabKey, string> = {
  all: '全部',
  fuel: '加油',
  maintain: '保养',
  repair: '维修',
  cost: '支出'
};

Page({
  data: {
    carId: '',
    activeTab: 'fuel',
    recordNoun: '加油',
    /** 全部 Tab：四类合并后的流水 */
    mergedRecords: [] as any[],
    fuelRecords: [] as any[],
    maintainRecords: [] as any[],
    repairRecords: [] as any[],
    costRecords: [] as any[],
    hasMore: false,
    total: 0,
    /** 接力带来的筛选说明（空字符串表示未筛选） */
    filterText: '',
    /** 页头上下文：车名 · Tab（空表示未指定车） */
    headerText: '',
    /** 接力带了车 id 但库里没有这辆车 */
    carMissing: false,
    /** 普通用户筛选面板 */
    filterOpen: false,
    /** 面板里选中的类别（多选，仅支出 Tab 生效） */
    pickCategories: [] as string[],
    /** 面板里选中的时间档：month / lastMonth / recent30 / custom */
    pickTime: '' as string,
    pickStart: '',
    pickEnd: '',
    /** 可选类别：带选中态，模板直接读 item.on */
    categoryOptions: [] as Array<{ name: string; on: boolean }>,
    /** 当前是否有生效的筛选（用于入口红点） */
    hasFilter: false
  },
  onLoad(options: Record<string, string>) {
    // 三层兜底：URL → handoff.query → handoff.payload（平台不保证 query 送达）
    const { params: q } = resolveAgentParams(this, options);

    /**
     * 写操作接力到这里，按参数分流（mcp 里一个接口只能声明一个 landing 页）：
     *   ask=1            → 还没确定哪辆车：转「我的车辆」让用户选（不能停在记录页）
     *   ask=1&carId=…    → 已确定车（用户补了车名）：直接进「记一笔」，别再让他选一遍
     *   go=maintain-manage → 保养项缺失：转「保养项管理」补项
     *   new=1            → 刚记完一笔：停在对应 Tab 并滚到最新一条
     */
    if (q.ask === '1') {
      /**
       * 用户已经说了是哪辆车 → 直接进记账页，别再让他选一遍。
       *
       * 车 id 有两个来源：
       *   ① payload 的 carId（精确）
       *   ② payload 的 carName（写接口的追问分支只传了车名，需要反查）
       *
       * 之前只认 carId，导致「我想给 CRV 记加油」追问后仍落到车辆列表。
       */
      let askedCar = q.carId ? safeDecode(q.carId) : '';
      const nameHint = q.carName ? safeDecode(q.carName) : '';
      if (!askedCar && nameHint) {
        const cars = listCars(getStorage()).filter(c => !c.deleted);
        const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
        const exact = cars.filter(c => norm(c.name) === norm(nameHint));
        const fuzzy = cars.filter(c => norm(c.name).includes(norm(nameHint)) || norm(nameHint).includes(norm(c.name)));
        // 只有唯一命中才认；多辆就让用户选，不能静默挑第一辆
        const hit = exact.length === 1 ? exact[0] : fuzzy.length === 1 ? fuzzy[0] : null;
        if (hit) askedCar = hit.sourceId;
      }
      if (askedCar) {
        const tab = q.tab && ['cost', 'fuel', 'maintain', 'repair'].includes(q.tab) ? q.tab : 'cost';
        wx.redirectTo({ url: `/pages/entry/index?carId=${encodeURIComponent(askedCar)}&tab=${tab}` });
        return;
      }
      wx.switchTab({ url: '/pages/index/index' });
      return;
    }
    // 兼容旧版 addMaintain 的接力（section=maintain）：统一转到记录页的保养 Tab
    if (q.section === 'maintain' && q.id) {
      wx.redirectTo({ url: `/pages/records/index?id=${encodeURIComponent(safeDecode(q.id))}&tab=maintain&new=1` });
      return;
    }
    if (q.go === 'maintain-manage' && q.id) {
      // handoff 的 query 由接口 encode，平台不解码，这里先解再转
      wx.redirectTo({ url: `/pages/maintain-manage/index?id=${safeDecode(q.id)}` });
      return;
    }

    const storage = getStorage();

    /**
     * 接力参数：车名 / 类别 / 区间。
     *
     * 之前这里只认 id 和 tab，AI 接力带过来的筛选条件全被丢掉，
     * 用户点进去看到的是默认列表——「调出来一个空白页面」就是这么来的。
     */
    const carName = q.carName ? safeDecode(q.carName) : '';
    // 必须解码：接力带的 id 是 encodeURIComponent 过的（含冒号），
    // 不解码就查不到车，整个列表变成空态——这正是「落进去空白」的成因之一
    let carId = q.id ? safeDecode(q.id) : '';
    if (!carId && carName) {
      // 宽松匹配：接力传的是用户看到的车名，可能与库里差一个空格
      const hit = listCars(storage).find(
        c => c.name === carName || c.name.replace(/\s/g, '') === carName.replace(/\s/g, '')
      );
      carId = hit ? hit.sourceId : '';
    }

    const category = q.category ? safeDecode(q.category) : '';

    // 区间统一走 parsePageRange（兼容 start/end 与 rangeType+年月两种写法，
    // 且正确区分「全部时间」——原来这里漏判 all，会静默变成不过滤）
    const range = parsePageRange(q);
    const start = range.start;
    const end = range.end;

    (this as any)._filter = { start, end, categories: category ? [category] : [] };
    // 拆成两段存：类别只对「支出」Tab 生效，切到加油时筛选条不该还写着类别。
    // 不含车名——车名已经在页头显示，重复一次会把筛选条挤满
    (this as any)._filterCat = category;
    (this as any)._filterRangeText = q.start && q.end ? range.label : '';
    // 刚记完一笔：进页面后滚到最新一条（列表按时间倒序，最新在最上）
    (this as any)._scrollNew = q.new === '1';

    const rangeText = q.start && q.end ? `${q.start.slice(5)} ~ ${q.end.slice(5)}` : '';
    const filterText = [carName, category, rangeText].filter(Boolean).join(' · ');

    // tab 优先；早期接口只传 type（cost/fuel/maintain/repair），一并兼容——
    // 「上个月的支出记录」以前就是被这处丢掉的，落到了「加油」Tab
    // 没传类型（用户只说「记录」「支出记录」而模型没给 type）→ 落「全部」，
    // 猜成「加油」会漏掉支出与保养，条数也和回答不一致
    const tabParam = q.tab || q.type || '';
    const tab = (['all', 'fuel', 'maintain', 'repair', 'cost'] as string[]).includes(tabParam)
      ? tabParam
      : category
        ? 'cost'
        : 'all';

    // R-07：Tab 文案随车型变化，避免纯电车点「查看全部充电记录」进来仍显示「加油」
    const car = getCar(storage, carId);
    const energyType = car?.energyType || 'fuel';
    const recordNoun =
      energyType === 'ev' ? '充电' : energyType === 'hybrid' ? '加油/充电' : '加油';

    /**
     * 页头上下文 + 车不存在时的兜底。
     *
     * 只给一张空列表，看起来就是「空白页」（评测报的 page_render 未通过就是这个）；
     * 所以带车名进页面时必须把车名显示出来，车找不到时给出回「我的车辆」的出口。
     */
    const carMissing = !!carId && !car;
    this.setData({
      carId,
      activeTab: tab,
      recordNoun,
      filterText,
      // 纯电车的「加油」Tab 实际叫「充电」，页头不能写死
      headerText: car
        ? `${car.name} · ${tab === 'fuel' ? recordNoun : TAB_LABEL[tab as TabKey]}`
        : '',
      // 连 carId 都没有（query 没送达、payload 也没取到）时也要有话说，
      // 否则页头、空态、筛选条全不成立 → 用户看到的就是一片空白
      carMissing: carMissing || !carId
    });
  },

  /** 清掉接力带来的筛选，回到这辆车的全部记录 */
  /** 清除筛选：接力带来的与用户自己选的都清掉，面板选择一并复位 */
  onClearFilter() {
    (this as any)._filter = {};
    (this as any)._filterCat = '';
    (this as any)._filterRangeText = '';
    this.setData({
      filterText: '',
      hasFilter: false,
      pickCategories: [],
      pickTime: '',
      pickStart: '',
      pickEnd: ''
    });
    this.load();
  },

  /** 车找不到时的出口：回「我的车辆」让用户选一辆 */
  onGoCars() {
    wx.switchTab({ url: '/pages/index/index' });
  },
  onShow() {
    this.load();
    if ((this as any)._scrollNew) {
      (this as any)._scrollNew = false;
      wx.pageScrollTo({ scrollTop: 0, duration: 200 });
    }
  },
  onTabChange(e: WechatMiniprogram.TouchEvent) {
    const tab = e.currentTarget.dataset.tab as TabKey;
    this.setData({ activeTab: tab });
    this.renderTab(tab);
  },
  /** 触底加载下一页（仅当前 Tab） */
  onReachBottom() {
    const tab = this.data.activeTab as TabKey;
    const self = this as any;
    const all: any[] = self.allRecords?.[tab] ?? [];
    if ((self.shownCount?.[tab] ?? 0) >= all.length) return;
    self.shownCount[tab] = Math.min(self.shownCount[tab] + PAGE_SIZE, all.length);
    this.renderTab(tab);
  },
  /** 下拉刷新：重新读取全量并回到第一页 */
  onPullDownRefresh() {
    this.load();
    wx.stopPullDownRefresh();
  },
  /** 渲染指定 Tab 的已加载切片 */
  renderTab(tab: TabKey) {
    const self = this as any;
    const all: any[] = self.allRecords?.[tab] ?? [];
    const shown = self.shownCount?.[tab] ?? 0;
    const patch: Record<string, any> = {
      [TAB_FIELD[tab]]: all.slice(0, shown),
      hasMore: shown < all.length,
      total: all.length
    };
    this.setData(patch);
  },
  onEdit(e: WechatMiniprogram.TouchEvent) {
    const type = e.currentTarget.dataset.type as string;
    const id = e.currentTarget.dataset.id as string;
    const urlMap: Record<string, string> = {
      fuel: `/pages/refuel-form/index?carId=${this.data.carId}&recordId=${id}`,
      maintain: `/pages/maintain-form/index?carId=${this.data.carId}&recordId=${id}`,
      repair: `/pages/repair-form/index?carId=${this.data.carId}&recordId=${id}`,
      cost: `/pages/cost-form/index?carId=${this.data.carId}&recordId=${id}`
    };
    wx.navigateTo({ url: urlMap[type] });
  },
  onDelete(e: WechatMiniprogram.TouchEvent) {
    const type = e.currentTarget.dataset.type as string;
    const id = e.currentTarget.dataset.id as string;
    wx.showModal({
      title: '删除记录',
      content: '删除后可在「设置 → 回收站」中撤销（保留 30 天），确定删除吗？',
      confirmColor: '#F5474F',
      success: res => {
        if (!res.confirm) return;
        const storage = getStorage();
        if (type === 'fuel') removeRefuel(storage, id);
        else if (type === 'maintain') removeMaintainHandle(storage, id);
        else if (type === 'repair') removeRepair(storage, id);
        else if (type === 'cost') removeCost(storage, id);
        this.load();
      }
    });
  },
  load() {
    const storage = getStorage();
    const carId = this.data.carId;

    // 接力/用户筛选：区间 + 类别（多选），空对象等价于不过滤
    const f: { start?: number; end?: number; categories?: string[] } = (this as any)._filter || {};
    const inRange = (ts: number) => (!f.start || ts >= f.start) && (!f.end || ts >= 0 && ts <= f.end);

    // 加油
    const refuels = listRefuels(storage, carId).filter(r => inRange(r.fuelDate));
    const segs = getConsumptions(storage, carId);
    const fuelRecords = buildFuelRecords(refuels, segs);

    // 保养
    const handles = listMaintainHandles(storage, carId).filter(h => inRange(h.makeDate));
    const logs = listMaintainLogs(storage, carId);
    const maintainMap = new Map(listMaintains(storage, carId).map(m => [m.sourceId, m.name]));
    const maintainRecords = handles.map(h => {
      const names = logs
        .filter(l => l.handleSourceId === h.sourceId)
        .map(l => maintainMap.get(l.maintainSourceId) ?? '未知');
      // 保养项被删除后，其 logs 会连带软删，导致 names 为空、记录只剩日期里程。
      // 回退为明确文案，避免出现空白。
      const namesText = names.length > 0 ? names.join('、') : '保养项已删除';
      const cost = h.costSourceId ? storage.get<Cost>('costs', h.costSourceId) : null;
      return {
        sourceId: h.sourceId,
        dateText: formatDateTime(h.makeDate),
        mileage: h.makeMileages,
        names: namesText,
        amountText: cost && !cost.deleted ? cost.amount.toFixed(2) : '--'
      };
    });

    // 维修
    const repairRecords = listRepairs(storage, carId)
      .filter(r => inRange(r.repairDate))
      .map(r => ({
      sourceId: r.sourceId,
      dateText: formatDateTime(r.repairDate),
      content: r.content,
      mileage: r.mileage,
      amountText: r.amount > 0 ? r.amount.toFixed(2) : '--'
    }));

    // 支出（仅手动记的，排除加油/保养/维修自动生成的流水）
    const catMap = new Map(listCategories(storage).map(c => [c.sourceId, c]));
    const costRecords = listCosts(storage, carId)
      .filter(c => !c.fuelRecordSourceId && !c.maintainHandleSourceId && !c.repairSourceId)
      .filter(c => inRange(c.costDate))
      // 分类筛选：接力传的是分类名（「停车」），按名字包含匹配
      // 多选类别：命中任一即保留（未选则不过滤）
      .filter(c => {
        const picked = (f as { categories?: string[] }).categories || [];
        if (!picked.length) return true;
        const name = catMap.get(c.categorySourceId)?.name || '';
        return picked.some(k => name.includes(k));
      })
      .map(c => ({
        sourceId: c.sourceId,
        emoji: displayIcon(catMap.get(c.categorySourceId)?.icon ?? 'ticket'),
        // 自定义图片图标必须走 <image>，否则会把 wxfile:// 路径当文字渲染
        icon: catMap.get(c.categorySourceId)?.icon ?? '',
        isImage: isImageIcon(catMap.get(c.categorySourceId)?.icon ?? ''),
        name: catMap.get(c.categorySourceId)?.name ?? '其他',
        dateText: formatDateTime(c.costDate),
        remark: c.remark,
        amountText: c.amount.toFixed(2)
      }));

    /**
     * 「全部」Tab：四类合并成一条时间倒序的流水。
     *
     * 用户问「上个月的记录」「最近都记了什么」时，落某一个 Tab 都会少一半内容
     * （以前默认落「加油」，支出与保养全看不见）。这里统一成流水，条数与回答一致。
     */
    const tsOf = (dateText: string) => new Date(dateText.replace(' ', 'T')).getTime();
    const mergedRecords = [
      ...fuelRecords.map(r => ({
        sourceId: r.sourceId,
        kind: r.isCharging ? '充电' : '加油',
        title: `${r.volumeText} ${r.isCharging ? 'kWh' : 'L'}`,
        dateText: r.dateText,
        amountText: r.amountText,
        ts: tsOf(r.dateText)
      })),
      ...maintainRecords.map(r => ({
        sourceId: r.sourceId,
        kind: '保养',
        title: r.names,
        dateText: r.dateText,
        amountText: r.amountText,
        ts: tsOf(r.dateText)
      })),
      ...repairRecords.map(r => ({
        sourceId: r.sourceId,
        kind: '维修',
        title: r.content,
        dateText: r.dateText,
        amountText: r.amountText,
        ts: tsOf(r.dateText)
      })),
      ...costRecords.map(r => ({
        sourceId: r.sourceId,
        kind: '支出',
        title: r.name,
        dateText: r.dateText,
        amountText: r.amountText,
        ts: tsOf(r.dateText)
      }))
    ].sort((a, b) => b.ts - a.ts);

    // 全量缓存到实例（不进 data，避免视图层传输大量数据）
    const self = this as any;
    self.allRecords = {
      all: mergedRecords,
      fuel: fuelRecords,
      maintain: maintainRecords,
      repair: repairRecords,
      cost: costRecords
    };
    self.shownCount = {
      all: Math.min(PAGE_SIZE, mergedRecords.length),
      fuel: Math.min(PAGE_SIZE, fuelRecords.length),
      maintain: Math.min(PAGE_SIZE, maintainRecords.length),
      repair: Math.min(PAGE_SIZE, repairRecords.length),
      cost: Math.min(PAGE_SIZE, costRecords.length)
    };

    this.renderTab(this.data.activeTab as TabKey);

    // 筛选条文案带上条数：「停车 · 11-01 ~ 11-29 · 12 条」比只有条件更好核对
    const catPart = this.data.activeTab === 'cost' ? (this as any)._filterCat || '' : '';
    const base = [catPart, (this as any)._filterRangeText || ''].filter(Boolean).join(' · ');
    const count = (self.allRecords[this.data.activeTab as TabKey] || []).length;
    this.setData({ filterText: base ? `${base} · ${count} 条` : '', hasFilter: !!base });
  },

  // ---------------- 普通用户筛选（与 AI 接力共用同一套 _filter） ----------------

  /** 打开面板：按当前生效的筛选回填，避免「打开是空的、应用却清掉了原来的条件」 */
  onOpenFilter() {
    const storage = getStorage();
    const f: { start?: number; end?: number; categories?: string[] } = (this as any)._filter || {};
    const options = listCategories(storage)
      .filter(c => !c.presetType && c.visible !== false && !c.deleted)
      .map(c => c.name);

    this.setData({
      filterOpen: true,
      categoryOptions: options.map(name => ({ name, on: (f.categories || []).includes(name) })),
      pickCategories: f.categories || [],
      pickTime: f.start && f.end ? 'custom' : '',
      pickStart: f.start ? formatDate(f.start) : '',
      pickEnd: f.end ? formatDate(f.end) : ''
    });
  },

  onCloseFilter() {
    this.setData({ filterOpen: false });
  },

  /** 类别多选：点一次选中，再点取消 */
  onPickCategory(e: WechatMiniprogram.TouchEvent) {
    const name = String(e.currentTarget.dataset.name || '');
    const picked = this.data.pickCategories;
    const next = picked.includes(name) ? picked.filter(n => n !== name) : [...picked, name];
    this.setData({
      pickCategories: next,
      categoryOptions: this.data.categoryOptions.map(o => ({ ...o, on: next.includes(o.name) }))
    });
  },

  onPickTime(e: WechatMiniprogram.TouchEvent) {
    const t = String(e.currentTarget.dataset.time || '');
    if (t === 'custom') {
      const now = Date.now();
      this.setData({
        pickTime: 'custom',
        pickStart: this.data.pickStart || formatDate(now - 29 * 86400000),
        pickEnd: this.data.pickEnd || formatDate(now)
      });
      return;
    }
    this.setData({ pickTime: this.data.pickTime === t ? '' : t });
  },

  onPickStart(e: WechatMiniprogram.PickerChange) {
    const pickStart = String(e.detail.value);
    const pickEnd = pickStart > this.data.pickEnd ? pickStart : this.data.pickEnd;
    this.setData({ pickStart, pickEnd });
  },

  onPickEnd(e: WechatMiniprogram.PickerChange) {
    const pickEnd = String(e.detail.value);
    const pickStart = pickEnd < this.data.pickStart ? pickEnd : this.data.pickStart;
    this.setData({ pickStart, pickEnd });
  },

  /** 时间档 → 时间戳区间（首尾含当天） */
  resolvePickRange(): { start: number; end: number } {
    const now = new Date();
    const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
    const t = this.data.pickTime;

    if (t === 'month') {
      return { start: new Date(now.getFullYear(), now.getMonth(), 1).getTime(), end: endOfDay(now) };
    }
    if (t === 'lastMonth') {
      const s = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const e = new Date(now.getFullYear(), now.getMonth(), 0);
      return { start: s.getTime(), end: endOfDay(e) };
    }
    if (t === 'recent30') {
      return {
        start: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29).getTime(),
        end: endOfDay(now)
      };
    }
    if (t === 'custom' && this.data.pickStart && this.data.pickEnd) {
      const s = new Date(this.data.pickStart).getTime();
      const e = endOfDay(new Date(this.data.pickEnd));
      return { start: Math.min(s, e), end: Math.max(s, e) };
    }
    return { start: 0, end: 0 };
  },

  onApplyFilter() {
    // 类别只在「支出」Tab 有意义：加油/保养/维修本身就是类别
    const categories = this.data.activeTab === 'cost' ? this.data.pickCategories : [];
    const range = this.resolvePickRange();
    (this as any)._filter = { start: range.start, end: range.end, categories };
    // 选中太多时不铺满筛选条：只列前两个 + 总数
    (this as any)._filterCat =
      categories.length > 2
        ? `${categories.slice(0, 2).join('、')} 等 ${categories.length} 类`
        : categories.join('、');
    (this as any)._filterRangeText =
      range.start && range.end
        ? `${formatDate(range.start).slice(5)} ~ ${formatDate(range.end).slice(5)}`
        : '';

    this.setData({ filterOpen: false });
    this.load();
  },

  onResetFilter() {
    // 类别是多选（pickCategories 数组），且 chips 的选中态在 categoryOptions 里——
    // 原来写的是不存在的 pickCategory，点了「重置」没有任何反应
    this.setData({
      pickCategories: [],
      categoryOptions: this.data.categoryOptions.map(o => ({ ...o, on: false })),
      pickTime: '',
      pickStart: '',
      pickEnd: ''
    });
  },
});

function buildFuelRecords(refuels: RefuelLog[], segs: FuelConsumption[]) {
  const segByEnd = new Map(segs.map(c => [c.endFuelRecordSourceId, c]));
  return refuels.map(r => {
    const seg = segByEnd.get(r.sourceId) ?? null;
    return {
      sourceId: r.sourceId,
      dateText: formatDateTime(r.fuelDate),
      mileage: r.makeMileages,
      priceText: r.unitPrice.toFixed(2),
      volumeText: r.volume.toFixed(2),
      amountText: r.actualPayAmount.toFixed(2),
      isFull: r.isFull,
      isLowFuel: r.isLowFuel,
      isCharging: r.energyType === 'ev',
      remark: r.remark,
      seg: seg
        ? {
            consumption: seg.fuelConsumption.toFixed(2),
            costPerKm: seg.costPerKm.toFixed(2),
            mileage: seg.mileage
          }
        : null
    };
  });
}
