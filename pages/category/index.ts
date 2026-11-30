// 分类专项页
//
// 为什么单独一页：用户问「今年加油花了多少」时，落到数据总览（全车视图）
// 只能看到一堆指标，分类金额要往下翻才找得到——报告里「打开的是总览页
// 不是加油专项页」「没看到停车金额」都是这个原因。
//
// 这一页只讲一件事：**某个分类在某个区间里花了多少**。
import { getStorage } from '../../store/index';
import { listCars } from '../../services/car.service';
import { listCategories, listCosts } from '../../services/cost.service';
import { getConsumptions, listRefuels } from '../../services/refuel.service';
import { applyPageSkin } from '../../utils/skin';
import { resolveAgentParams } from '../../utils/agent-handoff';

interface CarRow {
  carSourceId: string;
  name: string;
  energyText: string;
  amountText: string;
  count: number;
}

Page({
  data: {
    pageStyle: '',
    /** 分类名（如「加油」） */
    categoryName: '',
    /** 区间文案 */
    rangeText: '',
    /** 该分类总金额 */
    totalText: '--',
    /** 笔数 */
    countText: '0',
    /** 占全部支出的比例 */
    percentText: '--',
    /** 每公里成本（区间里程足够时才有） */
    perKmText: '--',
    /** 按车拆分 */
    carRows: [] as CarRow[],
    /** 明细（最近几笔） */
    items: [] as Array<{ dateText: string; name: string; amountText: string }>,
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
      void getConsumptions;
    }

    const perCar = new Map<string, { amount: number; count: number }>();
    for (const c of hits) {
      const e = perCar.get(c.carSourceId) || { amount: 0, count: 0 };
      e.amount += c.amount;
      e.count += 1;
      perCar.set(c.carSourceId, e);
    }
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
          amountText: `¥${v.amount.toFixed(2)}`,
          count: v.count
        };
      })
      .sort((a, b) => b.count - a.count);

    const items = hits
      .slice()
      .sort((a, b) => b.costDate - a.costDate)
      .slice(0, 10)
      .map(c => {
        const d = new Date(c.costDate);
        const mm = `${d.getMonth() + 1}`.padStart(2, '0');
        const dd = `${d.getDate()}`.padStart(2, '0');
        return {
          dateText: `${d.getFullYear()}-${mm}-${dd}`,
          name: c.remark || cat.name,
          amountText: `¥${c.amount.toFixed(2)}`
        };
      });

    const rangeText = q.start && q.end ? `${q.start.slice(5)} ~ ${q.end.slice(5)}` : '本年度';

    this.setData({
      categoryName: cat.name,
      rangeText,
      totalText: `¥${total.toFixed(2)}`,
      countText: String(hits.length),
      percentText: allTotal > 0 ? ((total * 100) / allTotal).toFixed(1) : '0.0',
      perKmText: mileage > 0 ? `¥${(total / mileage).toFixed(3)}` : '--',
      carRows,
      items,
      hasData: hits.length > 0
    });
  }
});
