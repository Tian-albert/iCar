// 分类全部明细页
//
// 从分类明细页点「全部 N 笔 ›」进来，展示该分类在区间内的**全部**记录。
//
// 分页策略：首屏 10 条，滚到底部再加载 10 条——不一次性渲染几百条。
// 复用记录页那套 `PAGE_SIZE / shownCount / onReachBottom` 的思路，
// 但这里只有一个列表，不需要按 Tab 分组。
import { getStorage } from '../../store/index';
import { listCars } from '../../services/car.service';
import { listCategories, listCosts } from '../../services/cost.service';
import { applyPageSkin } from '../../utils/skin';
import { resolveAgentParams } from '../../utils/agent-handoff';

/** 每次加载条数 */
const PAGE_SIZE = 10;

interface TxRow {
  id: string;
  day: string;
  time: string;
  /** 月份分组标题（如「2026 年 11 月」），首条为真，其余为空 */
  monthLabel: string;
  title: string;
  sub: string;
  amountText: string;
}

Page({
  data: {
    pageStyle: '',
    categoryName: '',
    /** 区间文案 */
    rangeText: '',
    /** 合计金额 */
    totalText: '--',
    /** 总笔数 */
    totalCount: 0,
    /** 已渲染的行 */
    items: [] as TxRow[],
    /** 是否还有更多 */
    hasMore: false,
    /** 加载完的提示 */
    allLoaded: false,
    hasData: false
  },

  onLoad(options: Record<string, string>) {
    applyPageSkin(this);
    const { params: q } = resolveAgentParams(this, options);
    (this as any)._q = q;
    this.setData({ categoryName: q.cat ? decodeURIComponent(q.cat) : '' });
    this.load();
  },

  onShow() {
    // 从详情页返回时数据可能变了，重新读（保持已加载条数）
    if ((this as any)._all) this.render();
  },

  /** 触底加载下一批 */
  onReachBottom() {
    const all: TxRow[] = (this as any)._all || [];
    const shown: number = (this as any)._shown || 0;
    if (shown >= all.length) return;
    (this as any)._shown = Math.min(shown + PAGE_SIZE, all.length);
    this.render();
  },

  /** 读数据 → 排序分组 → 渲染首批 */
  load() {
    const storage = getStorage();
    const q = (this as any)._q || {};
    const categoryName = this.data.categoryName;

    const categories = listCategories(storage);
    const cat = categories.find(c => c.name === categoryName || c.name.includes(categoryName));
    if (!cat) {
      this.setData({ hasData: false });
      return;
    }

    const cars = listCars(storage);

    // 区间：start/end 优先，其次按 rangeType 推（与分类明细页同口径）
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

    // 单车（从车辆详情进来时带 id）
    const carId = q.id ? decodeURIComponent(q.id) : '';

    const hits = listCosts(storage)
      .filter(c => !c.deleted && c.costDate >= start && c.costDate <= end)
      .filter(c => c.categorySourceId === cat.sourceId)
      .filter(c => !carId || c.carSourceId === carId)
      .sort((a, b) => b.costDate - a.costDate);

    const total = hits.reduce((s, c) => s + c.amount, 0);

    // 按月分组：跨月时插一行「2026 年 11 月」，长列表更好找
    const all: TxRow[] = [];
    let lastMonth = '';
    for (const c of hits) {
      const d = new Date(c.costDate);
      const monthKey = `${d.getFullYear()}-${d.getMonth()}`;
      const mm = `${d.getMonth() + 1}`.padStart(2, '0');
      const dd = `${d.getDate()}`.padStart(2, '0');
      const hh = `${d.getHours()}`.padStart(2, '0');
      const mi = `${d.getMinutes()}`.padStart(2, '0');
      const car = cars.find(x => x.sourceId === c.carSourceId);
      all.push({
        id: c.sourceId,
        day: `${mm}-${dd}`,
        time: `${hh}:${mi}`,
        monthLabel: monthKey !== lastMonth ? `${d.getFullYear()} 年 ${d.getMonth() + 1} 月` : '',
        title: c.remark || cat.name,
        sub: [car?.name, c.remark ? cat.name : ''].filter(Boolean).join(' · '),
        amountText: `¥${c.amount.toFixed(2)}`
      });
      lastMonth = monthKey;
    }

    (this as any)._all = all;
    (this as any)._shown = Math.min(PAGE_SIZE, all.length);

    const rangeText =
      q.start && q.end
        ? `${q.start.slice(5)} ~ ${q.end.slice(5)}`
        : q.rangeType === 'month'
          ? `${Number(q.year) || new Date().getFullYear()} 年 ${Number(q.month) || new Date().getMonth() + 1} 月`
          : q.rangeType === 'all'
            ? '全部时间'
            : `${Number(q.year) || new Date().getFullYear()} 年度`;

    this.setData({
      categoryName: cat.name,
      rangeText,
      totalText: `¥${total.toFixed(2)}`,
      totalCount: hits.length,
      hasData: hits.length > 0
    });
    this.render();
  },

  /** 按已加载条数切片渲染 */
  render() {
    const all: TxRow[] = (this as any)._all || [];
    const shown: number = (this as any)._shown || 0;
    // 分组标题只在「该月第一条可见」时显示，否则上拉后会重复
    const items = all.slice(0, shown).map((row, i) => {
      if (!row.monthLabel) return row;
      const prev = i > 0 ? all[i - 1].monthLabel : '';
      // 上一条属于同一个月（prev 为空说明同月）→ 不重复显示
      return i === 0 || prev ? row : { ...row, monthLabel: '' };
    });
    this.setData({
      items,
      hasMore: shown < all.length,
      allLoaded: shown >= all.length && all.length > 0
    });
  }
});
