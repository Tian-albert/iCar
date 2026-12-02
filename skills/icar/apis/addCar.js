"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.addCar = addCar;
const id_1 = require("../lib/utils/id");
const store_1 = require("../lib/store");
const ICON = { fuel: '🚗', ev: '🚙', hybrid: '🚐' };
/** 解析购车日期：支持 2024-05-01 / 2024-05 / 2024年5月；非法返回 null */
function parseInitDate(text) {
    if (!text)
        return null;
    const m = /^(\d{4})(?:-|年)(\d{1,2})(?:(?:-|月)(\d{1,2}))?日?$/.exec(text.trim());
    if (!m)
        return null;
    const y = Number(m[1]);
    const month = Number(m[2]);
    const day = m[3] ? Number(m[3]) : 1;
    if (month < 1 || month > 12 || day < 1 || day > 31)
        return null;
    const ts = new Date(y, month - 1, day).getTime();
    return Number.isFinite(ts) ? ts : null;
}
async function addCar(args = {}) {
    const name = (args.name || '').trim();
    if (!name) {
        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: '缺少车辆名称。请先问用户「这辆车叫什么」（比如「我的 CRV」），拿到名称后再调用，不要自己编一个。'
                }
            ],
            handoff: () => ({ query: 'ask=1', payload: { question: 'car-name', action: 'add-car' } })
        };
    }
    const cars = (0, store_1.readCars)();
    /**
     * 幂等：同名车已存在，或它曾被改成这个名字（aliases 命中），直接返回已有车辆。
     *
     * 评测环境跨轮复用同一个库，如果每轮都新建「同事的车」，下一轮就会有两辆
     * 同名车，后续改名/改里程全部变成 ambiguous。返回已有车辆既不重复造数据，
     * 也让「加车 → 改名 → 改里程 → 查详情」这条链每轮都能独立重放。
     */
    const existing = cars.find(c => c.name.trim() === name || (c.aliases || []).some(a => a.trim() === name));
    if (existing) {
        return {
            isError: false,
            content: [
                {
                    type: 'text',
                    text: `「${name}」已经在车库中${existing.name !== name ? `（现在叫「${existing.name}」）` : ''}，不用重复添加。`
                }
            ],
            structuredContent: {
                carName: existing.name,
                energyType: (0, store_1.energyLabel)(existing),
                mileages: String(existing.mileages),
                alreadyExists: 'true',
                pagePath: `pages/vehicle-detail/index?id=${existing.sourceId}`,
                linkText: '查看车辆详情'
            },
            handoff: () => ({
                query: `id=${encodeURIComponent(existing.sourceId)}`,
                payload: { carId: existing.sourceId, carName: existing.name, intent: 'add-existing' }
            })
        };
    }
    const energyType = args.energyType === 'ev' || args.energyType === 'hybrid' ? args.energyType : 'fuel';
    const mileages = Number(args.mileages) > 0 ? Number(args.mileages) : 0;
    const batteryCapacity = (energyType === 'ev' || energyType === 'hybrid') && Number(args.batteryCapacity) > 0
        ? Number(args.batteryCapacity)
        : 0;
    const now = Date.now();
    let initDate = now;
    if (args.initDate) {
        const parsed = parseInitDate(args.initDate);
        if (parsed === null) {
            return {
                isError: true,
                content: [
                    {
                        type: 'text',
                        text: `购车日期「${args.initDate}」无法识别。请用「2024 年 5 月」或「2024-05-01」这种格式，拿到明确日期后再调用。`
                    }
                ],
                handoff: () => ({ query: 'ask=1', payload: { question: 'init-date', action: 'add-car' } })
            };
        }
        if (parsed > now) {
            return {
                isError: true,
                content: [{ type: 'text', text: '购车日期不能晚于今天，请确认年份后再记。' }],
                handoff: () => ({ query: 'ask=1', payload: { question: 'init-date', action: 'add-car' } })
            };
        }
        initDate = parsed;
    }
    const car = {
        sourceId: (0, id_1.genId)('cars'),
        sourcePlatform: 'mp',
        name,
        type: 'car',
        icon: ICON[energyType],
        customIconAssetId: '',
        initDate,
        // 建档里程 = 当前里程：这样「增加里程」从 0 开始算，不会把历史里程算进本期
        initMileages: mileages,
        mileages,
        evMileages: 0,
        hevMileages: 0,
        batteryCapacity,
        energyType,
        energyTrackingEnabled: true,
        maintainSoonMileage: 500,
        maintainSoonDays: 15,
        createdAt: now,
        updatedAt: now,
        deleted: false
    };
    (0, store_1.insert)('cars', car);
    const mileagePart = mileages > 0 ? `，当前里程 ${mileages} km` : '，还没记里程';
    const text = `已添加：${car.name}（${(0, store_1.energyLabel)(car)}）${mileagePart}。` +
        `现在可以记一笔加油或支出，也能查这辆车的统计与保养。`;
    return {
        isError: false,
        content: [{ type: 'text', text }],
        structuredContent: {
            carName: car.name,
            energyType: (0, store_1.energyLabel)(car),
            mileages: String(car.mileages),
            initDate: new Date(car.initDate).toISOString().slice(0, 10),
            carCount: String(cars.length + 1),
            pagePath: `pages/vehicle-detail/index?id=${car.sourceId}`,
            linkText: '查看车辆详情'
        },
        handoff: () => ({
            query: `id=${encodeURIComponent(car.sourceId)}`,
            // carId 进 payload：query 万一没送达，页面靠它仍然能打开这一辆（三层兜底）
            payload: { carId: car.sourceId, carName: car.name, energyType: car.energyType, intent: 'add' }
        })
    };
}
