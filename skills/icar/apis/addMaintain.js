"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.addMaintain = addMaintain;
// 记一次保养（保养项 + 里程 + 费用联动）
//
// 与主包 saveMaintainHandle 同语义，少一步就会长期错账：
//   MaintainHandle（本次保养） → MaintainLog（按保养项各一条关联流水）
//   → Cost（选填金额，挂 maintainHandleSourceId）→ 回写车辆里程
//
// 保养项必须已存在：AI 不能凭空造一个新的保养项，否则周期是编的，
// 以后的剩余量全错。找不到就报错并列出该车已有的项。
const maintain_service_1 = require("../lib/domain/maintain.service");
const id_1 = require("../lib/utils/id");
const store_1 = require("../lib/store");
function parseDate(text, now) {
    if (!text)
        return now;
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim());
    if (!m)
        return now;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
}
async function addMaintain(args = {}) {
    const now = Date.now();
    const cars = (0, store_1.readCars)();
    if (!cars.length) {
        return {
            isError: true,
            content: [{ type: 'text', text: '用户还没有添加车辆，无法记录保养。请引导先在「车辆」页添加车辆。' }],
            handoff: () => ({ query: 'ask=1', payload: { carCount: 0, question: 'no-car' } })
        };
    }
    // 写操作不允许静默挑车：保养记错车会把周期与里程全打乱
    const { car, reason } = (0, store_1.resolveCarStrict)(cars, args.carName || '');
    if (!car) {
        // 最多列 3 辆：车多时全列出来模型会放弃不调接口
        const names = (0, store_1.listCarNames)(cars, args.carName);
        const askHandoff = () => ({
            query: 'ask=1',
            payload: {
                carCount: cars.length,
                question: 'which-car',
                names,
                carName: (args.carName || '').trim(),
                tab: 'maintain'
            }
        });
        if (reason === 'ambiguous') {
            return {
                isError: true,
                content: [
                    {
                        type: 'text',
                        text: `你名下有 ${cars.length} 辆车（${names}），还没说给哪一辆记保养。` +
                            `请先问「哪辆车」——让用户报名字或描述，拿到车名后再调用本接口，不要替他选。`
                    }
                ],
                handoff: askHandoff
            };
        }
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `没有找到名为「${args.carName}」的车辆。现有车辆：${names}。请让用户确认是哪一辆后重试。`
                }
            ],
            handoff: askHandoff
        };
    }
    const items = (0, store_1.readMaintains)().filter(m => m.carSourceId === car.sourceId);
    const names = items.map(m => m.name);
    const asked = (args.maintainName || '').trim();
    if (!asked) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `${car.name} 现有保养项：${names.join('、') || '（还没有配置保养项）'}。` +
                        `保养要记到具体某一项上，请先问用户「做的是哪一项」，拿到名称后再调用。`
                }
            ],
            handoff: () => ({ query: `go=maintain-manage&id=${encodeURIComponent(car.sourceId)}`, payload: { carName: car.name } })
        };
    }
    const exact = items.find(m => m.name === asked);
    const target = exact || items.find(m => m.name.includes(asked) || asked.includes(m.name));
    if (!target) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `${car.name} 没有叫「${asked}」的保养项。现有保养项：${names.join('、') || '（空）'}。` +
                        `请让用户确认是哪一项，或引导到「保养项管理」页先添加这一项——不要自己造一个新项。`
                }
            ],
            handoff: () => ({ query: `go=maintain-manage&id=${encodeURIComponent(car.sourceId)}`, payload: { carName: car.name } })
        };
    }
    const makeDate = parseDate(args.dateText, now);
    const hasMileage = Number(args.mileage) > 0;
    /**
     * 补录历史保养（明确日期早于今天）却没说里程时，**不能用当前里程顶替**。
     *
     * 否则上个月做的保养会被记成今天 16,000 km，剩余量直接错几千公里。
     * 当前保养没给里程可以沿用车辆当前里程；历史补录必须追问。
     */
    const todayStart = new Date(now).setHours(0, 0, 0, 0);
    if (args.dateText && makeDate < todayStart && !hasMileage) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `这是补录 ${new Date(makeDate).toLocaleDateString('zh-CN')} 的保养，请先问用户「当时仪表盘多少公里」。没有当时里程就不能准确重置保养周期，不能用当前里程代替。`
                }
            ],
            handoff: () => ({
                query: 'ask=1',
                payload: {
                    carId: car.sourceId,
                    carName: car.name,
                    tab: 'maintain',
                    question: 'need-historical-mileage',
                    dateText: args.dateText
                }
            })
        };
    }
    const makeMileages = hasMileage ? Number(args.mileage) : car.mileages;
    const handle = {
        sourceId: (0, id_1.genId)('maintain-handle'),
        sourcePlatform: 'mp',
        carSourceId: car.sourceId,
        makeDate,
        makeMileages,
        makeEVMileages: 0,
        makeHEVMileages: 0,
        remark: args.remark || '',
        costSourceId: '',
        createdAt: now,
        updatedAt: now,
        deleted: false
    };
    (0, store_1.insert)('maintainHandles', handle);
    // 每个保养项一条关联流水：findLastHandle 靠它找「上次保养」
    const log = {
        sourceId: (0, id_1.genId)('maintain-log'),
        sourcePlatform: 'mp',
        carSourceId: car.sourceId,
        maintainSourceId: target.sourceId,
        handleSourceId: handle.sourceId,
        makeDate,
        makeMileages,
        totalMileages: makeMileages,
        makeEVMileages: 0,
        makeHEVMileages: 0,
        mileageSource: 'total',
        remark: args.remark || '',
        createdAt: now,
        updatedAt: now,
        deleted: false
    };
    (0, store_1.insert)('maintainLogs', log);
    // 选填金额 → 保养类支出（与主包同一套关联字段）
    const rawAmount = Number(args.amount);
    let amountSaved = 0;
    if (isFinite(rawAmount) && rawAmount > 0) {
        /**
         * 金额守卫与 addCost 对齐：
         *   - 上限 10 万（单次保养上万基本是口误）
         *   - round2 后仍 > 0（0.001 这种极小值会被归零，不能落一条 ¥0.00 的记录）
         */
        if (rawAmount > 100000) {
            return {
                isError: true,
                content: [
                    {
                        type: 'text',
                        text: `金额 ${rawAmount} 元超出合理范围（单次保养上限 10 万元），大概率是口误或多打了一位数。请确认后再记。`
                    }
                ],
                handoff: () => ({
                    query: `id=${encodeURIComponent(car.sourceId)}&section=maintain`,
                    payload: { carId: car.sourceId, carName: car.name, question: 'amount-too-large' }
                })
            };
        }
        const amount = Math.round(rawAmount * 100) / 100;
        const category = (0, store_1.readCategories)().find(c => c.presetType === 'maintain' && !c.deleted);
        if (!category) {
            // 预设保养类别被用户删掉时不能静默丢金额——用户说了「花了 480」，账上必须有一笔
            return {
                isError: true,
                content: [
                    {
                        type: 'text',
                        text: `保养项「${target.name}」已记录，但**费用 ¥${amount.toFixed(2)} 没能入账**：` +
                            `缺少「保养」支出类别。请引导用户到「设置 → 支出分类管理」补一个保养类别，再用 addCost 补记这笔费用。`
                    }
                ],
                handoff: () => ({
                    query: `id=${encodeURIComponent(car.sourceId)}&section=maintain`,
                    payload: { carId: car.sourceId, carName: car.name, question: 'no-maintain-category' }
                })
            };
        }
        if (amount > 0) {
            const cost = {
                sourceId: (0, id_1.genId)('costs'),
                sourcePlatform: 'mp',
                carSourceId: car.sourceId,
                categorySourceId: category.sourceId,
                amount,
                costDate: makeDate,
                remark: args.remark || `${target.name} 保养`,
                maintainHandleSourceId: handle.sourceId,
                repairSourceId: '',
                fuelRecordSourceId: '',
                createdAt: now,
                updatedAt: now,
                deleted: false
            };
            (0, store_1.insert)('costs', cost);
            handle.costSourceId = cost.sourceId;
            (0, store_1.update)('maintainHandles', handle);
            amountSaved = amount;
        }
    }
    /**
     * 回读校验：写了四张表（maintainHandles / maintainLogs / costs / cars），
     * 任一步失败都要让用户知道，不能谎称「已记录」——周期和账目都会错。
     */
    const readBackHandle = (0, store_1.readHandles)().find(h => h.sourceId === handle.sourceId);
    const readBackLog = (0, store_1.readLogs)().find(l => l.sourceId === log.sourceId);
    if (!readBackHandle || !readBackLog) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `写入本地存储失败（回读不到刚记的保养）。请提示用户重试，或到「保养」页手动补记。`
                }
            ],
            handoff: () => ({
                query: `id=${encodeURIComponent(car.sourceId)}&section=maintain`,
                payload: { carId: car.sourceId, carName: car.name, question: 'write-failed' }
            })
        };
    }
    if (amountSaved > 0 && !(0, store_1.readCosts)().some(c => c.sourceId === handle.costSourceId)) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `保养「${target.name}」已记录，但费用 ¥${amountSaved.toFixed(2)} 回读不到（可能写入失败）。` +
                        `请提示用户到「记录」页核对，必要时用 addCost 补记。`
                }
            ],
            handoff: () => ({
                query: `id=${encodeURIComponent(car.sourceId)}&section=maintain`,
                payload: { carId: car.sourceId, carName: car.name, question: 'cost-write-failed' }
            })
        };
    }
    // 回写车辆里程：保养通常发生在当前里程，里程涨了要同步，否则剩余量偏小
    if (makeMileages > car.mileages) {
        car.mileages = makeMileages;
        car.updatedAt = now;
        (0, store_1.update)('cars', car);
    }
    // 重置后的剩余量（与保养页同一份 calcRemaining）
    const remain = (0, maintain_service_1.calcRemaining)(target, (0, maintain_service_1.findLastHandle)(target, (0, store_1.readLogs)(), (0, store_1.readHandles)()), car, now, { mileage: car.maintainSoonMileage, days: car.maintainSoonDays });
    const remainText = (0, maintain_service_1.formatRemainText)(remain.remainMileage, remain.remainDays);
    const amountPart = amountSaved > 0 ? `，花费 ¥${amountSaved.toFixed(2)}` : '';
    const text = `已记录：${car.name}（${(0, store_1.energyLabel)(car)}）保养「${target.name}」，里程 ${makeMileages} km${amountPart}。` +
        `这一项已重置周期，下次${remainText}。`;
    return {
        isError: false,
        content: [{ type: 'text', text }],
        structuredContent: {
            carName: car.name,
            maintainName: target.name,
            mileage: String(makeMileages),
            amount: amountSaved.toFixed(2),
            remainText,
            cycleText: target.cycleMileages ? `每 ${target.cycleMileages} km` : '',
            // 记完保养 → 落这辆车的「保养」记录 Tab：用户能立刻看到刚记的那一条。
            // 剩余量已在正文回答，页面不再落到看不到执行记录的详情页。
            pagePath: `pages/records/index?id=${car.sourceId}&tab=maintain&new=1`,
            linkText: '查看保养记录'
        },
        // 页面接力：这辆车的「保养」记录 Tab，new=1 让页面滚到最新一条
        handoff: () => ({
            query: `id=${encodeURIComponent(car.sourceId)}&tab=maintain&new=1`,
            payload: {
                carId: car.sourceId,
                tab: 'maintain',
                carName: car.name,
                maintainName: target.name,
                remainText
            }
        })
    };
}
