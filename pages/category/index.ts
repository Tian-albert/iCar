// 分类专项页
//
// 为什么单独一页：用户问「今年加油花了多少」时，落到数据总览（全车视图）
// 只能看到一堆指标，分类金额要往下翻才找得到——报告里「打开的是总览页
// 不是加油专项页」「没看到停车金额」都是这个原因。
//
// 这一页只讲一件事：**某个分类在某个区间里花了多少**。
// 布局：Hero（金额为主角）→ 三个小指标 → 占比条 → 按车拆分 → 最近 10 笔 → 全部
import { getStorage } from '../../store/index';
import { listCars } from '../../services/car.service';
import { listCategories, listCosts } from '../../services/cost.service';
import { listRefuels } from '../../services/refuel.service';
import { applyPageSkin } from '../../utils/skin';
import { resolveAgentParams } from '../../utils/agent-handoff';
import { formatDate } from '../../utils/date';

/** 明细页首屏条数；「全部」页也是每屏 10 条（分类明细通常笔数不多，10 条一屏正好） */
const PAGE_SIZE = 10;

interface CarRow {
  carSourceId: string;
  name: string;
  energyText: string;
  emoji: string;
  amountText: string;
  count: number;
  /** 占本分类的比例（0~100），用于画细进度条 */
  width: string;
}

interface TxRow {
  id: string;
  day: string;
  time: string;
  title: string;
  sub: string;
  amountText: string;
}

/** 分类图标（与环图配色同源，无图标时退回通用符号） */
const CAT_EMOJI: Record<string, string> = {
  加油: '⛽',
  充电: '🔌',
  停车: '🅿️',
  洗车: '🚿',
  高速: '🛣️',
  保险: '🛡️',
  保养: '🔧',
  维修: '🛠️',
  罚款: '⚠️',
  其他: '🧾'
};

Page({
  data: {
    pageStyle: '',
    /** 分类名（如「加油」） */
    categoryName: '',
    /** 分类图标 */
    catEmoji: '🧾',
    /** 区间文案（Hero 右上角胶囊） */
    rangeText: '',
    /** 该分类总金额 */
    totalText: '--',
    /** 笔数 */
    countText: '0',
    /** 平均每笔 */
    avgText: '--',
    /** 占全部支出的比例（数字） */
    percentText: '0.0',
    /** 占比条宽度（%） */
    percentWidth: '0',
    /** 其它分类金额（占比条右半段） */
    otherText: '¥0.00',
    /** 每公里成本 */
    perKmText: '--',
    /** 涉及车辆数 */
    carCountText: '0',
    /** 按车拆分 */
    carRows: [] as CarRow[],
    /** 最近 10 笔 */
    items: [] as TxRow[],
    /** 该分类总笔数（用于「全部 N 笔 ›」） */
    totalCount: 0,
    /** 空态时列出的其它分类，给出口 */
    otherCats: [] as Array<{ name: string; amountText: string; percentText: string; emoji: string }>,
    hasData: false,
    fromAgent: false
  },

  onLoad(options: Record<string, string>) {
    applyPageSkin(this);
    const { params: q, fromAgent } = resolveAgentParams(this, options);
    // 区间与分类都要留着：load 时要用
    (this as any)._q = q;
    this.setData({
      categoryName: q.cat ? decodeURIComponent(q.cat) : '',
      fromAgent
    });
    this.load();
  },

  onShow() {
    this.load();
  },

  load() {
    const storage = getStorage();
    const q = (this as any)._q || {};
    const categoryName = this.data.categoryName;

    /**
     * 没有分类 → 不是分类查询，转到该去的页面。
     *
     * mcp 里 queryStats 只能声明一个 landing 页，而「带分类」「不带分类」
     * 「单车」三种查询共用它——所以这一页必须三种都能接住：
     *   带 id  → 单车统计页（pages/statistics）
     *   无 id  → 全车总览（pages/summary）
     */
    if (!categoryName) {
      /**
       * 车 id 可能没送达（handoff 的 payload 里叫 carId，query 里叫 id，
       * 中转一层就可能只剩车名）。用**车名反查**兜底——否则转发到统计页时
       * carId 为空，统计页会 safeBack，用户看到的就是「跳回来 / 一片空白」。
       */
      const carsAll = listCars(storage);
      const nameHint = q.carName ? decodeURIComponent(q.carName) : '';
      let carId = q.id ? decodeURIComponent(q.id) : '';
      if (!carId && nameHint) {
        const hit =
          carsAll.find(c => c.name === nameHint) ||
          carsAll.find(c => c.name.includes(nameHint) || nameHint.includes(c.name));
        if (hit) carId = hit.sourceId;
      }

      // 区间参数名要转成统计页认的那套：range=year|month|all|custom
      const rangeType = q.range || q.rangeType || '';
      const parts = [
        carId ? `id=${encodeURIComponent(carId)}` : '',
        q.start ? `start=${q.start}` : '',
        q.end ? `end=${q.end}` : '',
        rangeType ? `range=${rangeType}` : '',
        q.year ? `year=${q.year}` : '',
        q.month ? `month=${q.month}` : ''
      ].filter(Boolean);

      wx.redirectTo({
        url: carId
          ? `/pages/statistics/index?${parts.join('&')}`
          : `/pages/summary/index?${parts.join('&')}`
      });
      return;
    }

    const cars = listCars(storage);
    const categories = listCategories(storage);
    const cat = categories.find(c => c.name === categoryName || c.name.includes(categoryName));
    if (!cat) {
      this.setData({ hasData: false });
      return;
    }

    // 区间：start/end 优先，其次按 rangeType 推
    let start = q.start ? new Date(q.start).getTime() : 0;
    let end = q.end ? new Date(q.end).setHours(23, 59, 59, 999) : 0;
    if (!start) {
      if (q.rangeType === 'month') {
        const y = Number(q.year) || new Date().getFullYear();
        const m = Number(q.month) || new Date().getMonth() + 1;
        start = new Date(y, m - 1, 1).getTime();
        end = new Date(y, m, 0).setHours(23, 59, 59, 999);
      } else {
        const y = Number(q.year) || new Date().getFullYear();
        start = new Date(y, 0, 1).getTime();
        end = new Date(y, 11, 31).setHours(23, 59, 59, 999);
      }
    }

    const allCosts = listCosts(storage).filter(c => !c.deleted && c.costDate >= start && c.costDate <= end);
    const hits = allCosts.filter(c => c.categorySourceId === cat.sourceId);
    const total = hits.reduce((s, c) => s + c.amount, 0);
    const allTotal = allCosts.reduce((s, c) => s + c.amount, 0);

    // 区间里程：按车取最大的那个（与统计页同口径）
    let mileage = 0;
    for (const car of cars) {
      const rs = listRefuels(storage, car.sourceId).filter(r => r.fuelDate >= start && r.fuelDate <= end);
      const ms = rs.map(r => r.makeMileages);
      if (ms.length > 1) {
        const inc = Math.max(...ms) - Math.min(...ms);
        if (inc > mileage) mileage = inc;
      }
    }

    // ---------- 按车拆分 ----------
    const perCar = new Map<string, { amount: number; count: number }>();
    for (const c of hits) {
      const e = perCar.get(c.carSourceId) || { amount: 0, count: 0 };
      e.amount += c.amount;
      e.count += 1;
      perCar.set(c.carSourceId, e);
    }
    const maxCarAmount = Math.max(1, ...[...perCar.values()].map(v => v.amount));
    const carRows: CarRow[] = [...perCar.entries()]
      .map(([id, v]) => {
        const car = cars.find(c => c.sourceId === id);
        return {
          carSourceId: id,
          name: car?.name || '',
          energyText: car
            ? car.energyType === 'ev'
              ? '纯电'
              : car.energyType === 'hybrid'
                ? '混动'
                : '燃油'
            : '',
          emoji: car?.energyType === 'ev' ? '🚗' : '🚙',
          amountText: `¥${v.amount.toFixed(2)}`,
          count: v.count,
          // 相对最高那辆车的比例：一眼看出哪辆花得多
          width: `${Math.max(4, Math.round((v.amount * 100) / maxCarAmount))}%`
        };
      })
      .sort((a, b) => b.count - a.count);

    // ---------- 最近 10 笔 ----------
    const items: TxRow[] = hits
      .slice()
      .sort((a, b) => b.costDate - a.costDate)
      .slice(0, PAGE_SIZE)
      .map(c => {
        const d = new Date(c.costDate);
        const mm = `${d.getMonth() + 1}`.padStart(2, '0');
        const dd = `${d.getDate()}`.padStart(2, '0');
        const hh = `${d.getHours()}`.padStart(2, '0');
        const mi = `${d.getMinutes()}`.padStart(2, '0');
        const car = cars.find(x => x.sourceId === c.carSourceId);
        return {
          id: c.sourceId,
          day: `${mm}-${dd}`,
          time: `${hh}:${mi}`,
          title: c.remark || cat.name,
          sub: [car?.name, c.remark ? cat.name : ''].filter(Boolean).join(' · '),
          amountText: `¥${c.amount.toFixed(2)}`
        };
      });

    // ---------- 空态出口：列出其它分类 ----------
    const byCat = new Map<string, number>();
    for (const c of allCosts) {
      byCat.set(c.categorySourceId, (byCat.get(c.categorySourceId) || 0) + c.amount);
    }
    const otherCats = [...byCat.entries()]
      .filter(([id]) => id !== cat.sourceId)
      .map(([id, amount]) => {
        const c2 = categories.find(x => x.sourceId === id);
        return {
          name: c2?.name || '其他',
          emoji: CAT_EMOJI[c2?.name || ''] || '🧾',
          amountText: `¥${amount.toFixed(2)}`,
          percentText: allTotal > 0 ? `${((amount * 100) / allTotal).toFixed(1)}%` : '0.0%',
          _amount: amount
        };
      })
      .sort((a, b) => b._amount - a._amount)
      .slice(0, 4)
      .map(({ _amount, ...rest }) => rest);

    // ---------- 区间文案 ----------
    const rangeText =
      q.start && q.end
        ? `${q.start.slice(5)} ~ ${q.end.slice(5)}`
        : q.rangeType === 'month'
          ? `${Number(q.year) || new Date().getFullYear()} 年 ${Number(q.month) || new Date().getMonth() + 1} 月`
          : q.rangeType === 'all'
            ? '全部时间'
            : `${Number(q.year) || new Date().getFullYear()} 年度`;

    const percent = allTotal > 0 ? (total * 100) / allTotal : 0;

    this.setData({
      categoryName: cat.name,
      catEmoji: CAT_EMOJI[cat.name] || '🧾',
      rangeText,
      totalText: `¥${total.toFixed(2)}`,
      countText: String(hits.length),
      totalCount: hits.length,
      avgText: hits.length > 0 ? `¥${(total / hits.length).toFixed(2)}` : '--',
      percentText: percent.toFixed(1),
      percentWidth: String(Math.min(100, Math.max(0, percent))),
      otherText: `¥${(allTotal - total).toFixed(2)}`,
      perKmText: mileage > 0 ? `¥${(total / mileage).toFixed(3)}` : '--',
      carCountText: String(perCar.size),
      carRows,
      items,
      otherCats,
      hasData: hits.length > 0
    });
  },

  /** 点「全部 N 笔 ›」→ 进全部明细页（区间与分类原样带过去） */
  onOpenAll() {
    const q = (this as any)._q || {};
    const parts = [
      `cat=${encodeURIComponent(this.data.categoryName)}`,
      q.id ? `id=${encodeURIComponent(q.id)}` : '',
      q.start ? `start=${q.start}` : '',
      q.end ? `end=${q.end}` : '',
      q.rangeType ? `rangeType=${q.rangeType}` : '',
      q.year ? `year=${q.year}` : '',
      q.month ? `month=${q.month}` : ''
    ].filter(Boolean);
    wx.navigateTo({ url: `/pages/category-all/index?${parts.join('&')}` });
  },

  /** 空态里点其它分类：原地换成那一类 */
  onPickOther(e: WechatMiniprogram.TouchEvent) {
    const name = String(e.currentTarget.dataset.name || '');
    if (!name) return;
    this.setData({ categoryName: name });
    this.load();
  },

  /** 切换区间：与总览页一致的心智，回总览页去选 */
  onPickRange() {
    wx.showActionSheet({
      itemList: ['本月', '今年', '全部时间'],
      success: res => {
        const q = (this as any)._q || {};
        const now = new Date();
        if (res.tapIndex === 0) {
          (this as any)._q = {
            ...q,
            start: formatDate(new Date(now.getFullYear(), now.getMonth(), 1).getTime()),
            end: formatDate(now.getTime()),
            rangeType: 'month'
          };
        } else if (res.tapIndex === 1) {
          (this as any)._q = {
            ...q,
            start: formatDate(new Date(now.getFullYear(), 0, 1).getTime()),
            end: formatDate(now.getTime()),
            rangeType: 'year'
          };
        } else {
          (this as any)._q = { ...q, start: '', end: '', rangeType: 'all' };
        }
        this.load();
      }
    });
  }
});
