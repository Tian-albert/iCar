"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.updateCar = updateCar;
// 编辑车辆信息（改名 / 改能量类型 / 改里程 / 改电池容量）
//
// 与 addCar 分开的原因：改名的风险远高于新增——重名会让「按车名找车」产生歧义，
// 所以必须先校验唯一性再落库。
const store_1 = require("../lib/store");
/** YYYY-MM-DD → 当天 0 点；空串返回 null（表示清空），非法返回 undefined（表示忽略） */
function parseExpire(text) {
    if (text === undefined)
        return undefined;
    const t = text.trim();
    if (!t)
        return null;
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    if (!m)
        return undefined;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
}
async function updateCar(args = {}) {
    const cars = (0, store_1.readCars)();
    if (!cars.length) {
        return {
            isError: true,
            content: [{ type: 'text', text: '用户还没有添加车辆，没有可修改的对象。请引导先在「车辆」页添加车辆。' }],
            handoff: () => ({ query: 'ask=1', payload: { question: 'no-car', action: 'add-car' } })
        };
    }
    const { car, reason } = (0, store_1.resolveCarStrict)(cars, args.carName || '');
    if (!car) {
        const names = (0, store_1.listCarNames)(cars, args.carName);
        const askHandoff = () => ({
            // landing 是 vehicle-detail，必须用 ask=1 让它转去车辆列表，
            // 不能传旧的区间参数（详情页不认，会变成空详情）
            query: 'ask=1',
            payload: {
                carCount: cars.length,
                question: 'which-car',
                names,
                carName: (args.carName || '').trim(),
                action: 'update-car'
            }
        });
        if (reason === 'ambiguous') {
            return {
                isError: true,
                content: [
                    {
                        type: 'text',
                        text: `你名下有 ${cars.length} 辆车（${names}），还没说要改哪一辆。` +
                            `请先问「改哪辆车」——让用户报名字或描述，拿到车名后再调用。`
                    }
                ],
                handoff: askHandoff
            };
        }
        return {
            isError: true,
            content: [{ type: 'text', text: `没有找到名为「${args.carName}」的车辆。现有车辆：${names}。请让用户确认。` }],
            handoff: askHandoff
        };
    }
    const changed = [];
    const newName = (args.newName || '').trim();
    if (newName && newName !== car.name) {
        if (cars.some(c => c.sourceId !== car.sourceId && c.name.trim() === newName)) {
            return {
                isError: true,
                content: [
                    {
                        type: 'text',
                        text: `已经有一辆叫「${newName}」的车了，改名会撞车。请让用户换一个名字。`
                    }
                ],
                handoff: () => ({ query: `id=${encodeURIComponent(car.sourceId)}`, payload: { carName: car.name } })
            };
        }
        // 旧名进 aliases：改名后用户还会说「我的 CRV」，不能就此查不到
        const prevName = car.name;
        car.aliases = Array.from(new Set([...(car.aliases || []), prevName].filter(n => n && n !== newName)));
        changed.push(`名称 ${prevName} → ${newName}`);
        car.name = newName;
    }
    if (args.energyType === 'fuel' || args.energyType === 'ev' || args.energyType === 'hybrid') {
        if (args.energyType !== car.energyType) {
            changed.push(`能量类型 ${(0, store_1.energyLabel)(car)} → ${(0, store_1.energyLabel)(Object.assign(Object.assign({}, car), { energyType: args.energyType }))}`);
            car.energyType = args.energyType;
        }
    }
    const mileages = Number(args.mileages);
    if (isFinite(mileages) && mileages > 0 && mileages !== car.mileages) {
        changed.push(`当前里程 ${car.mileages} → ${mileages} km`);
        car.mileages = mileages;
    }
    const battery = Number(args.batteryCapacity);
    if (isFinite(battery) && battery > 0 && battery !== car.batteryCapacity) {
        changed.push(`电池容量 ${car.batteryCapacity} → ${battery} kWh`);
        car.batteryCapacity = battery;
    }
    // 保险 / 年检到期日：场景「查看车辆相关到期提醒」靠它，只有保养提醒是不够的
    const insurance = parseExpire(args.insuranceExpireText);
    if (insurance !== undefined) {
        const old = car.insuranceExpire;
        if ((insurance !== null && insurance !== void 0 ? insurance : 0) !== (old !== null && old !== void 0 ? old : 0)) {
            car.insuranceExpire = insurance === null ? undefined : insurance;
            changed.push(insurance === null ? '清空保险到期日' : `保险到期日 → ${args.insuranceExpireText}`);
        }
    }
    const inspect = parseExpire(args.inspectExpireText);
    if (inspect !== undefined) {
        const old = car.inspectExpire;
        if ((inspect !== null && inspect !== void 0 ? inspect : 0) !== (old !== null && old !== void 0 ? old : 0)) {
            car.inspectExpire = inspect === null ? undefined : inspect;
            changed.push(inspect === null ? '清空年检到期日' : `年检到期日 → ${args.inspectExpireText}`);
        }
    }
    if (!changed.length) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: `${car.name} 这些信息都没有变化。请先问用户要改什么（名称、能量类型、当前里程或电池容量），不要空调用。`
                }
            ],
            handoff: () => ({ query: `id=${encodeURIComponent(car.sourceId)}`, payload: { carName: car.name } })
        };
    }
    car.updatedAt = Date.now();
    (0, store_1.update)('cars', car);
    const text = `已更新：${car.name}（${(0, store_1.energyLabel)(car)}）——${changed.join('；')}。`;
    return {
        isError: false,
        content: [{ type: 'text', text }],
        structuredContent: {
            carName: car.name,
            energyType: (0, store_1.energyLabel)(car),
            mileages: String(car.mileages),
            batteryCapacity: String(car.batteryCapacity),
            changed: changed.join('；'),
            pagePath: `pages/vehicle-detail/index?id=${car.sourceId}`,
            linkText: '查看车辆详情'
        },
        handoff: () => ({
            query: `id=${encodeURIComponent(car.sourceId)}`,
            // carId + intent：页面据此显示「刚改名」「里程已更新」，才算承接住诉求
            payload: {
                carId: car.sourceId,
                carName: car.name,
                changed: changed.join('；'),
                intent: args.newName ? 'rename' : 'update'
            }
        })
    };
}
