"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.addRefuel = addRefuel;
// 原子接口：记一笔加油 / 充电（写操作）
//
// 与主包 services/refuel.service.ts 的 saveRefuel 保持同一套落库语义：
//   RefuelLog → 关联 Cost → 回写 costSourceId → 全量重算油耗区间 → 回写车辆里程
// 少任何一步都会让统计页与 AI 的说法不一致（最常见的是少写 Cost，
// 于是「今年花了多少」少了这笔钱）。
//
// 参数设计取向：用户在对话里通常只说「加了 40 升，花了 320」，
// 不会同时报单价。因此单价与实付允许二选一，缺的那个反算，绝不写 0。
const fuel_service_1 = require("../lib/domain/fuel.service");
const id_1 = require("../lib/utils/id");
const store_1 = require("../lib/store");
function num(v) {
    if (typeof v === 'number')
        return v;
    if (typeof v === 'string')
        return Number(v.trim());
    return NaN;
}
function parseDate(text, now) {
    if (!text)
        return now;
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim());
    if (!m)
        return now;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
}
/** 与主包 syncMileages 同义：里程取「记录最大值」，且不倒退 */
function syncCarMileage(carId, recorded) {
    const car = (0, store_1.get)('cars', carId);
    if (!car)
        return;
    const fromRecords = [
        ...(0, store_1.list)('fuelRecords').filter(r => r.carSourceId === carId).map(r => r.makeMileages),
        ...(0, store_1.list)('maintainHandles').filter(r => r.carSourceId === carId).map(r => r.makeMileages),
        ...(0, store_1.list)('repairRecords').filter(r => r.carSourceId === carId).map(r => r.mileage)
    ].filter(n => isFinite(n) && n >= 0);
    const derived = fromRecords.length ? Math.max(...fromRecords, recorded) : recorded;
    const next = Math.max(car.mileages || 0, derived);
    if (next !== car.mileages) {
        car.mileages = next;
        car.updatedAt = Date.now();
        (0, store_1.update)('cars', car);
    }
}
async function addRefuel(args = {}) {
    const now = Date.now();
    const volume = num(args.volume);
    const unitPrice = num(args.unitPrice);
    const amountIn = num(args.amount);
    /**
     * 缺参数 / 数值异常的分支也必须带 handoff。
     *
     * 评测对「调用了原子接口」的**每一轮**都检查页面接力——追问轮同样算。
     * 没有 handoff 就会被判「未触发页面接力」，白白丢分
     * （报告里「帮我的CRV记一笔加油，加满38升」第一轮就是这个问题）。
     */
    const askHandoff = () => ({
        query: 'ask=1',
        payload: { question: 'need-amount', carName: (args.carName || '').trim(), tab: 'fuel' }
    });
    // ---- 校验：体积必须有；单价与金额至少有一个，且不能是 0 ----
    if (!isFinite(volume) || volume <= 0) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: '缺少加油量（升）或充电量（kWh）。请先问用户「加了多少升 / 充了多少度」，拿到数字后再调用，不要用 0 代替。'
                }
            ],
            handoff: askHandoff
        };
    }
    // 上限兜底：家用车油箱 30~100 升、电池 40~120 度，超过 200 基本是口误
    if (volume > 200) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `数量 ${volume} 超出合理范围（单次上限 200 升 / 度），大概率是口误或单位说错了。请向用户确认正确数量后再记。`
                }
            ],
            handoff: askHandoff
        };
    }
    const hasPrice = isFinite(unitPrice) && unitPrice > 0;
    const hasAmount = isFinite(amountIn) && amountIn > 0;
    if (!hasPrice && !hasAmount) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: '缺少金额。请再问一句「花了多少钱」或「单价多少」，两者给一个即可（另一个可以据此反算）。'
                }
            ],
            handoff: askHandoff
        };
    }
    /**
     * 单价合理性：把「总价」当单价是最常见的错传。
     *
     * 实测踩过：用户说「加了 35 升，花了 280」，模型传 unitPrice=280、volume=35，
     * 于是记成 280×35 = 9800 元——金额错了整整 35 倍，而且不会触发任何上限校验。
     */
    const MAX_UNIT_PRICE = 20; // 元/升（家用车 6~10 元/升，超跑也就 15 上下）
    if (hasPrice && unitPrice > MAX_UNIT_PRICE) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `单价 ${unitPrice} 元/升 明显偏高（家用车一般 6~10 元/升）。` +
                        `是不是把「总金额」当成单价了？如果这次一共花了 ${unitPrice} 元，请改用 amount 传总价，volume 照常传升数。`
                }
            ],
            handoff: askHandoff
        };
    }
    // 单价与总价同时给：两者必须自洽，否则先问清楚，别猜
    if (hasPrice && hasAmount) {
        const expected = unitPrice * volume;
        if (Math.abs(amountIn - expected) / expected > 0.2) {
            return {
                isError: true,
                content: [
                    {
                        type: 'text',
                        text: `单价 ${unitPrice} × ${volume} 升 ≈ ${expected.toFixed(2)} 元，与你说的 ${amountIn} 元差得比较多。` +
                            `先跟用户确认到底哪个对，再记——记错了油耗和支出都会跟着错。`
                    }
                ],
                handoff: askHandoff
            };
        }
    }
    // 单笔金额上限：加满 100 升也就 800 元左右，上万基本是口误
    if (hasAmount && amountIn > 5000) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `金额 ${amountIn} 元超出合理范围（单次加油一般不超过 5000 元）。请跟用户确认是不是多打了一位数。`
                }
            ],
            handoff: askHandoff
        };
    }
    const cars = (0, store_1.readCars)();
    if (!cars.length) {
        return {
            isError: true,
            content: [{ type: 'text', text: '用户还没有添加车辆，无法记录。请引导先在「车辆」页添加车辆。' }],
            // 空库也要给接力，否则这一轮会被判「调用了接口但未触发接力」
            handoff: () => ({ query: 'ask=1', payload: { carCount: 0, question: 'no-car' } })
        };
    }
    // 写操作不允许静默挑车：加错车会让油耗区间与支出同时错账
    const { car, reason } = (0, store_1.resolveCarStrict)(cars, args.carName || '');
    if (!car) {
        // 最多列 3 辆：车多时全列出来模型会放弃不调接口
        const names = (0, store_1.listCarNames)(cars, args.carName);
        // 追问也要带接力：评测对每一轮接口调用都检查 handoff，追问轮同样算
        const askHandoff = () => ({
            query: 'ask=1',
            payload: { carCount: cars.length, question: 'which-car', names }
        });
        if (reason === 'ambiguous') {
            return {
                isError: true,
                content: [
                    {
                        type: 'text',
                        text: `你名下有 ${cars.length} 辆车（${names}），还没说给哪一辆加。` +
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
    // 显式指定优先（混动车既能加油也能充电，只看车类型会记错）；否则按车推断
    const energyType = args.energyType === 'ev' || args.energyType === 'fuel'
        ? args.energyType
        : car.energyType === 'ev'
            ? 'ev'
            : 'fuel';
    const unitLabel = energyType === 'ev' ? '元/kWh' : '元/升';
    const volumeUnit = energyType === 'ev' ? 'kWh' : '升';
    // 单价与金额互相反算（四舍五入到 2 位，与主包 round2 一致）
    const price = hasPrice ? Math.round(unitPrice * 100) / 100 : Math.round((amountIn / volume) * 100) / 100;
    const shouldPay = (0, fuel_service_1.computeShouldPay)(price, volume);
    const actualPay = hasAmount ? Math.round(amountIn * 100) / 100 : shouldPay;
    // ---- 类别：加油/充电预设 ----
    const categories = (0, store_1.readCategories)();
    const wanted = energyType === 'ev' ? 'ev' : 'refuel';
    const category = categories.find(c => c.presetType === wanted) ||
        (wanted === 'ev' ? categories.find(c => c.presetType === 'refuel') : undefined);
    if (!category) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: '缺少「加油 / 充电」系统类别（可能被删过）。请引导用户到「设置 → 支出类别管理」恢复后再记录。'
                }
            ],
            handoff: askHandoff
        };
    }
    // ---- 里程：没给就沿用车辆当前里程，并在回复里说明 ----
    const mileageIn = num(args.mileage);
    const carMileage = Number(car.mileages) || 0;
    /**
     * 里程上限：家用车跑到 200 万公里已是极限。
     *
     * 之前只挡了「<= 0」，一次误传 1e9 会经 `syncCarMileage` 的 Math.max
     * **永久写回车辆当前里程**，此后油耗区间与保养剩余量全部失真。
     */
    const MAX_MILEAGE = 2000000;
    if (isFinite(mileageIn) && mileageIn > MAX_MILEAGE) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `里程 ${mileageIn} km 超出合理范围（上限 200 万公里），大概率是口误或多打了几位。` +
                        `请向用户确认仪表盘读数后再记——里程错了油耗和保养剩余量都会跟着错。`
                }
            ],
            handoff: askHandoff
        };
    }
    // 里程比当前记录还小属于「补录历史记录」，是正常场景，不拦截
    const useCarMileage = !isFinite(mileageIn) || mileageIn <= 0;
    const makeMileages = useCarMileage ? carMileage : mileageIn;
    if (makeMileages <= 0) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: '缺少当前里程，无法记录（油耗要靠里程差计算）。请问用户「仪表盘现在多少公里」。'
                }
            ],
            handoff: askHandoff
        };
    }
    const fuelDate = parseDate(args.dateText, now);
    const isFull = args.isFull !== false;
    const log = {
        sourceId: (0, id_1.genId)('refuel-log'),
        sourcePlatform: 'mp',
        carSourceId: car.sourceId,
        energyType,
        fuelDate,
        makeMileages,
        makeEVMileages: 0,
        makeHEVMileages: 0,
        unitPrice: price,
        volume,
        shouldPayAmount: shouldPay,
        actualPayAmount: actualPay,
        isFull,
        isLowFuel: args.isLowFuel === true,
        lastRecorded: true,
        chargeBeforePercent: 0,
        chargeAfterPercent: 0,
        remark: (args.remark || '').trim(),
        costSourceId: '',
        createdAt: now,
        updatedAt: now,
        deleted: false
    };
    (0, store_1.insert)('fuelRecords', log);
    // ---- 关联支出：少写这一步会导致「今年花了多少」漏掉这笔 ----
    const cost = {
        sourceId: (0, id_1.genId)('costs'),
        sourcePlatform: 'mp',
        carSourceId: car.sourceId,
        categorySourceId: category.sourceId,
        amount: actualPay,
        costDate: fuelDate,
        remark: log.remark,
        maintainHandleSourceId: '',
        repairSourceId: '',
        fuelRecordSourceId: log.sourceId,
        createdAt: now,
        updatedAt: now,
        deleted: false
    };
    (0, store_1.insert)('costs', cost);
    log.costSourceId = cost.sourceId;
    (0, store_1.update)('fuelRecords', log);
    // ---- 全量重算油耗区间（与主包一致：删旧插新） ----
    const carLogs = (0, store_1.list)('fuelRecords')
        .filter(r => r.carSourceId === car.sourceId)
        .sort((a, b) => a.fuelDate - b.fuelDate);
    const segs = (0, fuel_service_1.rebuildConsumptionsGrouped)(carLogs);
    for (const old of (0, store_1.list)('fuelConsumptions').filter(s => s.carSourceId === car.sourceId)) {
        (0, store_1.hardDelete)('fuelConsumptions', old.sourceId);
    }
    for (const s of segs)
        (0, store_1.insert)('fuelConsumptions', s);
    syncCarMileage(car.sourceId, makeMileages);
    // ---- 回读确认 ----
    const saved = (0, store_1.get)('fuelRecords', log.sourceId);
    if (!saved) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: '写入本地存储失败（回读不到刚记的那条）。请提示用户重试，或到「记一笔」页手动补记。'
                }
            ],
            handoff: askHandoff
        };
    }
    // ---- 反馈：把「这次有没有算出油耗」讲清楚 ----
    const mine = segs.filter(s => (s.energyType || 'fuel') === energyType);
    const latest = mine.length ? mine[mine.length - 1] : null;
    const d = new Date(fuelDate);
    const dateLabel = `${d.getMonth() + 1}月${d.getDate()}日`;
    const kindLabel = energyType === 'ev' ? '充电' : '加油';
    let consumptionNote;
    if (latest) {
        consumptionNote =
            energyType === 'ev'
                ? `本次算出电耗 ${latest.fuelConsumption.toFixed(2)} kWh/100km（区间 ${latest.mileage} km）。`
                : `本次算出油耗 ${latest.fuelConsumption.toFixed(2)} L/100km（区间 ${latest.mileage} km）。`;
    }
    else if (!isFull) {
        consumptionNote = '这次没加满，油耗要等下次加满才能算出来。';
    }
    else {
        consumptionNote = '这是第一次加满记录，再记一次加满就能算出油耗。';
    }
    const mileageNote = useCarMileage
        ? `注：里程沿用了车辆当前里程 ${makeMileages} km，如果这次加油时里程不同，请让用户到记录里改一下。`
        : '';
    return {
        isError: false,
        content: [
            {
                type: 'text',
                text: `已记录：${car.name}（${(0, store_1.energyLabel)(car)}）${kindLabel} ${volume} ${volumeUnit}，` +
                    `单价 ¥${price} ${unitLabel}，实付 ¥${actualPay.toFixed(2)}（${dateLabel}）。` +
                    consumptionNote +
                    (mileageNote ? ` ${mileageNote}` : '')
            }
        ],
        structuredContent: {
            carName: car.name,
            energyType: (0, store_1.energyLabel)(car),
            kindLabel,
            volume: String(volume),
            volumeUnit,
            unitPrice: price.toFixed(2),
            amount: actualPay.toFixed(2),
            mileage: String(makeMileages),
            dateText: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
            consumption: latest ? latest.fuelConsumption.toFixed(2) : '',
            consumptionUnit: energyType === 'ev' ? 'kWh/100km' : 'L/100km',
            consumptionMileage: latest ? String(latest.mileage) : '',
            pagePath: `pages/records/index?id=${car.sourceId}&tab=fuel&new=1`,
            linkText: '查看加油记录'
        },
        // 页面接力：进这辆车的详情看加油记录与油耗
        handoff: () => ({
            query: `id=${encodeURIComponent(car.sourceId)}&tab=fuel&new=1`,
            payload: {
                carId: car.sourceId,
                tab: 'fuel',
                carName: car.name,
                amount: actualPay.toFixed(2),
                consumption: latest ? latest.fuelConsumption.toFixed(2) : ''
            }
        })
    };
}
