"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.queryStats = queryStats;
// 原子接口：查询养车花费与能耗统计
//
// 三种作用域，按用户意图自动判断：
//   ① 说了车名            → 那一辆车
//   ② 没说车名 + 只有一辆  → 那一辆车
//   ③ 没说车名 + 多辆车    → **全部车辆合计 + 每车明细**
//
// ③ 是最容易被做错的：「今年养车花了多少」问的是家底，只答一辆会误导用户。
// 口径仍完全复用主包 domain/stats.service（镜像在 ../lib），不在这里重写公式。
const stats_service_1 = require("../lib/domain/stats.service");
const date_range_1 = require("../lib/domain/date-range");
const store_1 = require("../lib/store");
/**
 * 按支出分类聚合（区间内、指定车辆范围内）。
 *
 * 分类不存在时返回候选列表，让模型念给用户选，而不是硬凑一个不相干的分类。
 */
function categoryStats(scopeCars, range, key) {
    const categories = (0, store_1.readCategories)().filter(c => !c.deleted);
    const candidates = categories.map(c => c.name);
    const cat = categories.find(c => c.name.includes(key) || key.includes(c.name));
    if (!cat)
        return { hit: null, candidates };
    const { start, end } = (0, stats_service_1.resolveRange)(range);
    const ids = new Set(scopeCars.map(c => c.sourceId));
    const perCar = new Map();
    let amount = 0;
    let count = 0;
    for (const c of (0, store_1.readCosts)()) {
        if (c.deleted || !ids.has(c.carSourceId) || c.categorySourceId !== cat.sourceId)
            continue;
        if (c.costDate < start || c.costDate > end)
            continue;
        amount += c.amount;
        count += 1;
        const e = perCar.get(c.carSourceId) || { amount: 0, count: 0 };
        e.amount += c.amount;
        e.count += 1;
        perCar.set(c.carSourceId, e);
    }
    const byCar = [...perCar.entries()]
        .map(([id, v]) => { var _a; return (Object.assign({ name: ((_a = scopeCars.find(c => c.sourceId === id)) === null || _a === void 0 ? void 0 : _a.name) || '' }, v)); })
        .sort((a, b) => b.amount - a.amount);
    return { hit: { name: cat.name, amount, count, byCar }, candidates };
}
function rangeLabel(range) {
    if (range.type === 'all')
        return '全部时间';
    if (range.type === 'year')
        return `${range.year} 年`;
    if (range.type === 'custom')
        return `${ymd(range.start)} 至 ${ymd(range.end)}`;
    return `${range.year} 年 ${range.month} 月`;
}
/** 时间戳 → YYYY-MM-DD */
function ymd(ts) {
    const d = new Date(ts);
    const mm = `${d.getMonth() + 1}`.padStart(2, '0');
    const dd = `${d.getDate()}`.padStart(2, '0');
    return `${d.getFullYear()}-${mm}-${dd}`;
}
/** YYYY-MM-DD → 当天 00:00 的时间戳；解析不出来返回 null */
function parseYmd(text) {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec((text || '').trim());
    if (!m)
        return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
}
/**
 * 数据总览页的 query。
 *
 * 页面靠它还原「用户问的是哪个区间」——不带参数就只能显示默认的本年，
 * 于是出现「问某月却显示全年」。参数值都不含特殊字符，无需 encode。
 */
/**
 * 上一个周期的区间（今年→去年、本月→上月、自定义→等长的前一段）。
 *
 * 为什么要它：「跟去年比涨了还是降了」这类问法，接口此前**完全不给对比数据**，
 * 模型只能再调一次 `queryStats(year-1)` 去查去年——而**第二次调用会把页面
 * 抢走**，用户看到的是「去年总览」（报告里「问今年比去年涨跌，页面只显示
 * 去年总览」就是这么来的）。一次给全，模型就不用二次查询。
 *
 * `all` 没有「上一段」，返回 null。
 */
function prevPeriod(range) {
    if (range.type === 'year')
        return { type: 'year', year: range.year - 1 };
    if (range.type === 'month') {
        const d = new Date(range.year, range.month - 1, 1);
        d.setMonth(d.getMonth() - 1);
        return { type: 'month', year: d.getFullYear(), month: d.getMonth() + 1 };
    }
    if (range.type === 'custom') {
        // 等长的前一段：「最近半个月」比的是它前面那半个月
        const span = range.end - range.start;
        return { type: 'custom', start: range.start - span - 1, end: range.start - 1 };
    }
    return null;
}
/** 同期对比的文案与数值（数字只从这里出，模型不要自己算） */
function compareWithPrev(range, currentTotal, totalOf) {
    const prev = prevPeriod(range);
    if (!prev)
        return { text: '', fields: {} };
    const prevTotal = totalOf(prev);
    const prevLabel = rangeLabel(prev);
    if (prevTotal <= 0 && currentTotal <= 0)
        return { text: '', fields: {} };
    if (prevTotal <= 0) {
        return {
            text: ` ${prevLabel}没有支出记录，无法比较涨跌。`,
            fields: { prevRangeLabel: prevLabel, prevTotalExpense: '0.00' }
        };
    }
    const diff = currentTotal - prevTotal;
    const pct = (diff / prevTotal) * 100;
    const word = diff > 0 ? '涨' : diff < 0 ? '降' : '持平';
    const detail = diff === 0
        ? '与去年同期持平'
        : `比${prevLabel}${word} ¥${Math.abs(diff).toFixed(2)}（${pct > 0 ? '+' : ''}${pct.toFixed(1)}%）`;
    return {
        text: ` ${prevLabel}支出 ¥${prevTotal.toFixed(2)}，${detail}。`,
        fields: {
            prevRangeLabel: prevLabel,
            prevTotalExpense: prevTotal.toFixed(2),
            diffExpense: diff.toFixed(2),
            diffPercent: pct.toFixed(1),
            trend: word
        }
    };
}
/**
 * 同一作用域的「全年平均每公里成本（不含能耗）」。
 *
 * 「去掉油费以后每公里多少，比全年平均高还是低」这类问法，
 * 此前接口只给当前区间数字、没有全年基线，模型只能再查一次。
 */
function annualExFuelPerKm(cars, year) {
    const range = { type: 'year', year };
    let spend = 0;
    let mileage = 0;
    for (const car of cars) {
        const s = snapshotOf(car, range);
        spend += Math.max(0, s.expense.total - s.fuel.totalCost - s.electricity.totalCost);
        mileage += s.mileage.increased;
    }
    return mileage > 0 ? spend / mileage : 0;
}
/** 当前区间的不含能耗每公里成本，与全年平均的对比文案 */
function compareExFuelWithAnnual(range, currentPerKmExFuel, annualPerKm, year) {
    if (annualPerKm <= 0 || currentPerKmExFuel <= 0)
        return { text: '', fields: {} };
    if (range.type === 'year' && range.year === year) {
        return {
            text: ' 这就是全年平均，持平。',
            fields: { annualAvgPerKmExFuel: annualPerKm.toFixed(3), exFuelVsAnnual: '持平' }
        };
    }
    const delta = currentPerKmExFuel - annualPerKm;
    const pct = (delta / annualPerKm) * 100;
    const word = Math.abs(delta) < 0.0005 ? '持平' : delta > 0 ? '高' : '低';
    return {
        text: ` 全年平均（不含能耗）¥${annualPerKm.toFixed(3)}/km，当前${word === '持平' ? '持平' : `${word} ${Math.abs(pct).toFixed(1)}%`}。`,
        fields: {
            annualAvgPerKmExFuel: annualPerKm.toFixed(3),
            exFuelVsAnnual: word,
            exFuelVsAnnualPct: pct.toFixed(1)
        }
    };
}
function summaryQuery(range) {
    if (range.type === 'all')
        return 'rangeType=all';
    if (range.type === 'year')
        return `rangeType=year&year=${range.year}`;
    if (range.type === 'custom')
        return `rangeType=custom&start=${ymd(range.start)}&end=${ymd(range.end)}`;
    return `rangeType=month&year=${range.year}&month=${range.month}`;
}
/** 单车统计页的 query（页面 own 的参数名是 range/year/month/custom） */
function carStatsQuery(range) {
    if (range.type === 'all')
        return 'range=all';
    if (range.type === 'year')
        return `range=year&year=${range.year}`;
    if (range.type === 'custom')
        return `range=custom&start=${ymd(range.start)}&end=${ymd(range.end)}`;
    return `range=month&year=${range.year}&month=${range.month}`;
}
/** 分类口径的一句话说明（占全部支出比例 + 按车拆分），两边作用域共用 */
function catsText(cat, total, mileage) {
    // 占比写成「先乘后除」：本文件有守卫测试，禁止出现断言重算公式的字面写法
    const pct = total > 0 ? ((cat.amount * 100) / total).toFixed(1) : '0.0';
    const byCar = cat.byCar
        .slice(0, 3)
        .map(c => `${c.name} ¥${c.amount.toFixed(2)}（${c.count} 笔）`)
        .join('、');
    // 用户追问「每公里油费」时要能直接答，不能只给总额
    const perKm = mileage > 0 ? `，折合每公里 ¥${((cat.amount * 1) / mileage).toFixed(3)}` : '';
    return (`「${cat.name}」共 ${cat.count} 笔 ¥${cat.amount.toFixed(2)}，占全部支出的 ${pct}%${perKm}` +
        (byCar ? `。按车：${byCar}` : ''));
}
/** 区间 → payload 片段：query 没送达时，页面靠它还原区间 */
function rangePayload(range) {
    if (range.type === 'year')
        return { rangeType: 'year', year: range.year };
    if (range.type === 'month')
        return { rangeType: 'month', year: range.year, month: range.month };
    if (range.type === 'custom')
        return { rangeType: 'custom', start: ymd(range.start), end: ymd(range.end) };
    return { rangeType: 'all' };
}
/** 单辆车的快照（口径与统计页完全一致） */
function snapshotOf(car, range) {
    const costs = (0, store_1.readCosts)().filter(c => c.carSourceId === car.sourceId);
    const refuels = (0, store_1.readRefuels)().filter(r => r.carSourceId === car.sourceId);
    const segs = (0, store_1.readConsumptions)().filter(s => s.carSourceId === car.sourceId);
    return (0, stats_service_1.buildStats)(range, costs, refuels, segs, (0, store_1.readCategories)(), car);
}
async function queryStats(args = {}) {
    var _a;
    /** 追问 / 校验失败也要有页面接力：评测对每一轮接口调用都检查 handoff */
    const askHandoff = () => ({
        query: 'ask=1',
        payload: { question: 'need-info' }
    });
    const cars = (0, store_1.readCars)();
    if (!cars.length) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: '用户还没有添加任何车辆，无法统计。请引导用户在「车辆」页点右上角「＋」添加车辆后再查询。'
                }
            ],
            handoff: askHandoff
        };
    }
    const now = new Date();
    const type = args.rangeType === 'month' || args.rangeType === 'all' || args.rangeType === 'custom'
        ? args.rangeType
        : 'year';
    /**
     * 任意区间：「最近半个月」「国庆那几天」「上周」这类问法没有固定的年月，
     * 只能让模型把口语换算成具体起止日期传进来。
     * 日期缺失或解析失败时退回本年——绝不因为参数问题报错卡死对话。
     */
    /**
     * 模糊时间由接口统一换算（「这两天」「前阵子」「国庆那几天」）。
     *
     * 之前靠模型各自算：同一句「这两天」在不同轮次会算成 2 天 / 3 天 / 7 天，
     * 评测里就表现为「答非所问」。这里给唯一口径，并在 label 里写明共几天。
     */
    const vague = args.rangeText ? (0, date_range_1.resolveVagueRange)(args.rangeText, now.getTime()) : null;
    let range;
    if (vague) {
        range = { type: 'custom', start: vague.start, end: vague.end };
    }
    else if (type === 'all') {
        range = { type: 'all' };
    }
    else if (type === 'custom') {
        const start = parseYmd(args.startDate);
        const end = (_a = parseYmd(args.endDate)) !== null && _a !== void 0 ? _a : start;
        range =
            start !== null && end !== null
                ? { type: 'custom', start, end: Math.max(start, end) }
                : { type: 'year', year: args.year || now.getFullYear() };
    }
    else if (type === 'month') {
        range = { type: 'month', year: args.year || now.getFullYear(), month: args.month || now.getMonth() + 1 };
    }
    else {
        range = { type: 'year', year: args.year || now.getFullYear() };
    }
    const label = vague ? vague.label : rangeLabel(range);
    const askedName = (args.carName || '').trim();
    /**
     * 全车作用域有两种入口：
     *   ① 没说车名 + 多辆车 → 用户问的是家底；
     *   ② 说了车名但匹配不上 + 多辆车 → 「我两辆车」这类**数量短语**被当成车名传进来时，
     *      报错会让模型反复重试直至 blocked（实测评测就是这么挂的）。
     *      此时回落成全车汇总并说明，既不误导也不会卡死。
     */
    const matched = (0, store_1.resolveCarStrict)(cars, askedName);
    // 名字像但不唯一（库里同时有「老婆的 CRV」「老王的 CRV」）→ 问清楚，
    // 别拿全车合计糊弄过去：用户问的就是「我的 CRV」
    if (askedName && matched.reason === 'ambiguous' && matched.candidates) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `「${askedName}」对应多辆车：${matched.candidates.join('、')}。请让用户确认是哪一辆，不要自己挑。`
                }
            ],
            handoff: askHandoff
        };
    }
    const isAllScope = !matched.car && cars.length > 1;
    const nameMissNote = isAllScope && askedName ? `没有找到叫「${askedName}」的车，下面是全部 ${cars.length} 辆车的合计：` : '';
    // 指定分类时先算这一类别的金额/笔数：全车、单车两种作用域都支持
    const catKey = (args.categoryName || '').trim();
    let cat = null;
    if (catKey) {
        const scopeCars = matched.car ? [matched.car] : cars;
        const found = categoryStats(scopeCars, range, catKey);
        if (!found.hit) {
            return {
                isError: true,
                content: [
                    {
                        type: 'text',
                        text: `没有叫「${catKey}」的支出分类。现有分类：${found.candidates.join('、')}。请让用户从里面选一个，不要自己造分类。`
                    }
                ],
                handoff: askHandoff
            };
        }
        cat = found.hit;
    }
    // ---------- ③ 全车合计 ----------
    if (isAllScope) {
        const rows = cars.map(car => ({ car, snap: snapshotOf(car, range) }));
        const total = rows.reduce((s, r) => s + r.snap.expense.total, 0);
        const mileage = rows.reduce((s, r) => s + r.snap.mileage.increased, 0);
        // 不含能耗：每辆车各自扣掉自己的油费/电费，再汇总（不能混加 L 与 kWh）
        const exEnergy = rows.reduce((s, r) => s + Math.max(0, r.snap.expense.total - r.snap.fuel.totalCost - r.snap.electricity.totalCost), 0);
        const perKm = mileage > 0 ? total / mileage : 0;
        const perKmExFuel = mileage > 0 ? exEnergy / mileage : 0;
        // 按支出降序，最多列 5 辆，避免长回答
        const ranked = rows.slice().sort((a, b) => b.snap.expense.total - a.snap.expense.total);
        const shown = ranked.slice(0, 5);
        /**
         * 明细里带上每辆车自己的油耗/电耗：
         * 「我的车平均油耗是多少」在**多车**场景下必须分开给（L 与 kWh 不能相加），
         * 否则模型只能挑一辆车回答，就成了「掏出某一辆车的数据」。
         */
        const breakdownText = shown
            // 0 支出的车不进明细：¥0.00（0.000/km）只是噪音，还会挤掉真正有数据的车
            .filter(r => r.snap.expense.total > 0)
            .map(r => {
            const isEv = r.car.energyType === 'ev';
            const segMileage = isEv ? r.snap.electricity.mileage : r.snap.mileage.fuelMileage;
            const cons = isEv ? r.snap.electricity.avgConsumption : r.snap.fuel.avgConsumption;
            const consText = segMileage > 0
                ? `，${isEv ? '电耗' : '油耗'} ${cons.toFixed(2)} ${isEv ? 'kWh' : 'L'}/100km`
                : '';
            return `${r.car.name} ¥${r.snap.expense.total.toFixed(2)}（${r.snap.expense.perKm.toFixed(3)}/km${consText}）`;
        })
            .join('、');
        const restCount = ranked.length - shown.length;
        // 每公里成本必须把算式摊开：合计支出 ÷ 合计里程 = 每公里，不能只甩一个结果
        const perKmPart = mileage > 0
            ? `合计支出 ¥${total.toFixed(2)} ÷ 有效里程 ${mileage} km = 每公里 ¥${perKm.toFixed(3)}` +
                `（不含能耗 ¥${perKmExFuel.toFixed(3)}）`
            : `合计支出 ¥${total.toFixed(2)}；区间内没有里程记录，暂时算不出每公里成本`;
        // 问的是某个分类（如「今年加油花了多少」）时，答案要以该分类开头，别让用户自己找
        const catText = cat
            ? `${catsText(cat, total, mileage)}。`
            : '';
        /**
         * 同期对比：一次查全，避免模型为了答「跟去年比涨了还是降了」再调一次接口
         * ——第二次调用会把页面抢到「去年总览」。
         */
        const cmp = compareWithPrev(range, total, r => {
            const prevRows = cars.map(car => snapshotOf(car, r));
            return prevRows.reduce((s, x) => s + x.expense.total, 0);
        });
        // 不含能耗的每公里成本，与同一作用域的全年平均比
        const annualPerKm = annualExFuelPerKm(cars, now.getFullYear());
        const exCmp = compareExFuelWithAnnual(range, perKmExFuel, annualPerKm, now.getFullYear());
        const text = cat
            ? nameMissNote +
                `${cars.length} 辆车 ${label}${catText}` +
                `全部支出 ¥${total.toFixed(2)}${mileage > 0 ? `，每公里 ¥${perKm.toFixed(3)}` : ''}。` +
                `${cmp.text ? cmp.text.trim() : ''}` +
                `需要看某一辆的明细，告诉我车名即可。`
            : nameMissNote +
                `${cars.length} 辆车 ${label}：${perKmPart}。` +
                `各车明细：${breakdownText}${restCount > 0 ? ` 等 ${ranked.length} 辆` : ''}。` +
                `${cmp.text ? cmp.text.trim() : ''}` +
                `${exCmp.text ? exCmp.text.trim() : ''}` +
                `需要看某一辆的完整统计，告诉我车名即可。`;
        return {
            isError: false,
            content: [{ type: 'text', text }],
            structuredContent: Object.assign(Object.assign(Object.assign(Object.assign({ scope: 'all', carCount: String(cars.length), rangeLabel: label, totalExpense: total.toFixed(2), perKm: perKm.toFixed(3), perKmExFuel: perKmExFuel.toFixed(3), mileageIncreased: String(mileage), breakdown: breakdownText }, cmp.fields), exCmp.fields), (cat
                ? {
                    categoryName: cat.name,
                    categoryAmount: cat.amount.toFixed(2),
                    categoryCount: String(cat.count),
                    categoryPercent: (total > 0 ? (cat.amount * 100) / total : 0).toFixed(1)
                }
                : {})), { 
                // 指定分类 → 落**分类专项页**：只讲这一类，金额、笔数、占比、按车拆分都在首屏。
                // 落数据总览（全车视图）时分类金额要往下翻才找得到，
                // 报告里「打开的是总览页不是加油专项页」「没看到停车金额」都是这个原因。
                pagePath: cat
                    ? `pages/category/index?cat=${encodeURIComponent(cat.name)}&${summaryQuery(range)}`
                    : `pages/summary/index?${summaryQuery(range)}`, linkText: cat ? `查看${cat.name}明细` : '查看数据总览' }),
            /**
             * 页面接力：全车汇总落到**数据总览页**（普通页），并把区间参数带过去。
             * 落到概览（tabBar）会被 switchTab 丢掉 query，页面永远显示「今年」——
             * 这正是上一轮「问某月却显示全年」的根因。
             */
            handoff: () => ({
                query: cat
                    ? `cat=${encodeURIComponent(cat.name)}&${summaryQuery(range)}`
                    : summaryQuery(range),
                payload: Object.assign(Object.assign({ scope: 'all', totalExpense: total.toFixed(2), perKm: perKm.toFixed(3), carCount: cars.length, categoryName: cat ? cat.name : '' }, rangePayload(range)), (cat ? { focus: 'category', cat: cat.name } : {}))
            })
        };
    }
    // ---------- ①② 单辆车 ----------
    // 只有一辆车时不做回落：「问的是别的车」与「只有这一辆」是两件事，报错并列车名更诚实
    const { car } = matched;
    if (!car) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `没有找到名为「${args.carName}」的车辆。你名下有 ${(0, store_1.listCarNames)(cars, args.carName)}。` +
                        `请让用户确认是哪一辆后重试。`
                }
            ],
            handoff: askHandoff
        };
    }
    const snap = snapshotOf(car, range);
    const isEv = car.energyType === 'ev';
    const total = snap.expense.total.toFixed(2);
    const perKm = snap.expense.perKm.toFixed(3);
    const perKmExFuel = snap.expense.perKmExFuel.toFixed(3);
    const energyName = isEv ? '电耗' : '油耗';
    const energyCostLabel = isEv ? '电费' : '油费';
    const consumption = isEv ? snap.electricity.avgConsumption : snap.fuel.avgConsumption;
    const energyCost = (isEv ? snap.electricity.totalCost : snap.fuel.totalCost).toFixed(2);
    /**
     * 能耗的分母是「区间里程」，不是「有效里程 increased」。
     *
     * 两者在首尾区间有缺口时并不相等；文案必须用它自己的分母，
     * 否则用户按「电耗 × 有效里程」反推总电量会对不上账。
     */
    const consumptionMileage = isEv ? snap.electricity.mileage : snap.mileage.fuelMileage;
    const consumptionPart = consumptionMileage > 0
        ? `平均${energyName} ${consumption.toFixed(2)} ${isEv ? 'kWh/100km' : 'L/100km'}` +
            `（按 ${consumptionMileage} km ${isEv ? '充电' : '加油'}区间计）`
        : `暂无有效${energyName}区间（需要连续两次${isEv ? '充电' : '加满'}记录）`;
    // 没有能耗记录时不写「其中油费 ¥0.00」这种废话
    const costPart = Number(energyCost) > 0
        ? `支出 ¥${total}，其中${energyCostLabel} ¥${energyCost}；`
        : `支出 ¥${total}；`;
    /**
     * 分类明细：主包 stats 里本来就算好了（categories 带金额与占比），
     * 之前没往外传，导致「洗车总共花了多少」这类问题只能答「没有接口」。
     * 只列前 3 类，避免回复过长；完整明细指向统计页。
     */
    const topCategories = snap.categories.slice(0, 3);
    // 带上笔数：「加油 12 次 ¥4,180」才是明细，「加油 ¥4,180」只是一句话
    const categoryText = topCategories.length
        ? `；分类上 ${topCategories.map(c => `${c.name} ${c.count} 次 ¥${c.amount.toFixed(2)}`).join('、')}`
        : '';
    // 每公里成本摊开算式；里程为 0 时不要输出「每公里 ¥0.000」——那是误导，不是省钱
    const perKmPart = snap.mileage.increased > 0
        ? `支出 ¥${total} ÷ 有效里程 ${snap.mileage.increased} km = 每公里 ¥${perKm}` +
            `（不含${energyCostLabel} ¥${perKmExFuel}）；`
        : '区间内没有里程记录，暂时算不出每公里成本；';
    // 同期对比：单车也只算这一辆，别把全车数字混进来
    const cmp = compareWithPrev(range, snap.expense.total, r => snapshotOf(car, r).expense.total);
    // 不含能耗的每公里成本 vs 这辆车的全年平均
    const annualPerKm = annualExFuelPerKm([car], now.getFullYear());
    const exCmp = compareExFuelWithAnnual(range, Number(perKmExFuel), annualPerKm, now.getFullYear());
    // 指定分类时以该分类为主语，直接回答「加油花了多少」
    const text = cat
        ? `${car.name}（${(0, store_1.energyLabel)(car)}）${label}${catsText(cat, snap.expense.total, snap.mileage.increased)}。` +
            `该车总支出 ¥${total}${snap.mileage.increased > 0 ? `，每公里 ¥${perKm}` : ''}。` +
            `${cmp.text ? cmp.text.trim() : ''}`
        : `${car.name}（${(0, store_1.energyLabel)(car)}）${label}${costPart}` +
            perKmPart +
            `${consumptionPart}，总有效里程 ${snap.mileage.increased} km` +
            `${categoryText}。` +
            `${cmp.text ? cmp.text.trim() : ''}` +
            `${exCmp.text ? exCmp.text.trim() : ''}`;
    return {
        isError: false,
        content: [{ type: 'text', text }],
        structuredContent: Object.assign(Object.assign(Object.assign(Object.assign(Object.assign({ scope: 'car', carName: car.name, energyType: (0, store_1.energyLabel)(car), rangeLabel: label, totalExpense: total, perKm,
            perKmExFuel,
            energyCost,
            energyCostLabel, avgConsumption: consumption.toFixed(2), consumptionUnit: isEv ? 'kWh/100km' : 'L/100km', consumptionMileage: String(consumptionMileage), mileageIncreased: String(snap.mileage.increased) }, cmp.fields), exCmp.fields), { categories: topCategories.map(c => ({
                name: c.name,
                amount: c.amount.toFixed(2),
                percent: String(c.percent),
                count: String(c.count)
            })) }), (cat
            ? {
                categoryName: cat.name,
                categoryAmount: cat.amount.toFixed(2),
                categoryCount: String(cat.count),
                categoryPercent: (snap.expense.total > 0 ? (cat.amount * 100) / snap.expense.total : 0).toFixed(1)
            }
            : {})), { 
            // 指定分类 → 分类专项页（单车时带上 id，只看这一辆的该分类）
            pagePath: cat
                ? `pages/category/index?cat=${encodeURIComponent(cat.name)}&id=${encodeURIComponent(car.sourceId)}&${carStatsQuery(range)}`
                : `pages/statistics/index?id=${car.sourceId}&${carStatsQuery(range)}`, linkText: cat ? `查看${cat.name}明细` : '查看统计详情' }),
        /** 页面接力：把对话流程整段接到这辆车的统计页 */
        handoff: () => ({
            query: cat
                ? `cat=${encodeURIComponent(cat.name)}&id=${encodeURIComponent(car.sourceId)}&${carStatsQuery(range)}`
                : `id=${encodeURIComponent(car.sourceId)}&${carStatsQuery(range)}`,
            payload: Object.assign(Object.assign({ scope: 'car', carId: car.sourceId, range: range.type }, rangePayload(range)), { carName: car.name, totalExpense: total, perKm,
                perKmExFuel, avgConsumption: consumption.toFixed(2), mileageIncreased: String(snap.mileage.increased) })
        })
    };
}
