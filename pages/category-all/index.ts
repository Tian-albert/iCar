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
import { resolveAgentParams, safeDecode } from '../../utils/agent-handoff';
import { parsePageRange, inRange } from '../../utils/date';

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
    this.setData({ categoryName: q.cat ? safeDecode(q.cat) : '' });
    this.load();
  },

  onShow() {
    /**
     * 从别的页面返回时数据可能变了（编辑/删除了一条记录），要**真正重读**。
     *
     * 原来只 `render()` 复用 `_all` 缓存，列表与合计仍是旧值——
     * 用户删完记录回来发现还在，会以为没删掉。
     * `load()` 内部会按 `_shown` 保留已加载条数（见下方 load 末尾）。
     */
    if ((this as any)._loadedOnce) this.load();
    (this as any)._loadedOnce = true;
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

    // 区间：与分类明细页共用 parsePageRange（含 rangeType=all 的正确处理）
    const range = parsePageRange(q);
    const start = range.start;
    const end = range.end;

    // 单车（从车辆详情进来时带 id）
    const carId = q.id ? safeDecode(q.id) : '';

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
    /**
     * 保留已加载条数：`onShow` 重读数据时不能把用户滚了几屏的列表缩回 10 条。
     * 首次进入（`_shown` 未定义）才取 PAGE_SIZE。
     */
    const prevShown = Number((this as any)._shown) || 0;
    (this as any)._shown = Math.min(
      Math.max(prevShown, PAGE_SIZE),
      all.length
    );

    this.setData({
      categoryName: cat.name,
      rangeText: range.label,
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
    /**
     * 直接切片即可：`monthLabel` 在 `load()` 里已经按「与上一条是否同月」算好了，
     * 只有每月第一条才带值。
     *
     * 原来这里又加了一层「上一条 monthLabel 为空就清空」的判断——而月首条的
     * 上一条恰好 monthLabel 为空（同月），于是除第一条外**所有**月份标题都被清掉，
     * 跨月长列表完全没有分隔。
     */
    this.setData({
      items: all.slice(0, shown),
      hasMore: shown < all.length,
      allLoaded: shown >= all.length && all.length > 0
    });
  }
});
