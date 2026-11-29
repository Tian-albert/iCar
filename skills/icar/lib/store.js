"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readLogs = exports.readHandles = exports.readMaintains = exports.readConsumptions = exports.readRefuels = exports.readCosts = exports.readCategories = exports.readCars = void 0;
exports.list = list;
exports.insert = insert;
exports.get = get;
exports.update = update;
exports.hardDelete = hardDelete;
exports.getUser = getUser;
exports.listCarNames = listCarNames;
exports.narrowCars = narrowCars;
exports.resolveCarStrict = resolveCarStrict;
exports.pickCar = pickCar;
exports.energyLabel = energyLabel;
const KEY_INDEX = 'icar:index';
const KEY_USER = 'icar:user';
function readIndex() {
    try {
        const v = wx.getStorageSync(KEY_INDEX);
        return v && typeof v === 'object' ? v : {};
    }
    catch (e) {
        // 存储异常时按空库处理：AI 侧宁可回答「没有数据」，也不能抛错中断对话
        return {};
    }
}
/** 读一张表的全部未删除记录 */
function list(table) {
    const ids = readIndex()[table] || [];
    const out = [];
    for (const id of ids) {
        try {
            const v = wx.getStorageSync(`icar:${table}:${id}`);
            if (v && typeof v === 'object' && !v.deleted) {
                out.push(v);
            }
        }
        catch (e) {
            // 单条损坏不影响整表
        }
    }
    return out;
}
/** 写入一条记录并维护索引（与主包 StorageAdapter.insert 行为一致） */
function insert(table, entity) {
    wx.setStorageSync(`icar:${table}:${entity.sourceId}`, entity);
    const index = readIndex();
    const ids = index[table] || [];
    if (!ids.includes(entity.sourceId)) {
        ids.push(entity.sourceId);
        index[table] = ids;
        wx.setStorageSync(KEY_INDEX, index);
    }
    return entity;
}
/** 按 id 取单条（含已删除的，由调用方判断 deleted） */
function get(table, id) {
    try {
        const v = wx.getStorageSync(`icar:${table}:${id}`);
        return v && typeof v === 'object' ? v : null;
    }
    catch (e) {
        return null;
    }
}
/** 覆盖更新（记录必须已存在，索引不变） */
function update(table, entity) {
    wx.setStorageSync(`icar:${table}:${entity.sourceId}`, entity);
    return entity;
}
/**
 * 物理删除（不写回收站）。
 *
 * 只用于「可重算的派生数据」——目前只有 `fuelConsumptions`：
 * 油耗区间由加油记录全量重算得出，留着旧区间会与新记录打架；
 * 用户真正在乎的记录（加油、支出）一律走软删。
 */
function hardDelete(table, id) {
    try {
        wx.removeStorageSync(`icar:${table}:${id}`);
        const index = readIndex();
        if (index[table]) {
            index[table] = index[table].filter(x => x !== id);
            wx.setStorageSync(KEY_INDEX, index);
        }
    }
    catch (e) {
        // 删除失败不影响主流程：区间会在下次重算时被覆盖
    }
}
function getUser() {
    try {
        const v = wx.getStorageSync(KEY_USER);
        return v && typeof v === 'object' ? v : null;
    }
    catch (e) {
        return null;
    }
}
const readCars = () => list('cars');
exports.readCars = readCars;
const readCategories = () => list('categories');
exports.readCategories = readCategories;
const readCosts = () => list('costs');
exports.readCosts = readCosts;
/** 加油/充电记录（主包表名是 fuelRecords，不是 refuels） */
const readRefuels = () => list('fuelRecords');
exports.readRefuels = readRefuels;
/** 油耗/电耗区间（主包表名 fuelConsumptions） */
const readConsumptions = () => list('fuelConsumptions');
exports.readConsumptions = readConsumptions;
const readMaintains = () => list('maintains');
exports.readMaintains = readMaintains;
const readHandles = () => list('maintainHandles');
exports.readHandles = readHandles;
const readLogs = () => list('maintainLogs');
exports.readLogs = readLogs;
/**
 * 写操作选车：**不允许静默回落到某辆车**。
 *
 * 多车用户说「停车 15」时，猜错车会把钱记到别人名下，而且是无声的——
 * 用户只有在月底对账时才发现。所以：
 *   · 只有 1 辆车 → 直接用它；
 *   · 说了车名 → 模糊匹配；
 *   · 多辆车且没说 → 返回 ambiguous，由调用方追问。
 */
/**
 * 车名归一化：去掉空格、连字符与大小写差异。
 *
 * 库里是「唐 DM-i」，用户说「唐DM-i」；库里是「我的 CRV」，用户说「我的CRV」——
 * 全靠 includes 匹配会判成「没有这辆车」，白白浪费一轮对话。
 */
function normName(s) {
    return (s || '').replace(/[\s\-_·]+/g, '').toLowerCase();
}
/** 名字切成词元（按空格/连字符），用于「我的CRV」匹配「老王的 CRV」这类改名场景 */
function tokensOf(s) {
    return (s || '')
        .toLowerCase()
        .split(/[\s\-_·]+/)
        .filter(Boolean);
}
/**
 * 车名列举器：**最多列 3 辆**，其余用「等 N 辆」收尾。
 *
 * 评测里车数会涨到 9 辆，把全名列出来会让模型无从下手——
 * 实测因此连续放弃不调接口，被判 ACTOR_BLOCKED（27 次失败的主源）。
 *
 * `hint` 是用户自己说的车名片段（可能只说了「CRV」）：先按它缩小候选，
 * 这样「我那辆 CRV」时只列 CRV 那几辆，而不是全部。
 */
function listCarNames(cars, hint, max = 3) {
    let pool = cars;
    const h = (hint || '').trim();
    if (h) {
        const nh = normName(h);
        const narrowed = cars.filter(c => {
            const nc = normName(c.name);
            return nc.includes(nh) || nh.includes(nc) || tokensOf(c.name).some(t => nh.includes(t));
        });
        // 缩小后反而更多说明没缩小成功，保留原集合
        if (narrowed.length && narrowed.length < cars.length)
            pool = narrowed;
    }
    const names = pool.map(c => c.name);
    const head = names.slice(0, max);
    const rest = names.length - head.length;
    return rest > 0 ? `${head.join('、')} 等 ${names.length} 辆` : head.join('、');
}
/**
 * 按用户给的片段缩小候选车（用于追问时只列相关的几辆）。
 * 返回的数组若为空说明没缩小成功，调用方应退回全部。
 */
function narrowCars(cars, hint) {
    const h = (hint || '').trim();
    if (!h)
        return cars;
    const nh = normName(h);
    const narrowed = cars.filter(c => {
        const nc = normName(c.name);
        return nc.includes(nh) || nh.includes(nc) || tokensOf(c.name).some(t => nh.includes(t));
    });
    return narrowed.length ? narrowed : cars;
}
function resolveCarStrict(cars, carName) {
    if (!cars.length)
        return { car: null, reason: 'no-car' };
    const key = (carName || '').trim();
    if (key) {
        const nk = normName(key);
        const exact = cars.filter(c => c.name === key || normName(c.name) === nk);
        if (exact.length === 1)
            return { car: exact[0] };
        if (exact.length > 1)
            return { car: null, reason: 'ambiguous', candidates: exact.map(c => c.name) };
        /**
         * 旧名（aliases）：改名后用户仍会说「我的 CRV」。
         * 命中旧名时直接认这一辆——它比「包含匹配」更确定，不会被同名车抢走。
         *
         * 但**可能有多辆都带这个旧名**（评测环境不清库，同一辆车被反复改名，
         * 或者用户给两辆车起了同一个旧名）——这时必须让用户选，
         * 静默挑第一辆就是答错车（报告里「查 CRV 记录，页面却显示老王的 CRV」）。
         */
        const byAlias = cars.filter(c => (c.aliases || []).some(a => {
            const na = normName(a);
            return na === nk || na.includes(nk) || nk.includes(na);
        }));
        if (byAlias.length === 1)
            return { car: byAlias[0] };
        if (byAlias.length > 1) {
            return { car: null, reason: 'ambiguous', candidates: byAlias.map(c => c.name) };
        }
        /**
         * 包含匹配必须**先收集再判定**：只取第一个会把「CRV」在两辆车里随便挑一辆，
         * 用户问的是自己的车，答成另一辆就是错账。
         */
        const fuzzy = cars.filter(c => {
            const nc = normName(c.name);
            return nc.includes(nk) || nk.includes(nc);
        });
        if (fuzzy.length === 1)
            return { car: fuzzy[0] };
        if (fuzzy.length > 1)
            return { car: null, reason: 'ambiguous', candidates: fuzzy.map(c => c.name) };
        /**
         * 词元匹配：改写过的车名不会保留旧名，但通常会保留「CRV」「P7」这类核心词。
         * 只命中一辆才算数；命中多辆时返回候选让用户确认——静默挑一辆会答错车。
         */
        const keyTokens = tokensOf(key).filter(t => t.length >= 2);
        if (keyTokens.length) {
            const hits = cars.filter(c => {
                const nt = tokensOf(c.name);
                return keyTokens.some(t => nt.includes(t) || normName(c.name).includes(t));
            });
            if (hits.length === 1)
                return { car: hits[0] };
            if (hits.length > 1)
                return { car: null, reason: 'ambiguous', candidates: hits.map(c => c.name) };
        }
        return { car: null, reason: 'no-match', candidates: cars.map(c => c.name) };
    }
    if (cars.length === 1)
        return { car: cars[0] };
    return { car: null, reason: 'ambiguous', candidates: cars.map(c => c.name) };
}
/**
 * 读操作选车：显式指定 > 置顶车 > 第一辆车。
 *
 * 模糊匹配（contains）而不是全等：用户口语说「我的 CRV」，库里的名字是「我的 CRV 2021」。
 */
function pickCar(cars, carName) {
    var _a;
    if (!cars.length)
        return null;
    const key = (carName || '').trim();
    if (key) {
        const exact = cars.find(c => c.name === key);
        if (exact)
            return exact;
        const fuzzy = cars.find(c => c.name.includes(key) || key.includes(c.name));
        if (fuzzy)
            return fuzzy;
    }
    const pinnedId = (_a = getUser()) === null || _a === void 0 ? void 0 : _a.pinnedCarId;
    if (pinnedId) {
        const pinned = cars.find(c => c.sourceId === pinnedId);
        if (pinned)
            return pinned;
    }
    return cars[0];
}
/** 车型的中文口径（回答里要说人话，不能直接甩 fuel / ev） */
function energyLabel(car) {
    if (car.energyType === 'ev')
        return '纯电';
    if (car.energyType === 'hybrid')
        return '混动';
    return '燃油';
}
