// 车辆详情（含加油记录 + 近期支出）
import { getStorage } from '../../store/index';
import { getCar } from '../../services/car.service';
import { listRefuels, getConsumptions, getLatestConsumption } from '../../services/refuel.service';
import { listCosts, listCategories } from '../../services/cost.service';
import { getMaintainProgress, ensureMaintainTemplates } from '../../services/maintain-record.service';
import { formatRemainText, isRemainOverdue } from '../../domain/maintain.service';
import { buildStats } from '../../domain/stats.service';
import { displayIcon, isImageIcon } from '../../utils/icons';
import { formatDateTime, formatDate, serviceDaysSince } from '../../utils/date';
import { FuelConsumption, RefuelLog } from '../../types/models';
import { safeBack } from '../../utils/safe-back';
import { resolveAgentParams, safeDecode } from '../../utils/agent-handoff';

/** 详情页最多展示的加油/充电记录条数（其余进「查看全部」） */
const RECENT_RECORD_LIMIT = 3;

const MILEAGE_HELP_FUEL =
  '有效里程 = 本年度参与油耗统计的行驶里程之和。\n\n只有「本次加满，且上次加满或为低油量补油」的相邻两次加油，才构成一段有效区间，其里程 = 本次加油里程 − 上次加油里程。\n\n未加满的加油不构成完整区间，这段行驶里程不计入，所以有效里程会小于车辆总里程。\n\n年平均油耗 = 本年度区间油耗量 ÷ 本年度有效里程。';

const MILEAGE_HELP_EV =
  '有效里程 = 本年度参与电耗统计的行驶里程之和。\n\n只有「本次充满，且上次充满或为低电量补电」的相邻两次充电，才构成一段有效区间，其里程 = 本次充电里程 − 上次充电里程。\n\n未充满的充电不构成完整区间，这段行驶里程不计入，所以有效里程会小于车辆总里程。\n\n年平均电耗 = 本年度区间电量 ÷ 本年度有效里程。';

interface RecordView {
  sourceId: string;
  dateText: string;
  mileage: number;
  priceText: string;
  volumeText: string;
  amountText: string;
  isFull: boolean;
  isLowFuel: boolean;
  isCharging: boolean;
  remark: string;
  seg: { consumption: string; costPerKm: string; mileage: number } | null;
}

interface CostView {
  sourceId: string;
  emoji: string;
  name: string;
  dateText: string;
  remark: string;
  amountText: string;
}

interface MaintainProgressView {
  /** 列表 key：用保养项 sourceId，避免同名项（用户可建重复名称）导致复用错乱 */
  key: string;
  name: string;
  remainText: string;
  progressPercent: number;
  urgent: boolean;
  /** 已超期（负数）：红色，区别于临近的橙色 */
  overdue: boolean;
}

Page({
  data: {
    carId: '',
    carName: '',
    carIcon: '🚗',
    carIsImage: false,
    isEvCar: false,
    // 按车型变化的文案：加油 / 充电 / 加油/充电
    recordNoun: '加油',
    mileageHelpText: MILEAGE_HELP_FUEL,
    mileages: 0,
    /** 头部第二行：当前里程 + 服役天数 */
    mileageLine: '',
    /** 保险到期文案（空串表示未设置，页面隐藏该行） */
    insuranceText: '',
    /** 年检到期文案 */
    inspectText: '',
    // 最近油耗
    hasLatest: false,
    latestConsumptionText: '--',
    latestMileageText: '--',
    latestCostPerKmText: '--',
    // 今年统计
    currentYear: new Date().getFullYear(),
    yearAvgText: '--',
    yearExpenseText: '--',
    yearMileageText: '--',
    records: [] as RecordView[],
    recordsTotal: 0,
    recentCosts: [] as CostView[],
    /** 今年分类支出：各类金额 + 笔数 + 占比，点箭头进该分类明细（只看这辆车） */
    costCats: [] as Array<{
      name: string;
      emoji: string;
      amountText: string;
      count: number;
      percentText: string;
    }>,
    maintainProgress: [] as MaintainProgressView[],
    fabOpen: false,
    /** 概览页跳转时指定要滚动到的区块，消费后立即清空 */
    targetSection: '',
    /** 接力意图提示（新增 / 改名 / 改里程后进详情页） */
    agentTip: ''
  },
  onLoad(options: Record<string, string>) {
    // 三层兜底：URL → handoff.query → handoff.payload（query 不保证送达）
    const { params: q, fromAgent } = resolveAgentParams(this, options);

    /**
     * 写操作的追问轮也可能落这里（mcp 一个接口只能声明一个 landing 页）。
     * 没有确定车辆时不能停在详情页——否则用户看到的是空详情或上一辆车的残留。
     * `ask=1` → 回「我的车辆」让用户选。
     */
    if (q.ask === '1') {
      wx.switchTab({ url: '/pages/index/index' });
      return;
    }

    // 加车/改名/改里程后落到详情页：先说一句「刚做了什么」，
    // 否则用户看到普通详情页会以为「刚才那步没生效」
    const intent = q.intent || '';
    const changed = (q.changed || '').slice(0, 40);
    const agentTip =
      intent === 'add'
        ? '这辆车刚加进车库，往下滑可以记第一笔'
        : intent === 'rename' || intent === 'update'
          ? changed
            ? `已更新：${changed}`
            : '车辆信息已更新'
          : '';

    this.setData({
      // handoff 的 query 由开发者 encode，平台不会自动 decode，这里必须自己解
      carId: q.id ? safeDecode(q.id) : '',
      // 概览页跳转时带 section，进入后滚动到对应区块
      targetSection: q.section || '',
      agentTip,
      fromAgent
    });
  },
  onShow() {
    this.load();
  },

  /**
   * 滚动到 section 指定的区块。
   * 必须等 load() 的 setData 渲染完成后再滚动，否则目标节点还不存在。
   * 用 selector 而非 scroll-into-view，避免给页面套 scroll-view 改结构。
   */
  scrollToSection() {
    const map: Record<string, string> = {
      maintain: '#sec-maintain',
      records: '#sec-records',
      costs: '#sec-costs'
    };
    const selector = map[this.data.targetSection];
    if (!selector) return;
    // 只滚一次，之后用户手动滚动不受影响
    this.setData({ targetSection: '' });
    wx.pageScrollTo({
      selector,
      duration: 260,
      // 节点不存在时静默失败即可，不弹错误打断用户
      fail: () => {}
    });
  },
  load() {
    const storage = getStorage();
    const car = getCar(storage, this.data.carId);
    if (!car) {
      wx.showToast({ title: '车辆不存在', icon: 'none' });
      safeBack(this);
      return;
    }

    const refuels = listRefuels(storage, car.sourceId);
    const segs = getConsumptions(storage, car.sourceId);
    const isEvCar = car.energyType === 'ev';
    const latest = getLatestConsumption(storage, car.sourceId, isEvCar ? 'ev' : 'fuel');
    const costsAll = listCosts(storage, car.sourceId);
    const categories = listCategories(storage);
    const nowYear = new Date().getFullYear();
    const yearSnap = buildStats({ type: 'year', year: nowYear }, costsAll, refuels, segs, categories, car);

    const isHybridCar = car.energyType === 'hybrid';
    const recordNoun = isEvCar ? '充电' : isHybridCar ? '加油/充电' : '加油';
    // 纯电车今年统计与「有效里程」走电耗区间；燃油 / 混动按主口径（油耗）
    const yearMileage = isEvCar ? yearSnap.mileage.evMileage : yearSnap.mileage.fuelMileage;
    const yearAvgValue = isEvCar
      ? yearSnap.electricity.avgConsumption
      : yearSnap.fuel.avgConsumption;

    ensureMaintainTemplates(storage, car.sourceId);
    const allProgress = getMaintainProgress(storage, car.sourceId, Date.now());
    // 只展示"快要保养"（剩余里程/天数 ≤ 阈值）的项目，其余进"更多"
    const soonProgress = allProgress.filter(p => p.urgent);
    const maintainProgress = soonProgress.map(p => ({
      key: p.maintain.sourceId,
      name: p.maintain.name,
      remainText: formatRemainText(p.remainMileage, p.remainDays),
      progressPercent: Math.round(p.progress * 100),
      urgent: p.urgent,
      overdue: isRemainOverdue(p.remainMileage, p.remainDays)
    }));

    const catMap = new Map(categories.map(c => [c.sourceId, c]));
    const recentCosts = costsAll.slice(0, 5).map(c => {
      const cat = catMap.get(c.categorySourceId);
      return {
        sourceId: c.sourceId,
        emoji: displayIcon(cat?.icon ?? 'ticket'),
        // 自定义图片图标必须走 <image>，否则会把 wxfile:// 路径当文字渲染
        icon: cat?.icon ?? '',
        isImage: isImageIcon(cat?.icon ?? ''),
        name: cat?.name ?? '其他',
        dateText: formatDate(c.costDate),
        remark: c.remark,
        amountText: c.amount.toFixed(2)
      };
    });

    /**
     * 分类支出：这辆车今年各类花了多少。
     *
     * 放在「近期支出」之前——用户更常问「这车今年油费多少」，
     * 而不是「最近记了哪几笔」。点右侧箭头进该分类明细（只看这辆车）。
     */
    const costCats = (() => {
      const yearStart = new Date(nowYear, 0, 1).getTime();
      const byCat = new Map<string, { amount: number; count: number }>();
      for (const c of costsAll) {
        if (c.deleted || c.costDate < yearStart) continue;
        const e = byCat.get(c.categorySourceId) || { amount: 0, count: 0 };
        e.amount += c.amount;
        e.count += 1;
        byCat.set(c.categorySourceId, e);
      }
      const total = [...byCat.values()].reduce((s, v) => s + v.amount, 0);
      return [...byCat.entries()]
        .map(([id, v]) => {
          const cat = catMap.get(id);
          return {
            name: cat?.name ?? '其他',
            emoji: displayIcon(cat?.icon ?? 'ticket'),
            amountText: `¥${v.amount.toFixed(2)}`,
            count: v.count,
            percentText: total > 0 ? `${((v.amount * 100) / total).toFixed(1)}%` : '0.0%',
            _amount: v.amount
          };
        })
        .sort((a, b) => b._amount - a._amount)
        .slice(0, 6)
        .map(({ _amount, ...rest }) => rest);
    })();

    const allRecords = buildRecords(refuels, segs);

    this.setData({
      carName: car.name,
      carIcon: displayIcon(car.icon || 'car'),
      carIsImage: isImageIcon(car.icon || ''),
      isEvCar,
      recordNoun,
      mileageHelpText: isEvCar ? MILEAGE_HELP_EV : MILEAGE_HELP_FUEL,
      mileages: car.mileages,
      // 服役天数：购车日没填就不显示这一段，避免出现「已服役 0 天」
      mileageLine: buildMileageLine(car.mileages, serviceDaysSince(car.initDate, Date.now())),
      // 到期提醒：保险 / 年检（评测场景要求「车辆相关到期提醒」不只保养）
      insuranceText: expireTextOf(car.insuranceExpire, Date.now()),
      inspectText: expireTextOf(car.inspectExpire, Date.now()),
      hasLatest: !!latest,
      latestConsumptionText: latest ? latest.fuelConsumption.toFixed(2) : '--',
      latestMileageText: latest ? String(latest.mileage) : '--',
      latestCostPerKmText: latest ? latest.costPerKm.toFixed(2) : '--',
      currentYear: nowYear,
      yearAvgText: yearMileage > 0 ? yearAvgValue.toFixed(2) : '--',
      yearExpenseText: yearSnap.expense.total.toFixed(2),
      yearMileageText: String(yearMileage),
      records: allRecords.slice(0, RECENT_RECORD_LIMIT),
      recordsTotal: allRecords.length,
      recentCosts,
      maintainProgress
    }, () => {
      // 必须放在 setData 回调里：setData 是异步渲染，直接调用时目标节点
      // 可能还没创建，pageScrollTo 会静默失败，用户停在首屏。
      this.scrollToSection();
    });
  },
  /** 展开 / 收起悬浮菜单 */
  onToggleFab() {
    this.setData({ fabOpen: !this.data.fabOpen });
  },
  onCloseFab() {
    this.setData({ fabOpen: false });
  },
  /** 记一笔统一入口（按点击的按钮定位到对应分段） */
  onAddEntry(e: WechatMiniprogram.TouchEvent) {
    const tab = (e.currentTarget.dataset.tab as string) || 'fuel';
    this.setData({ fabOpen: false });
    wx.navigateTo({ url: `/pages/entry/index?carId=${this.data.carId}&tab=${tab}` });
  },
  onManageMaintain() {
    wx.navigateTo({ url: `/pages/maintain-manage/index?id=${this.data.carId}` });
  },
  onManageThreshold() {
    wx.navigateTo({ url: `/pages/maintain-threshold/index?id=${this.data.carId}` });
  },
  onExplainMileage() {
    wx.showModal({
      title: '什么是有效里程',
      content: this.data.mileageHelpText,
      showCancel: false,
      confirmText: '知道了',
      confirmColor: '#3B6FF6'
    });
  },
  onOpenStatisticsYear() {
    wx.navigateTo({ url: `/pages/statistics/index?id=${this.data.carId}&range=year` });
  },
  /** 点分类支出的箭头 → 进该分类明细页（带 id，只看这辆车；区间为今年） */
  onTapCostCat(e: WechatMiniprogram.TouchEvent) {
    const name = String(e.currentTarget.dataset.name || '');
    if (!name) return;
    const parts = [
      `cat=${encodeURIComponent(name)}`,
      `id=${encodeURIComponent(this.data.carId)}`,
      'rangeType=year',
      `year=${new Date().getFullYear()}`
    ].filter(Boolean);
    wx.navigateTo({ url: `/pages/category/index?${parts.join('&')}` });
  },

  onEditCar() {
    wx.navigateTo({ url: `/pages/vehicle-form/index?id=${this.data.carId}` });
  },
  onOpenRecords() {
    wx.navigateTo({ url: `/pages/records/index?id=${this.data.carId}&tab=fuel` });
  },
  /** 查看全部加油记录（记录页支持分页加载） */
  onMoreRecords() {
    wx.navigateTo({ url: `/pages/records/index?id=${this.data.carId}&tab=fuel` });
  }
});

/** 头部第二行：当前里程 + 服役天数（购车日未填时只显示里程） */
function buildMileageLine(mileages: number, days: number | null): string {
  const base = `当前里程 ${mileages} km`;
  return days === null ? base : `${base} · 已服役 ${days} 天`;
}

/** 到期日 → 「2027-03-01（剩 93 天）」；未设置返回空串（页面据此隐藏该行） */
function expireTextOf(ts: number | undefined, now: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  const mm = `${d.getMonth() + 1}`.padStart(2, '0');
  const dd = `${d.getDate()}`.padStart(2, '0');
  const ymd = `${d.getFullYear()}-${mm}-${dd}`;
  const days = Math.ceil((ts - now) / 86400000);
  return days < 0 ? `${ymd}（已过期 ${-days} 天）` : `${ymd}（剩 ${days} 天）`;
}

function buildRecords(refuels: RefuelLog[], segs: FuelConsumption[]): RecordView[] {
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
