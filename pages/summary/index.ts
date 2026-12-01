// 数据总览（全车汇总）
//
// 与「车辆统计页」的区别只有一处：这里算的是**所有车的合计**。
// 版式与统计页保持一致（维度切换 → 指标卡 → 柱状图 → 分类 → 各车明细），用户不用学两套。
//
// 它是普通页（非 tabBar）——AI 接力时能带 rangeType/year/month 参数，
// 落到这里就是用户问的那个区间；tabBar 页会被 switchTab 丢掉 query。
import { getStorage } from '../../store/index';
import { listCars } from '../../services/car.service';
import { listCategories, listCosts } from '../../services/cost.service';
import { listRefuels } from '../../services/refuel.service';
import { buildOverview } from '../../services/overview.service';
import { rebuildConsumptionsGrouped } from '../../domain/fuel.service';
import { GRANULARITY_LABEL, buildSummary, SummarySnapshot } from '../../domain/summary.service';
import { StatsRange, TrendGranularity, TrendPoint } from '../../domain/stats.service';
import { Cost, FuelConsumption, RefuelLog } from '../../types/models';
import { formatCompact } from '../../utils/num-format';
import { applyPageSkin } from '../../utils/skin';
import { resolveAgentParams, safeDecode } from '../../utils/agent-handoff';
import { DonutSegment } from '../../utils/chart-render';

interface BarView {
  label: string;
  /** 高度百分比（相对最大值） */
  height: string;
  /** 左偏移百分比：只画有数据的柱子，横轴仍按真实位置 */
  left: string;
  /** 宽度百分比 */
  width: string;
  /** 柱子自己的时间标签（当天 / 当月 / 当年，随粒度） */
  dateText: string;
  /** 该桶金额 */
  valueText: string;
  /** 气泡水平定位：柱中心百分比；页面用它把气泡钉在柱子正上方 */
  tipLeft: string;
}

interface AxisTick {
  text: string;
  left: string;
}

interface CarRowView {
  carSourceId: string;
  name: string;
  subText: string;
  totalText: string;
  color: string;
}

const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

Page({
  data: {
    pageStyle: '',
    rangeType: 'year' as 'month' | 'year' | 'all' | 'custom',
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    years: [] as number[],
    months: MONTHS,
    /** 自定义区间的起止日期（date picker 的 value 是 YYYY-MM-DD） */
    startDate: '',
    endDate: '',
    hasCar: true,
    carCount: '0',
    mileageText: '0',
    pendingCount: '0',
    totalText: '¥0.00',
    perKmText: '¥0.000',
    energyPercentText: '0%',
    /** 图表粒度角标：日 / 月 / 年 */
    granularityLabel: '月',
    bars: [] as BarView[],
    axis: [] as AxisTick[],
    /** 当前点中的柱子下标；-1 = 无 */
    activeBar: -1,
    /** 点中柱子后显示的时间与金额（气泡跟柱子走，不占图表外的空间） */
    activeBarText: '',
    /** 气泡的水平定位：钉在被点柱子的正上方（百分比） */
    activeTipLeft: '50%',
    donutSegments: [] as DonutSegment[],
    donutTotal: '',
    /** 环图选中扇区：-1 = 无；比例条与它联动 */
    activeCat: -1,
    catRows: [] as Array<{
      name: string;
      amountText: string;
      /** 占比文案（34.8%），比例条右侧展示 */
      percentText: string;
      color: string;
      width: string;
    }>,
    carRows: [] as CarRowView[],
    emptyChart: false,
    /** 是否由小微卡片接力进入（仅用于埋点/调试，不影响渲染） */
    fromAgent: false,
    /** 接力指定的分类名：进页面后自动滚到分类卡并高亮（如「加油」） */
    focusCat: '',
    /** 分类区首次提示「点 › 看某类明细」，用户关掉后不再显示 */
    showCatTip: false,
    /** 接力指定 focus=energy：滚到能耗指标卡（用户问油耗/电耗时） */
    focusEnergy: false,
    /** 指标卡三：油费合计 / 平均油耗 / 平均电耗 */
    fuelCostText: '',
    /** 油费 / 电费合计的标题（纯电车显示「电费合计」） */
    energyCostTitle: '油费合计',
    /** 同比 / 环比说明（空字符串表示不显示） */
    compareText: '',
    avgFuelText: '',
    avgEvText: ''
  },

  onLoad(query: Record<string, string>) {
    applyPageSkin(this);
    // 三层兜底：URL → handoff.query → handoff.payload（query 不保证送达）
    const { params: q, fromAgent } = resolveAgentParams(this, query);

    /**
     * 单车问题在这里转一次，去单车统计页。
     *
     * mcp 里一个接口只能声明一个 landing 页，queryStats 声明的是本页（全车视图），
     * 于是「小鹏 P7 这一年花了多少」也落在全车总览——用户看到的数字是对的，
     * 页面却是错的（报告里 8 条「查某车花费却显示多车总览」都是这个原因）。
     * 这里当路由器：带 id 就立刻 redirect 到 pages/statistics。
     *
     * 车 id 有两个来源：URL 的 `id`，以及 handoff payload 的 `carId`
     * （query 未必被平台拼到 URL 上，只认 payload 就能兜住）。
     */
    const singleId = (q.id || q.carId) ? safeDecode(q.id || q.carId) : '';
    if (singleId) {
      const rType = q.rangeType || q.range || (q.start && q.end ? 'custom' : 'all');
      const parts = [
        `id=${encodeURIComponent(singleId)}`,
        `range=${encodeURIComponent(rType)}`,
        q.year ? `year=${q.year}` : '',
        q.month ? `month=${q.month}` : '',
        q.start ? `start=${q.start}` : '',
        q.end ? `end=${q.end}` : ''
      ].filter(Boolean);
      wx.redirectTo({ url: `/pages/statistics/index?${parts.join('&')}` });
      return;
    }

    /**
     * 指定分类 → 转发到**分类专项页**。
     *
     * mcp 里 queryStats 只能声明一个 landing 页（本页），但「今年加油花了多少」
     * 落全车总览时分类金额要往下翻才看得到——报告里「打开的是总览页不是
     * 加油专项页」「没看到停车金额」都是这个原因。这里当路由器转一次。
     *
     * 分类名可能来自三处（平台不一定把哪个送到页面）：
     *   ① URL 参数 cat   ② handoff.payload.cat   ③ handoff.payload.categoryName
     * 三处都找不到就退而求其次：把「当前区间」原样带过去。
     */
    const catName = (q.cat || q.categoryName || '').trim();
    if (catName) {
      // 区间类型两个键名都认（接口侧 summaryQuery 用 rangeType、carStatsQuery 用 range）
      const rt = q.rangeType || q.range || '';
      const parts = [
        `cat=${encodeURIComponent(catName)}`,
        q.id ? `id=${encodeURIComponent(q.id)}` : '',
        q.start ? `start=${q.start}` : '',
        q.end ? `end=${q.end}` : '',
        rt ? `rangeType=${rt}` : '',
        q.year ? `year=${q.year}` : '',
        q.month ? `month=${q.month}` : ''
      ].filter(Boolean);
      wx.redirectTo({ url: `/pages/category/index?${parts.join('&')}` });
      return;
    }

    const now = new Date();
    // 区间类型两个键名都认：summaryQuery 用 rangeType、carStatsQuery 用 range
    const rtIn = q.rangeType || q.range || '';
    const type =
      rtIn === 'month'
        ? 'month'
        : rtIn === 'all'
          ? 'all'
          : rtIn === 'custom'
            ? 'custom'
            : 'year';
    const year = Number(q.year) || now.getFullYear();
    const month = Math.min(12, Math.max(1, Number(q.month) || now.getMonth() + 1));
    // 自定义区间：没传就默认最近 14 天（含今天）
    const endDate = q.end || this.formatDate(now.getTime());
    const startDate = q.start || this.formatDate(now.getTime() - 13 * 86400000);

    const storage = getStorage();
    const years = this.buildYears(storage);

    this.setData(
      {
        rangeType: type,
        year,
        month,
        startDate,
        endDate,
        years,
        fromAgent,
        // focus=category&cat=加油 → 定位到该分类；focus=energy → 定位到能耗卡
        focusCat: q.cat ? safeDecode(q.cat) : '',
        focusEnergy: q.focus === 'energy',
        // 首次进总览页提示「点 › 看某类明细」，用户关过一次就不再打扰
        showCatTip: (() => {
          try {
            return !wx.getStorageSync('icar:catTipDismissed');
          } catch (e) {
            return false;
          }
        })()
      },
      () => this.load()
    );
  },

  onShow() {
    this.load();
  },

  /** 年份列表：最近 6 年 + 数据里出现过的年份，新的在前 */
  buildYears(storage: ReturnType<typeof getStorage>): number[] {
    const now = new Date().getFullYear();
    const set = new Set<number>();
    for (let i = 0; i < 6; i++) set.add(now - i);
    for (const c of listCars(storage)) {
      for (const cost of listCosts(storage, c.sourceId)) {
        set.add(new Date(cost.costDate).getFullYear());
      }
    }
    return [...set].sort((a, b) => b - a);
  },

  load() {
    const storage = getStorage();
    const cars = listCars(storage);
    if (!cars.length) {
      this.setData({ hasCar: false });
      return;
    }

    const range = this.currentRange();
    const categories = listCategories(storage);

    // 全车数据：按车取，再拼成一份（buildSummary 内部再按车拆回 buildStats）
    const costs: Cost[] = [];
    const refuels: RefuelLog[] = [];
    const consumptions: FuelConsumption[] = [];
    for (const car of cars) {
      const carRefuels = listRefuels(storage, car.sourceId);
      costs.push(...listCosts(storage, car.sourceId));
      refuels.push(...carRefuels);
      consumptions.push(...rebuildConsumptionsGrouped([...carRefuels].sort((a, b) => a.fuelDate - b.fuelDate)));
    }

    const snap: SummarySnapshot = buildSummary(range, costs, refuels, consumptions, categories, cars);

    /**
     * 同比 / 环比：用户常问「跟去年比是涨了还是降了」，
     * 页面只有一张今年的图，等于没回答——这里再算一次上一期，给一行对比。
     * 只在「年 / 月」这种有明确上一期的区间下出现，全部时间和自定义区间不硬凑。
     */
    const prev = this.prevRangeOf(range);
    let compareText = '';
    if (prev) {
      const last = buildSummary(prev.range, costs, refuels, consumptions, categories, cars);
      const curTotal = snap.expense.total;
      const lastTotal = last.expense.total;
      if (lastTotal > 0) {
        const delta = ((curTotal - lastTotal) / lastTotal) * 100;
        compareText =
          `较${prev.label} ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%` +
          `（¥${lastTotal.toFixed(2)} → ¥${curTotal.toFixed(2)}）`;
      } else if (curTotal > 0) {
        compareText = `${prev.label}没有支出，本期 ¥${curTotal.toFixed(2)}`;
      }
    }
    const overview = buildOverview(storage, Date.now());

    const granularity: TrendGranularity = snap.trendGranularity;
    const bars = this.buildBars(snap.costTrend, granularity, range);

    /**
     * 区间内零支出时，`bars`/`axis` 都是空数组，图表区会留一片空白——
     * 用户不知道是「没数据」还是「页面坏了」。`emptyChart` 之前只在 data 里
     * 初始化为 false、全项目没有一处置真，等于这个空态从来没生效过。
     */
    const emptyChart = snap.costTrend.length === 0 || snap.expense.total === 0;

    // 分类环图：与统计页同一组件；比例条用 activeCat 联动高亮
    const donutSegments: DonutSegment[] = snap.categories.map(c => ({
      name: c.name,
      amount: formatCompact(c.amount),
      percent: c.percent,
      color: c.color
    }));

    this.setData({
      hasCar: true,
      carCount: String(snap.carCount),
      mileageText: formatCompact(snap.mileageIncreased),
      pendingCount: String(overview.pendingCount),
      totalText: `¥${formatCompact(snap.expense.total)}`,
      perKmText: `¥${snap.expense.perKm.toFixed(3)}`,
      energyPercentText: `${snap.expense.energyPercent}%`,
      compareText,
      fuelCostText: `¥${formatCompact(snap.energy.fuelCost)}`,
      // 纯电车不该显示「油费合计」——它没有油。标题随能源类型走
      energyCostTitle: cars.some(c => c.energyType === 'ev') ? '电费合计' : '油费合计',
      // 没有有效区间时显示「--」：0.00 L/100km 会被当成「不烧油」
      avgFuelText: snap.energy.avgFuelConsumption > 0 ? snap.energy.avgFuelConsumption.toFixed(2) : '--',
      avgEvText: snap.energy.avgEvConsumption > 0 ? snap.energy.avgEvConsumption.toFixed(2) : '--',
      granularityLabel: GRANULARITY_LABEL[granularity],
      bars: bars.bars,
      emptyChart,
      axis: bars.axis,
      activeBar: -1,
      activeBarText: '',
      activeTipLeft: '50%',
      donutSegments,
      donutTotal: formatCompact(snap.expense.total),
      activeCat: -1,
      catRows: snap.categories.map(c => ({
        name: c.name,
        // 加了箭头后横向变挤：金额只留数字，笔数移到占比里
        amountText: `¥${c.amount.toFixed(2)}`,
        percentText: `${c.percent}%`,
        color: c.color,
        // 条宽用占比，最短留 4% 免得看不见
        width: `${Math.max(4, c.percent)}%`
      })),
      carRows: snap.cars.map((c, i) => ({
        carSourceId: c.carSourceId,
        name: c.name,
        // 「哪些车是混动」这类问题要在页面上直接看得到类型，不能只靠名字猜
        typeText: c.energyType === 'ev' ? '纯电' : c.energyType === 'hybrid' ? '混动' : '燃油',
        subText:
          c.consumption > 0
            ? `${c.consumptionUnit === 'kWh/100km' ? '电耗' : '油耗'} ${c.consumption.toFixed(2)} ${c.consumptionUnit} · ${c.mileage} km`
            : `暂无有效${c.consumptionUnit === 'kWh/100km' ? '电耗' : '油耗'}区间 · ${c.mileage} km`,
        totalText: `¥${c.totalExpense.toFixed(2)}`,
        color: snap.categories.length ? ['#3B82F6', '#22C55E', '#F59E0B', '#EF4444', '#A855F7', '#14B8A6'][i % 6] : '#3B82F6'
      }))
    });

    /**
     * 接力带了 focus=category&cat=加油 时，进页面直接滚到分类卡并高亮那一行。
     *
     * 评测轨迹里的原话是「调出了数据总览界面，但没滑动到加油数据那里」——
     * 页面是对的，但用户要的数字在第 3 屏，等于没给到。
     */
    const focusCat = this.data.focusCat;
    if (focusCat) {
      const idx = snap.categories.findIndex(c => c.name.includes(focusCat) || focusCat.includes(c.name));
      if (idx >= 0) {
        this.setData({ activeCat: idx });
        // 等渲染完成再滚，否则拿不到节点位置
        (wx as any).nextTick
          ? (wx as any).nextTick(() => this.scrollTo('#catCard'))
          : setTimeout(() => this.scrollTo('#catCard'), 50);
      }
    } else if (this.data.focusEnergy) {
      // 问的是油耗/电耗/油费 → 停在能耗卡上
      (wx as any).nextTick
        ? (wx as any).nextTick(() => this.scrollTo('#energyCard'))
        : setTimeout(() => this.scrollTo('#energyCard'), 50);
    }
  },

  /** 滚到指定卡片（offsetTop 留一点顶部余量，别贴着导航栏） */
  scrollTo(selector: string) {
    (wx as any).pageScrollTo({ selector, duration: 300, offsetTop: -12 });
  },

  /** 上一期区间：年→去年、月→上个月（跨年自动回退）；其他区间返回 null */
  prevRangeOf(range: StatsRange): { range: StatsRange; label: string } | null {
    if (range.type === 'year') {
      return { range: { type: 'year', year: range.year - 1 }, label: '去年' };
    }
    if (range.type === 'month') {
      const y = range.month === 1 ? range.year - 1 : range.year;
      const m = range.month === 1 ? 12 : range.month - 1;
      return { range: { type: 'month', year: y, month: m }, label: '上个月' };
    }
    return null;
  },

  currentRange(): StatsRange {
    const { rangeType, year, month, startDate, endDate } = this.data;
    if (rangeType === 'all') return { type: 'all' };
    if (rangeType === 'month') return { type: 'month', year, month };
    if (rangeType === 'custom') {
      return {
        type: 'custom',
        start: this.parseDate(startDate),
        // end 必须含当天：只取 00:00 会把最后一天的记录全部排除
        // （「国庆 10/1~10/7」查不到 10/7 的停车费，就是这个原因）
        end: new Date(this.parseDate(endDate)).setHours(23, 59, 59, 999)
      };
    }
    return { type: 'year', year };
  },

  /** YYYY-MM-DD → 当天 00:00 的时间戳（解析失败回落到今天） */
  parseDate(text: string): number {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || '');
    if (!m) return Date.now();
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
  },

  /** 时间戳 → YYYY-MM-DD（date picker 的 value 需要） */
  formatDate(ts: number): string {
    const d = new Date(ts);
    const mm = `${d.getMonth() + 1}`.padStart(2, '0');
    const dd = `${d.getDate()}`.padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
  },

  /**
   * 柱状图数据。
   *
   * 「只画有数据的桶，横轴按真实位置」——月视图下 31 根柱子每根不到 9rpx，
   * 全画会糊成一片；按真实位置定位则能看出「哪几天花了钱、中间空了多久」。
   * 每根柱子带 dateText（当天/当月/当年，随粒度），点击时展示。
   */
  buildBars(points: TrendPoint[], granularity: TrendGranularity, range: StatsRange) {
    if (!points.length) return { bars: [] as BarView[], axis: [] as AxisTick[] };

    const max = points.reduce((m, p) => Math.max(m, p.value), 0) || 1;
    /**
     * 自定义区间按「第几个桶」排布，而不是按日期落在 1~31 的格子里——
     * 「国庆那几天」只有 7 天，按日期摆会挤在右侧一小段，左边大片空白。
     */
    const byIndex = granularity === 'day' && range.type === 'custom';
    const slotCount = granularity === 'day' ? (byIndex ? points.length : 31) : granularity === 'month' ? 12 : points.length;

    // 每个点落在第几个槽位
    const slotOf = (label: string, idx: number): number => {
      if (granularity === 'day') return byIndex ? idx : Math.max(0, Number(label) - 1);
      if (granularity === 'month') {
        // 跨年时 label 形如 2026-03 / 3月，取月份数字
        const m = Number((label.match(/(\d+)(?!.*\d)/) || [])[1]);
        return Math.max(0, (m || 1) - 1);
      }
      return points.findIndex(p => p.label === label);
    };

    const slotWidth = 100 / slotCount;
    const bars: BarView[] = points.map((p, idx) => {
      const slot = slotOf(p.label, idx);
      // 柱中心的百分比：气泡钉在这里（柱子 left + 半宽）
      const left = slot * slotWidth;
      const width = slotWidth * 0.72;
      return {
        label: p.label,
        height: `${Math.max(3, Math.round((p.value / max) * 100))}%`,
        left: `${left.toFixed(2)}%`,
        // 留一点间隙，柱子才不会连成一整块
        width: `${width.toFixed(2)}%`,
        dateText: this.barDateText(p.label, granularity, range),
        valueText: `¥${p.value.toFixed(2)}`,
        tipLeft: `${(left + width / 2).toFixed(2)}%`
      };
    });

    const axis: AxisTick[] = [];
    if (granularity === 'day' && byIndex) {
      // 桶数不定，均匀取 6 个刻度，标签用数据自带的日期
      const step = Math.max(1, Math.ceil(points.length / 6));
      points.forEach((p, i) => {
        if (i % step === 0) axis.push({ text: p.label, left: `${(i * slotWidth).toFixed(2)}%` });
      });
    } else if (granularity === 'day') {
      for (const d of [1, 5, 10, 15, 20, 25, 30]) {
        axis.push({ text: String(d), left: `${((d - 1) * slotWidth).toFixed(2)}%` });
      }
    } else if (granularity === 'month') {
      for (let m = 1; m <= 12; m++) {
        axis.push({ text: String(m), left: `${((m - 1) * slotWidth).toFixed(2)}%` });
      }
    } else {
      points.forEach((p, i) => {
        axis.push({ text: p.label, left: `${(i * slotWidth).toFixed(2)}%` });
      });
    }

    return { bars, axis };
  },

  /** 柱子对应的时间全称：点中时展示用 */
  barDateText(label: string, granularity: TrendGranularity, range: StatsRange): string {
    if (granularity === 'day') {
      if (range.type === 'month') {
        return `${range.year} 年 ${range.month} 月 ${Number(label)} 日`;
      }
      if (range.type === 'custom') {
        // 自定义区间的日标签形如 9/3（跨月）或 3（区间只在单月内）
        const y = new Date(range.start).getFullYear();
        return label.indexOf('/') >= 0 ? `${y} 年 ${label}` : `${new Date(range.start).getMonth() + 1} 月 ${label} 日`;
      }
      return `${Number(label)} 日`;
    }
    if (granularity === 'month') {
      // 跨年时 label 形如 2026-03 / 3月
      const m = Number((label.match(/(\d+)(?!.*\d)/) || [])[1]) || 1;
      const y = range.type === 'year' ? range.year : new Date().getFullYear();
      return `${y} 年 ${m} 月`;
    }
    return `${label} 年`;
  },

  /** 点柱子：气泡钉在该柱正上方；再点同一根取消 */
  onTapBar(e: WechatMiniprogram.TouchEvent) {
    const idx = Number(e.currentTarget.dataset.idx);
    if (idx === this.data.activeBar) {
      this.setData({ activeBar: -1, activeBarText: '', activeTipLeft: '50%' });
      return;
    }
    const bar = this.data.bars[idx];
    if (!bar) return;
    this.setData({
      activeBar: idx,
      activeBarText: `${bar.dateText} · ${bar.valueText}`,
      activeTipLeft: bar.tipLeft
    });
  },

  /** 环图点扇区 → 比例条同步高亮；点比例条反向驱动扇区（与统计页图例同款联动） */
  onDonutChange(e: WechatMiniprogram.CustomEvent<{ index: number }>) {
    this.setData({ activeCat: e.detail.index });
  },

  onTapCatRow(e: WechatMiniprogram.TouchEvent) {
    const idx = Number(e.currentTarget.dataset.idx);
    this.setData({ activeCat: idx === this.data.activeCat ? -1 : idx });
  },

  /**
   * 点分类行最右侧的箭头 → 进该分类明细页。
   *
   * 与整行的 onTapCatRow 分工：整行只做「高亮 + 环图联动」，箭头才跳转。
   * 箭头上用 catchtap 阻断冒泡，所以不会同时触发高亮。
   */
  onTapCatDetail(e: WechatMiniprogram.TouchEvent) {
    const name = String(e.currentTarget.dataset.name || '');
    if (!name) return;

    // 把当前区间原样带过去，否则明细页会回落到「今年」
    const { rangeType, year, month, startDate, endDate } = this.data;
    const parts = [
      `cat=${encodeURIComponent(name)}`,
      `rangeType=${rangeType}`,
      rangeType === 'year' || rangeType === 'month' ? `year=${year}` : '',
      rangeType === 'month' ? `month=${month}` : '',
      rangeType === 'custom' && startDate ? `start=${startDate}` : '',
      rangeType === 'custom' && endDate ? `end=${endDate}` : ''
    ].filter(Boolean);

    wx.navigateTo({ url: `/pages/category/index?${parts.join('&')}` });
  },

  /** 关掉「点 › 看明细」的首次提示 */
  onDismissCatTip() {
    try {
      wx.setStorageSync('icar:catTipDismissed', 1);
    } catch (e) {
      // 存不了就每次显示，不影响功能
    }
    this.setData({ showCatTip: false });
  },

  onRangeChange(e: WechatMiniprogram.TouchEvent) {
    const type = e.currentTarget.dataset.type as 'month' | 'year' | 'all' | 'custom';
    this.setData({ rangeType: type }, () => this.load());
  },

  onYearChange(e: WechatMiniprogram.PickerChange) {
    // picker 的 value 是索引，不是年份本身
    const idx = Number(e.detail.value);
    this.setData({ year: this.data.years[idx] }, () => this.load());
  },

  onMonthChange(e: WechatMiniprogram.PickerChange) {
    this.setData({ month: Number(e.detail.value) + 1 }, () => this.load());
  },

  /** 自定义区间：起点（大于终点时把终点一起推后，避免出现负区间） */
  onStartDateChange(e: WechatMiniprogram.PickerChange) {
    const startDate = String(e.detail.value);
    const endDate = startDate > this.data.endDate ? startDate : this.data.endDate;
    this.setData({ startDate, endDate }, () => this.load());
  },

  onEndDateChange(e: WechatMiniprogram.PickerChange) {
    const endDate = String(e.detail.value);
    const startDate = endDate < this.data.startDate ? endDate : this.data.startDate;
    this.setData({ startDate, endDate }, () => this.load());
  },

  /** 各车明细 → 单车统计页，并把当前区间带过去 */
  onTapCar(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    const { rangeType, year, month } = this.data;
    const q = rangeType === 'month' ? `&year=${year}&month=${month}` : rangeType === 'year' ? `&year=${year}` : '';
    wx.navigateTo({ url: `/pages/statistics/index?id=${id}&range=${rangeType}${q}` });
  },

  onBack() {
    wx.navigateBack();
  }
});
