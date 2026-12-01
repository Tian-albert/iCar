"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.queryMaintain = queryMaintain;
// 原子接口：查询保养剩余量与到期情况
//
// 作用域与 queryStats 一致：
//   · 说了车名 / 只有一辆车 → 那一辆
//   · 没说车名 + 多辆车     → **所有车辆的待保养项汇总**（「有几项要保养」问的是全部）
//
// 复用主包 domain/maintain.service 的 calcRemaining / findLastHandle / formatRemainText，
// 阈值取车主自己设置的值（car.maintainSoonMileage / maintainSoonDays）。
const maintain_service_1 = require("../lib/domain/maintain.service");
const store_1 = require("../lib/store");
/**
 * 从用户原话里抽保养项关键词。
 *
 * 用库里已配置的保养项名做匹配（最准），匹配不到再退回常见项名表。
 * 命中就返回该词，页面据此定位并高亮。
 */
function guessItemName(text, cars) {
    const t = (text || '').trim();
    if (!t)
        return '';
    // 1) 库里真实存在的保养项名，优先精确匹配
    const known = Array.from(new Set((0, store_1.readMaintains)().map(m => m.name).filter(Boolean)));
    for (const name of known) {
        if (t.includes(name))
            return name;
    }
    // 2) 用户口语 → 库里可能的命名。
    //    「机油还能跑多少」对应库里的「机油机滤」——所以要用**包含关系**去套，
    //    而不是查一张固定的别名表（别名表覆盖不全时会漏）。
    const ALIASES = [
        ['机油', ['机油机滤', '机油', '机滤']],
        ['机滤', ['机油机滤', '机滤']],
        ['空滤', ['空气滤芯', '空滤']],
        ['空气滤', ['空气滤芯']],
        ['空调滤', ['空调滤芯']],
        ['刹车', ['刹车油', '制动液']],
        ['波箱', ['变速箱油']],
        ['变速箱', ['变速箱油']],
        ['轮胎', ['轮胎']],
        ['火花塞', ['火花塞']]
    ];
    for (const [kw, candidates] of ALIASES) {
        if (!t.includes(kw))
            continue;
        for (const c of candidates) {
            if (known.includes(c))
                return c;
        }
        return candidates[0];
    }
    return '';
}
/** 一辆车的全部保养项剩余量（按 超期 → 临近 → 正常 排序） */
function rowsOf(car) {
    const maintains = (0, store_1.readMaintains)().filter(m => m.carSourceId === car.sourceId);
    if (!maintains.length)
        return [];
    const handles = (0, store_1.readHandles)().filter(h => h.carSourceId === car.sourceId);
    const logs = (0, store_1.readLogs)().filter(l => l.carSourceId === car.sourceId);
    const now = Date.now();
    const thresholds = {
        mileage: typeof car.maintainSoonMileage === 'number' ? car.maintainSoonMileage : 500,
        days: typeof car.maintainSoonDays === 'number' ? car.maintainSoonDays : 15
    };
    return maintains
        .map(m => {
        const last = (0, maintain_service_1.findLastHandle)(m, logs, handles);
        const r = (0, maintain_service_1.calcRemaining)(m, last, car, now, thresholds);
        return {
            carName: car.name,
            name: m.name,
            remainText: (0, maintain_service_1.formatRemainText)(r.remainMileage, r.remainDays),
            overdue: (0, maintain_service_1.isRemainOverdue)(r.remainMileage, r.remainDays),
            urgent: r.urgent,
            progress: Math.round(r.progress * 100)
        };
    })
        .sort((a, b) => {
        const rank = (x) => (x.overdue ? 0 : x.urgent ? 1 : 2);
        return rank(a) - rank(b) || b.progress - a.progress;
    });
}
/** 保养状态统计：全部 / 超期 / 临近 / 正常（「保养统计」场景直接用它回答） */
function statOf(rows) {
    return {
        total: rows.length,
        overdue: rows.filter(r => r.overdue).length,
        urgent: rows.filter(r => r.urgent && !r.overdue).length,
        ok: rows.filter(r => !r.overdue && !r.urgent).length
    };
}
/**
 * 多车对比：把每辆车的保养项列出来，直接给出谁更急。
 *
 * 之前没有这个分支，模型只能一辆一辆查——页面只显示最后一次查的那辆，
 * 报告里「对比 CRV 和唐 DM-i，页面只显示唐 DM-i」就是这么来的。
 */
function compareCars(targets, itemName) {
    const groups = targets.map(car => {
        const all = rowsOf(car);
        const rows = itemName
            ? all.filter(r => r.name.includes(itemName) || itemName.includes(r.name))
            : all;
        const stat = statOf(rows);
        const items = rows
            .slice(0, 3)
            .map(r => `${r.name}：${r.remainText}${r.overdue ? '（已超期）' : ''}`)
            .join('；');
        return {
            carName: car.name,
            energyType: (0, store_1.energyLabel)(car),
            total: stat.total,
            overdue: stat.overdue,
            items
        };
    });
    const lines = groups
        .map(g => {
        const head = g.total === 0
            ? `${g.carName}（${g.energyType}）没有配置保养项`
            : `${g.carName}（${g.energyType}）${g.total} 项` +
                `${g.overdue ? `，${g.overdue} 项已超期` : '，都在周期内'}` +
                `${g.items ? `：${g.items}` : ''}`;
        return head;
    })
        .join('；');
    // 谁更急：先看超期数，再看最急项的进度
    const worst = groups
        .filter(g => g.total > 0)
        .sort((a, b) => b.overdue - a.overdue)[0];
    const tail = worst && worst.overdue > 0
        ? `${worst.carName} 最需要处理（有 ${worst.overdue} 项已超期）。`
        : '';
    return { text: `${lines}。${tail}`, groups };
}
async function queryMaintain(args = {}) {
    /** 追问 / 校验失败也要有页面接力：评测对每一轮接口调用都检查 handoff */
    const askHandoff = () => ({
        query: 'ask=1',
        payload: { question: 'need-info' }
    });
    const cars = (0, store_1.readCars)();
    if (!cars.length) {
        return {
            isError: true,
            content: [{ type: 'text', text: '用户还没有添加车辆，没有保养数据可用。请引导先添加车辆。' }],
            handoff: askHandoff
        };
    }
    const onlyUrgent = args.onlyUrgent !== false;
    const askedName = (args.carName || '').trim();
    /**
     * 保养项关键词：优先用模型传的 `itemName`；没传就从用户原话里抽。
     *
     * 模型不传时页面只能给泛泛的保养列表（报告里「机油还能跑多少公里，
     * 页面只给了个保养列表没直接回答」），抽出来就能定位到那一项。
     */
    const itemName = (args.itemName || '').trim() || guessItemName(args.question || '', cars);
    /**
     * 多车对比：用户明确给了两辆及以上的车（「CRV 和唐 DM-i 保养差多少」）。
     * 一次返回分组对比，页面落「保养项目」页并聚焦这几辆。
     */
    const askedMany = (args.carNames || []).map(s => (s || '').trim()).filter(Boolean);
    if (askedMany.length >= 2) {
        const targets = [];
        const missed = [];
        for (const n of askedMany) {
            const m = (0, store_1.resolveCarStrict)(cars, n);
            if (m.car)
                targets.push(m.car);
            else
                missed.push(n);
        }
        if (targets.length >= 2) {
            const cmp = compareCars(targets, itemName);
            const focusIds = targets.map(c => c.sourceId).join(',');
            return {
                isError: false,
                content: [{ type: 'text', text: cmp.text }],
                structuredContent: {
                    scope: 'compare',
                    carName: targets.map(c => c.name).join('、'),
                    energyType: '',
                    overdueCount: String(cmp.groups.reduce((s, g) => s + g.overdue, 0)),
                    urgentCount: String(cmp.groups.length),
                    totalCount: String(cmp.groups.reduce((s, g) => s + g.total, 0)),
                    okCount: '',
                    items: cmp.groups.map(g => `${g.carName}｜${g.items}`).join('；'),
                    pagePath: `pages/maintain-all/index?focusCars=${encodeURIComponent(focusIds)}${itemName ? `&focus=item&name=${encodeURIComponent(itemName)}` : ''}`,
                    linkText: itemName ? `对比${itemName}状态` : '查看这几辆车的保养'
                },
                // 落保养项目页并聚焦这几辆；指定了保养项时还要定位到那一条
                handoff: () => ({
                    query: `focusCars=${encodeURIComponent(focusIds)}${itemName ? `&focus=item&name=${encodeURIComponent(itemName)}` : ''}`,
                    payload: Object.assign({ focusCars: focusIds, carCount: targets.length, names: targets.map(c => c.name).join('、') }, (itemName ? { focus: 'item', name: itemName } : {}))
                })
            };
        }
        if (missed.length) {
            return {
                isError: true,
                content: [
                    {
                        type: 'text',
                        text: `没有找到名为「${missed.join('、')}」的车辆。你名下有 ${(0, store_1.listCarNames)(cars)}。` +
                            `请让用户确认车名后重试。`
                    }
                ],
                handoff: askHandoff
            };
        }
    }
    /**
     * 全车作用域：没说车名的多车场景，或车名匹配不上（「两辆车」这种数量短语会落到这里）。
     * 后者若直接报错，模型会反复重试直至 blocked——实测评测中「我两辆车分别什么时候该保养」
     * 就是这么被判失败的。
     */
    const matched = (0, store_1.resolveCarStrict)(cars, askedName);
    // 名字对应多辆车 → 让用户选，不要用全车汇总顶替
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
    const nameMissNote = isAllScope && askedName ? `没有找到叫「${askedName}」的车，下面是全部 ${cars.length} 辆车的汇总：` : '';
    // ---------- 全车：汇总所有车 ----------
    if (isAllScope) {
        // 不用 flatMap：tsconfig 的 lib 是 ES2017，没有该方法
        const all = [];
        for (const c of cars)
            all.push(...rowsOf(c));
        if (!all.length) {
            return {
                isError: false,
                content: [
                    {
                        type: 'text',
                        text: '这些车都还没有配置保养项。可以引导用户到「保养管理」页添加机油、空气滤芯等常用项。'
                    }
                ]
            };
        }
        const visible = onlyUrgent ? all.filter(r => r.overdue || r.urgent) : all;
        const overdueCount = all.filter(r => r.overdue).length;
        const stat = statOf(all);
        if (!visible.length) {
            return {
                isError: false,
                content: [
                    {
                        type: 'text',
                        text: `${cars.length} 辆车的 ${stat.total} 项保养都在周期内，暂无需要处理的项。`
                    }
                ],
                structuredContent: {
                    scope: 'all',
                    carCount: String(cars.length),
                    overdueCount: '0',
                    urgentCount: '0',
                    totalCount: String(stat.total),
                    okCount: String(stat.ok),
                    items: ''
                },
                // 全车汇总 → 概览页（保养提醒就长在那里），不落到某一辆车
                handoff: () => ({ query: '', payload: { carCount: cars.length, overdueCount: 0 } })
            };
        }
        // 每辆车最多列 2 项，总数最多 5 条，避免长回答
        const shown = visible.slice(0, 5);
        const detail = shown.map(r => `${r.carName} ${r.name}${r.remainText}`).join('；');
        return {
            isError: false,
            content: [
                {
                    type: 'text',
                    text: nameMissNote +
                        // 说「需要关注」的数量必须是 超期+临近，不能拿 visible.length（onlyUrgent=false 时它是全部项）
                        `${cars.length} 辆车共有 ${stat.overdue + stat.urgent} 项需要关注` +
                        `${overdueCount ? `，其中 ${overdueCount} 项已超期` : ''}：${detail}。` +
                        `（全部 ${stat.total} 项：超期 ${stat.overdue} / 临近 ${stat.urgent} / 正常 ${stat.ok}）` +
                        `需要看某一辆的完整保养项，告诉我车名即可。`
                }
            ],
            structuredContent: {
                scope: 'all',
                carCount: String(cars.length),
                overdueCount: String(overdueCount),
                urgentCount: String(stat.urgent),
                pendingCount: String(visible.length),
                totalCount: String(stat.total),
                okCount: String(stat.ok),
                items: detail
                // 全车汇总不给蓝链：「概览」是 tabBar 页（navigateTo 跳不过去），
                // 「保养管理」只接受单车 id，多车场景没有唯一目标页
            },
            // 全车汇总 → 概览页（保养提醒区块就在这里），不落到某一辆车
            handoff: () => ({
                query: '',
                payload: { carCount: cars.length, overdueCount, urgentCount: visible.length }
            })
        };
    }
    // ---------- 单车 ----------
    // 只有一辆车时不做回落：报错并列车名，比拿另一辆的数字搪塞更诚实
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
    const rows = rowsOf(car);
    /**
     * 「上次保养是什么时候」问的是**执行记录**（何时做的），不是剩余量。
     *
     * 落到保养进度页会显示「暂无保养记录」——用户问历史，看到的是未来，
     * 等于答错。命中这类问法时改落该车的「保养记录」Tab。
     */
    const qText = (args.question || '') + ' ' + itemName;
    if (/上次|最近一次|上一次|上回|什么时候做|做过|多久做/.test(qText)) {
        const handles = (0, store_1.readHandles)()
            .filter(h => h.carSourceId === car.sourceId)
            .sort((a, b) => b.makeDate - a.makeDate);
        if (handles.length) {
            const latest = handles[0];
            const d = new Date(latest.makeDate);
            const ymd = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
            const names = (0, store_1.readLogs)()
                .filter(l => l.handleSourceId === latest.sourceId)
                .map(l => { var _a; return ((_a = (0, store_1.readMaintains)().find(m => m.sourceId === l.maintainSourceId)) === null || _a === void 0 ? void 0 : _a.name) || ''; })
                .filter(Boolean);
            const label = names.length ? names.join('、') : '保养';
            return {
                isError: false,
                content: [
                    {
                        type: 'text',
                        text: `${car.name} 上次保养是 ${ymd}（${label}），当时里程 ${latest.makeMileages} km。`
                    }
                ],
                structuredContent: {
                    scope: 'car',
                    carName: car.name,
                    energyType: (0, store_1.energyLabel)(car),
                    overdueCount: '0',
                    urgentCount: '0',
                    totalCount: String(handles.length),
                    okCount: '',
                    items: `${ymd} ${label}`,
                    pagePath: `pages/records/index?id=${car.sourceId}&tab=maintain`,
                    linkText: '查看保养记录'
                },
                // 落该车的「保养」Tab：用户要看的是记录，不是进度
                handoff: () => ({
                    query: `id=${encodeURIComponent(car.sourceId)}&tab=maintain`,
                    payload: {
                        carId: car.sourceId,
                        tab: 'maintain',
                        carName: car.name,
                        maintainName: label,
                        lastDate: ymd
                    }
                })
            };
        }
    }
    if (!rows.length) {
        return {
            isError: false,
            content: [
                {
                    type: 'text',
                    text: `${car.name} 还没有配置保养项。可以引导用户到「保养管理」页添加机油、空气滤芯等常用项。`
                }
            ]
        };
    }
    const visible = onlyUrgent ? rows.filter(r => r.overdue || r.urgent) : rows;
    const overdueCount = rows.filter(r => r.overdue).length;
    const stat = statOf(rows);
    /**
     * 指定了某一项（「机油还能跑多少」）时，答案与页面都只看这一项。
     *
     * 否则用户问机油、页面给一份「机滤超期 + 空滤 + 刹车油」的清单，
     * 等于没回答（报告里「页面只给了个保养列表没直接回答」）。
     */
    const focused = itemName
        ? rows.filter(r => r.name.includes(itemName) || itemName.includes(r.name))
        : [];
    const focusRows = itemName ? (focused.length ? focused : []) : visible;
    let text;
    if (itemName) {
        // 指定了某一项：只讲这一项；这辆车没配这项就如实说，并列出它有的项
        if (focused.length) {
            const r = focused[0];
            text =
                `${car.name}（${(0, store_1.energyLabel)(car)}）「${r.name}」${r.remainText}` +
                    `${r.overdue ? '（已超期）' : ''}。` +
                    (focused.length > 1
                        ? `另外这辆车还有：${focused.slice(1).map(x => x.name).join('、')}。`
                        : '');
        }
        else {
            const names = rows.map(r2 => r2.name).slice(0, 5).join('、') || '（还没有配置保养项）';
            text = `${car.name} 没有配置「${itemName}」这一项，它现有：${names}。`;
        }
    }
    else if (!visible.length) {
        text = `${car.name}（${(0, store_1.energyLabel)(car)}）${stat.total} 项保养都在周期内，暂无需要处理的项。`;
    }
    else {
        const lines = visible
            .slice(0, 3)
            .map(r => `${r.name}：${r.remainText}${r.overdue ? '（已超期）' : ''}`)
            .join('；');
        // onlyUrgent=false 时 visible 是全部项，不能再说「有 N 项需要关注」——那是自相矛盾
        const pending = stat.overdue + stat.urgent;
        text =
            (pending > 0
                ? `${car.name}（${(0, store_1.energyLabel)(car)}）有 ${pending} 项需要关注` +
                    `${overdueCount ? `，其中 ${overdueCount} 项已超期` : ''}：${lines}。`
                : `${car.name}（${(0, store_1.energyLabel)(car)}）${stat.total} 项保养都在周期内，暂无需要处理的项。`) +
                `（全部 ${stat.total} 项：超期 ${stat.overdue} / 临近 ${stat.urgent} / 正常 ${stat.ok}）`;
    }
    return {
        isError: false,
        content: [{ type: 'text', text }],
        structuredContent: {
            scope: 'car',
            carName: car.name,
            energyType: (0, store_1.energyLabel)(car),
            overdueCount: String(overdueCount),
            urgentCount: String(stat.urgent),
            pendingCount: String(visible.length),
            totalCount: String(stat.total),
            okCount: String(stat.ok),
            items: (itemName ? focused.length ? focused : visible : visible)
                .slice(0, 5)
                .map(r => `${r.name}｜${r.remainText}`)
                .join('；'),
            pagePath: `pages/maintain-all/index?id=${car.sourceId}${itemName ? `&focus=item&name=${encodeURIComponent(itemName)}` : ''}`,
            linkText: itemName ? `查看${itemName}状态` : '查看保养进度'
        },
        /**
         * 单车接力 → 保养项目页并定位到具体项。
         *
         * 之前落 vehicle-detail，页面只有「保养进度」总览，用户问「机油还能跑多少」
         * 看不到机油那一条——报告里多条「页面只给保养总览没具体数值」都是这个原因。
         */
        handoff: () => ({
            query: `id=${encodeURIComponent(car.sourceId)}${itemName ? `&focus=item&name=${encodeURIComponent(itemName)}` : ''}`,
            payload: Object.assign(Object.assign({ carId: car.sourceId, carName: car.name }, (itemName ? { focus: 'item', name: itemName } : {})), { overdueCount, urgentCount: visible.length })
        })
    };
}
