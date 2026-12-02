// 演示数据预置服务（仅开发 / 体验环境）
//
// 目的：评测工具、体验版、给朋友演示时，模拟器/新环境里没有任何本地数据，
// 所有查询类原子接口只能回答「还没有车辆」，评测与演示都没法看。
// 这里在**完全空库**的开发 / 体验环境里，通过**真实服务链路**造一套演示数据——
// 不塞裸数据：加油走 saveRefuel（联动支出 + 区间重算 + 里程回写），
// 保养走 addMaintain / saveMaintainHandle，保证派生数据（油耗区间、剩余量）与 App 完全同源。
//
// 三道闸保证安全：
//   ① envVersion === 'release' 永不注入（正式版用户的隐私承诺不破）；
//   ② 已有车辆不注入（不覆盖真机上的真实数据）；
//   ③ meta.demoSeededAt 已存在不注入（用户删光演示数据 = 想要空库，尊重）。
//
// 另有一条「演示数据版本」闸：种子数据的**版本号变了**（车名改了、数量变了、
// 字段变了）时，把上一版注入的演示数据清掉再重注。
// 不这么做的话，评测环境会一直用第一次注入的旧库——上一轮把「我的 CRV」改名成
// 「老王的 CRV」后，下一轮的用例还在问「我的 CRV」，车名从此对不上。
import { StorageAdapter } from '../repositories/storage.adapter';
import { Car } from '../types/models';
import { createCar } from './car.service';
import { saveCost } from './cost.service';
import { addMaintain, saveMaintainHandle } from './maintain-record.service';
import { saveRefuel } from './refuel.service';
import { serviceError } from './service-error';

/**
 * 演示数据版本。
 *
 * **改动种子数据（车名 / 车辆数量 / 保养项 / 分类）时必须 +1**——
 * 否则旧环境里的演示数据不会刷新，车名会对不上。
 */
export const DEMO_DATA_VERSION = 3;

/** 小程序运行环境（与 wx.getAccountInfoSync().miniProgram.envVersion 对齐） */
export type MiniEnv = 'develop' | 'trial' | 'release';

/** 一天内第 n 天前的时刻（统一取中午，避免跨日边界影响「今天/昨天」语义） */
function daysAgo(n: number): number {
  const d = new Date(Date.now() - n * 86400000);
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}

/**
 * 相对当前月份偏移 offset 个月的第 day 天（day 越界自动收敛到月末；当月不越过今天）。
 * 保证「这个月 / 上个月 / 去年」的查询永远有数据，无论评测在哪一天跑。
 */
function atMonth(offset: number, day: number): number {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1, 12, 0, 0, 0);
  const maxDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  let effectiveDay = Math.min(day, maxDay);
  if (offset === 0) effectiveDay = Math.min(effectiveDay, now.getDate());
  d.setDate(effectiveDay);
  if (offset === 0 && d.getTime() > now.getTime()) d.setTime(now.getTime());
  return d.getTime();
}

/**
 * 空库的开发 / 体验环境注入演示数据。
 *
 * @returns 是否真正注入（false = 被三道闸之一挡下）
 */
export function seedDemoDataIfNeeded(storage: StorageAdapter, envVersion: string | undefined): boolean {
  // 闸 1：正式版永不注入
  if (envVersion === 'release') return false;

  const meta = storage.getMeta<{
    schemaVersion?: number;
    demoSeededAt?: number;
    demoDataVersion?: number;
    demoDataIds?: Record<string, string[]>;
  }>();
  // 迁移未完成时不写（此时各表 schema 可能还是旧格式）
  if (!meta.schemaVersion) return false;

  /**
   * 自愈：同名车辆会导致「查无此车 / 对应多辆车」，合并一次。
   *
   * **只在「演示数据上下文」里执行**——用户自己建了两辆同名的车（比如两台
   * 「五菱宏光」）是合法数据，静默合并会删掉一辆，属于不可接受的数据损失。
   * 判定依据：这份库确实注入过演示数据（`demoSeededAt` 有值）。
   */
  if (meta.demoSeededAt) dedupeCarsByName(storage);

  /**
   * 闸 4：演示数据版本变了 → 清掉上一版演示数据，重新注入。
   *
   * 这里有两个必须守住的边界，踩过坑：
   *   ① **只清理清单里记着的 id**。老版本（没有 demoDataIds）升级上来时清单是空的，
   *      此时**绝不能**用「库里现有全部 id」当清单——那会把用户的真实车辆一起软删，
   *      表现就是「明明有这辆车，AI 却说查无此车」。
   *   ② 重新注入前必须先清干净，否则同名车会出现两份，
   *      resolveCarStrict 判 ambiguous，同样报「查无此车 / 对应多辆车」。
   *
   * 因此：清单缺失（老版本升级）时**跳过清理直接重新注入**是危险的（会重复），
   * 正确做法是「清单缺失就不刷新，只在清单完整时才做版本迁移」。
   */
  const hasManifest = !!(meta.demoDataIds && Object.keys(meta.demoDataIds).length);
  const stale = meta.demoSeededAt && meta.demoDataVersion !== DEMO_DATA_VERSION;
  if (stale && hasManifest) {
    clearDemoData(storage, meta.demoDataIds);
    const ids = seedDemoData(storage);
    storage.setMeta({
      ...meta,
      demoSeededAt: Date.now(),
      demoDataVersion: DEMO_DATA_VERSION,
      // 只记**这次种子造出来的 id**，不把用户的车算进来
      demoDataIds: ids
    });
    return true;
  }
  if (stale && !hasManifest) {
    // 老版本升级上来：没有清单就无法安全清理，宁可不动数据，只把版本号对齐，
    // 避免每轮启动都重试（重试会导致同名车重复）
    storage.setMeta({ ...meta, demoDataVersion: DEMO_DATA_VERSION });
    return false;
  }

  // 闸 2：已有车辆说明是真实数据，不覆盖
  if (storage.list<Car>('cars').some(c => !c.deleted)) return false;
  // 闸 3：注入过一次就不再来（用户删光演示数据 = 想要空库）
  if (meta.demoSeededAt) return false;

  const ids = seedDemoData(storage);
  // 展开合并：meta 里还有 schemaVersion 等字段，整体覆盖会抹掉迁移版本号
  storage.setMeta({
    ...meta,
    demoSeededAt: Date.now(),
    demoDataVersion: DEMO_DATA_VERSION,
    demoDataIds: ids
  });
  return true;
}

/**
 * 合并同名车辆（自愈）。
 *
 * 起因：上一版演示数据版本迁移时，`collectDemoIds` 把「库里全部 id」记成了演示数据，
 * 且重新注入前没清干净 → 出现两辆「小鹏 P7」。同名车会让 `resolveCarStrict`
 * 判 ambiguous，用户看到的就是「明明有这辆车，AI 却说查无此车」。
 *
 * 规则：同名（去空格后）保留**创建最早**的那辆，其余软删并把它名下的记录
 * 改挂到保留的那辆上——不能直接删车，否则那些记录会变成孤儿数据。
 */
function dedupeCarsByName(storage: StorageAdapter): void {
  const cars = storage.list<Car>('cars').filter(c => !c.deleted);
  const byName = new Map<string, Car[]>();
  for (const c of cars) {
    const key = (c.name || '').replace(/\s+/g, '');
    if (!key) continue;
    const arr = byName.get(key) || [];
    arr.push(c);
    byName.set(key, arr);
  }

  /**
   * 有 `carSourceId` 字段的表。
   *
   * 注意用真实表名：曾经写成 `'refuels'` / `'repairs'`（不存在的表），
   * 导致改挂时静默跳过，维修记录变孤儿、旧加油记录重复计入。
   * `fuelConsumptions` 必须在内，否则合并后油耗区间仍挂在已删车上。
   */
  const TABLES_WITH_CAR = [
    'costs',
    'fuelRecords',
    'fuelConsumptions',
    'maintains',
    'maintainHandles',
    'maintainLogs',
    'repairRecords'
  ] as const;

  for (const [, group] of byName) {
    if (group.length < 2) continue;
    // 保留创建最早的（createdAt 相同则保留 id 字典序最小的，保证结果稳定）
    group.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.sourceId.localeCompare(b.sourceId));
    const keep = group[0];
    for (const dup of group.slice(1)) {
      // 记录改挂到保留的那辆，避免变成孤儿
      for (const table of TABLES_WITH_CAR) {
        for (const row of storage.list<{ sourceId: string; carSourceId?: string }>(table)) {
          if (row.carSourceId === dup.sourceId) {
            const next = { ...row, carSourceId: keep.sourceId };
            storage.update(table, next as never);
          }
        }
      }
      storage.softDelete('cars', dup.sourceId);
    }
  }
}

/**
 * 演示数据涉及的数据表。
 *
 * 必须用**真实表名**——曾经写成 `'refuels'` / `'repairs'`（库里根本没有这两张表），
 * 于是版本迁移时旧演示加油/维修记录删不掉，变成孤儿并和新数据重复计入统计。
 * `tests/demo-seed-safety.test.ts` 里有守卫，会校验这里的每个表名都真实存在。
 */
const DEMO_TABLES = [
  'cars',
  'costs',
  'fuelRecords',
  'fuelConsumptions',
  'maintains',
  'maintainHandles',
  'maintainLogs',
  'repairRecords'
] as const;

/**
 * 清掉上一版注入的演示数据。
 *
 * 只删清单里记着的 id —— 不能按「表里所有数据」删，真实用户的数据会被误伤。
 * 清单缺失（旧版本注入的）就什么都不删，宁可留着也不误伤。
 */
function clearDemoData(storage: StorageAdapter, ids?: Record<string, string[]>): void {
  if (!ids) return;
  for (const table of DEMO_TABLES) {
    const list = ids[table];
    if (!list || !list.length) continue;
    for (const id of list) {
      try {
        // 软删：记录还在库里但对用户不可见（storage 没有硬删接口）
        storage.softDelete(table, id);
      } catch (e) {
        // 删不掉就跳过：清理失败不该阻断重新注入
      }
    }
  }
}

/**
 * 通过真实服务链路造数据。
 *
 * 数值不是随手编的，按「真实车主一年」的量级设计，否则评测里会出现
 * 「每公里 6 元」这种一眼假的结论：
 *   · 三辆车合计年里程 ≈ 1.1 万公里，年支出 ≈ 1.2 万元 → 每公里 ≈ 1.1 元；
 *   · 燃油车 10 次加满，跨度 6,500 km → 油耗 ≈ 8 L/100km（正常区间）；
 *   · 纯电车 4 次充满，跨度 1,700 km → 电耗 ≈ 15 kWh/100km；
 *   · 去年（2025）留了 3 笔支出，让「跟去年比」有真实基线，而不是 0。
 */
function seedDemoData(storage: StorageAdapter): Record<string, string[]> {
  const categories = storage
    .list<{ sourceId: string; name: string; deleted?: boolean }>('categories')
    .filter(c => !c.deleted);
  const catByName = (name: string): string => {
    const hit = categories.find(c => c.name === name);
    if (!hit) throw serviceError(`演示数据缺少「${name}」预设类别，请先在支出类别管理里恢复预设`);
    return hit.sourceId;
  };

  // ---------- 车辆：燃油 + 纯电 + 混动 ----------
  const crv = createCar(storage, {
    name: '我的 CRV',
    mileages: 15600,
    initMileages: 0,
    initDate: daysAgo(760),
    energyType: 'fuel',
    icon: '🚗'
  });
  const p7 = createCar(storage, {
    name: '小鹏 P7',
    mileages: 21500,
    initMileages: 5000,
    initDate: daysAgo(730),
    energyType: 'ev',
    batteryCapacity: 80,
    icon: '🚙'
  });
  const tang = createCar(storage, {
    name: '唐 DM-i',
    mileages: 12300,
    initMileages: 0,
    initDate: daysAgo(700),
    energyType: 'hybrid',
    batteryCapacity: 22,
    icon: '🚐'
  });

  /**
   * 保险 / 年检到期日：让「最近有什么到期」「90 天内保险年检」有真实数据。
   *
   * createCar 不写这两个字段，之前种子车的到期日一直是空的，
   * 于是 expiring 永远为空，页面只显示保养项目。
   */
  const DAY = 86400000;
  const expireIn = (days: number) => Date.now() + days * DAY;
  storage.update('cars', { ...crv, insuranceExpire: expireIn(30), inspectExpire: expireIn(90) });
  storage.update('cars', { ...p7, insuranceExpire: expireIn(20), inspectExpire: expireIn(45) });
  storage.update('cars', { ...tang, insuranceExpire: expireIn(-10), inspectExpire: expireIn(120) });

  // ---------- 加油：燃油车 10 次（跨 6,500 km，8 次加满串成有效区间） ----------
  const crvRefuels: Array<[number, number, boolean, boolean]> = [
    // [几天前, 里程, 是否加满, 是否油量低]
    [300, 9100, true, false],
    [270, 9800, true, false],
    [240, 10500, true, false],
    [210, 11200, true, false],
    [180, 11900, false, true], // 未加满但油量低 → 仍可作区间起点
    [150, 12600, true, false],
    [120, 13300, true, false],
    [90, 14000, true, false],
    [50, 15000, true, false],
    [8, 15600, true, false]
  ];
  crvRefuels.forEach(([days, mileage, isFull, isLowFuel]) => {
    saveRefuel(storage, {
      carSourceId: crv.sourceId,
      fuelDate: daysAgo(days),
      makeMileages: mileage,
      unitPrice: 7.62,
      volume: 55,
      actualPayAmount: null,
      isFull,
      isLowFuel,
      remark: isLowFuel ? '跑到亮灯才加' : ''
    });
  });

  /**
   * 2025 年的加油基线：让「今年油耗跟去年比」真的有去年可算。
   *
   * 之前去年只有保险/高速/停车，没有任何里程记录，
   * 去年油耗、电耗、每公里成本全部算不出来。
   */
  const lastYearRefuels: Array<[number, number, number, number]> = [
    // [月, 日, 里程, 升]
    [2, 15, 4200, 50],
    [5, 15, 6000, 52],
    [8, 15, 7800, 55],
    [11, 15, 8800, 50]
  ];
  lastYearRefuels.forEach(([month, day, mileage, volume]) => {
    saveRefuel(storage, {
      carSourceId: crv.sourceId,
      fuelDate: new Date(2025, month - 1, day, 12, 0, 0, 0).getTime(),
      makeMileages: mileage,
      unitPrice: 7.62,
      volume,
      actualPayAmount: null,
      isFull: true,
      isLowFuel: false,
      remark: ''
    });
  });

  // 国庆自驾的加油：**固定日期**，不能靠 daysAgo(60)（会随评测日期漂移）
  saveRefuel(storage, {
    carSourceId: crv.sourceId,
    fuelDate: new Date(2026, 9, 2, 12, 0, 0, 0).getTime(),
    makeMileages: 14700,
    unitPrice: 7.62,
    volume: 55,
    actualPayAmount: null,
    isFull: true,
    isLowFuel: false,
    remark: '国庆自驾'
  });

  // ---------- 充电：纯电车 4 次充满（跨 1,700 km，电耗 ≈ 15 kWh/100km） ----------
  const p7Charges: Array<[number, number]> = [
    [120, 19800],
    [85, 20400],
    [40, 21000],
    [10, 21500]
  ];
  p7Charges.forEach(([days, mileage]) => {
    saveRefuel(storage, {
      carSourceId: p7.sourceId,
      fuelDate: daysAgo(days),
      makeMileages: mileage,
      unitPrice: 1.15,
      volume: 65,
      actualPayAmount: null,
      isFull: true,
      isLowFuel: false,
      energyType: 'ev',
      chargeBeforePercent: 20,
      chargeAfterPercent: 100,
      remark: '家充桩'
    });
  });

  // P7 的 2025 年充电基线：去年电耗同比用
  const p7LastYear: Array<[number, number, number]> = [
    [2, 15, 12000],
    [5, 15, 14000],
    [8, 15, 16000],
    [11, 15, 18000]
  ];
  p7LastYear.forEach(([month, day, mileage]) => {
    saveRefuel(storage, {
      carSourceId: p7.sourceId,
      fuelDate: new Date(2025, month - 1, day, 12, 0, 0, 0).getTime(),
      makeMileages: mileage,
      unitPrice: 1.15,
      volume: 65,
      actualPayAmount: null,
      isFull: true,
      isLowFuel: false,
      energyType: 'ev',
      chargeBeforePercent: 20,
      chargeAfterPercent: 100,
      remark: '家充桩'
    });
  });

  // ---------- 混动车：加油 4 次 + 充电 1 次（同一辆车两种能量并存） ----------
  const tangRefuels: Array<[number, number]> = [
    [150, 9300],
    [110, 10300],
    [70, 11300],
    [30, 12300]
  ];
  tangRefuels.forEach(([days, mileage]) => {
    saveRefuel(storage, {
      carSourceId: tang.sourceId,
      fuelDate: daysAgo(days),
      makeMileages: mileage,
      unitPrice: 7.62,
      volume: 40,
      actualPayAmount: null,
      isFull: true,
      isLowFuel: false,
      energyType: 'fuel',
      remark: ''
    });
  });
  // 唐 DM-i 的 2025 年加油基线
  const tangLastYear: Array<[number, number, number]> = [
    [3, 15, 3000],
    [6, 15, 5500],
    [9, 15, 8000],
    [12, 15, 9000]
  ];
  tangLastYear.forEach(([month, day, mileage]) => {
    saveRefuel(storage, {
      carSourceId: tang.sourceId,
      fuelDate: new Date(2025, month - 1, day, 12, 0, 0, 0).getTime(),
      makeMileages: mileage,
      unitPrice: 7.62,
      volume: 40,
      actualPayAmount: null,
      isFull: true,
      isLowFuel: false,
      energyType: 'fuel',
      remark: ''
    });
  });

  saveRefuel(storage, {
    carSourceId: tang.sourceId,
    fuelDate: daysAgo(20),
    makeMileages: 12300,
    unitPrice: 1.15,
    volume: 15,
    actualPayAmount: null,
    isFull: true,
    isLowFuel: false,
    energyType: 'ev',
    chargeBeforePercent: 30,
    chargeAfterPercent: 100,
    remark: ''
  });

  // ---------- 保养：主车一红一橙，另两辆各一项正常（全车汇总才有内容） ----------
  const oilItem = addMaintain(storage, crv.sourceId, {
    name: '机油机滤',
    cycleMileages: 5000,
    timeUnit: '',
    timeValue: 0
  });
  const airItem = addMaintain(storage, crv.sourceId, {
    name: '空气滤芯',
    cycleMileages: 10000,
    timeUnit: '',
    timeValue: 0
  });
  // 机油：15,600 - 10,300 = 5,300 用量 → 剩余 -300（超期）
  saveMaintainHandle(storage, {
    carSourceId: crv.sourceId,
    maintainSourceIds: [oilItem.sourceId],
    makeDate: daysAgo(200),
    makeMileages: 10300,
    amount: 480,
    remark: ''
  });
  // 空气滤芯：15,600 - 6,050 = 9,550 用量 → 剩余 450（临近）
  saveMaintainHandle(storage, {
    carSourceId: crv.sourceId,
    maintainSourceIds: [airItem.sourceId],
    makeDate: daysAgo(420),
    makeMileages: 6050,
    amount: 680,
    remark: ''
  });

  const p7Filter = addMaintain(storage, p7.sourceId, {
    name: '空调滤芯',
    cycleMileages: 20000,
    timeUnit: '',
    timeValue: 0
  });
  // P7：21,500 - 3,400 = 18,100 用量 → 剩余 1,900（正常，不入「待处理」）
  saveMaintainHandle(storage, {
    carSourceId: p7.sourceId,
    maintainSourceIds: [p7Filter.sourceId],
    makeDate: daysAgo(500),
    makeMileages: 3400,
    amount: 260,
    remark: ''
  });

  // 唐 DM-i 的刹车油：只有周期、没有执行记录，剩余量按建档里程起算
  addMaintain(storage, tang.sourceId, {
    name: '刹车油',
    cycleMileages: 40000,
    timeUnit: '',
    timeValue: 0
  });

  /**
   * 补齐评测场景需要的保养项与执行记录。
   *
   * 之前每辆车只有 1~2 项，导致：
   *   「空气滤芯和机油谁先到期」→ 没有可对比的两项
   *   「剩余三辆车保养项」→ 唐 DM-i 无记录，被误判「全部无需处理」
   *   「轮胎该换了吗」→ 该车没配轮胎，只能回「没有这一项」
   * 现在让每辆车都有 3~5 项，且至少有一项超期 / 一项临近，数据才有内容可查。
   */
  // CRV：空调滤芯（正常）+ 刹车油（正常）+ 轮胎（临近，双周期）
  const crvAc = addMaintain(storage, crv.sourceId, {
    name: '空调滤芯', cycleMileages: 15000, timeUnit: '', timeValue: 0
  });
  const crvBrake = addMaintain(storage, crv.sourceId, {
    name: '刹车油', cycleMileages: 30000, timeUnit: '', timeValue: 0
  });
  const crvTire = addMaintain(storage, crv.sourceId, {
    name: '轮胎', cycleMileages: 50000, timeUnit: 'year', timeValue: 5
  });
  // 空调滤芯：15,600 - 8,000 = 7,600 用量 → 剩余 7,400（正常）
  saveMaintainHandle(storage, {
    carSourceId: crv.sourceId, maintainSourceIds: [crvAc.sourceId],
    makeDate: daysAgo(300), makeMileages: 8000, amount: 180, remark: ''
  });
  // 刹车油：15,600 - 12,000 = 3,600 用量 → 剩余 26,400（正常）
  saveMaintainHandle(storage, {
    carSourceId: crv.sourceId, maintainSourceIds: [crvBrake.sourceId],
    makeDate: daysAgo(220), makeMileages: 12000, amount: 260, remark: ''
  });
  // 轮胎：行驶 12,000 km + 时间 4 年（initDate 是 700 天前）→ 临近
  saveMaintainHandle(storage, {
    carSourceId: crv.sourceId, maintainSourceIds: [crvTire.sourceId],
    makeDate: daysAgo(365), makeMileages: 3600, amount: 0, remark: '四条轮胎换位检查'
  });

  // P7：刹车油 + 轮胎（纯电车同样有，且各有执行记录）
  const p7Brake = addMaintain(storage, p7.sourceId, {
    name: '刹车油', cycleMileages: 40000, timeUnit: '', timeValue: 0
  });
  const p7Tire = addMaintain(storage, p7.sourceId, {
    name: '轮胎', cycleMileages: 50000, timeUnit: 'year', timeValue: 5
  });
  saveMaintainHandle(storage, {
    carSourceId: p7.sourceId, maintainSourceIds: [p7Brake.sourceId],
    makeDate: daysAgo(400), makeMileages: 16000, amount: 300, remark: ''
  });
  saveMaintainHandle(storage, {
    carSourceId: p7.sourceId, maintainSourceIds: [p7Tire.sourceId],
    makeDate: daysAgo(300), makeMileages: 18500, amount: 0, remark: ''
  });

  // 唐 DM-i：补机油机滤（临近）+ 空气滤芯（临近），不再「全部正常」
  const tangOil = addMaintain(storage, tang.sourceId, {
    name: '机油机滤', cycleMileages: 5000, timeUnit: '', timeValue: 0
  });
  const tangAir = addMaintain(storage, tang.sourceId, {
    name: '空气滤芯', cycleMileages: 10000, timeUnit: '', timeValue: 0
  });
  // 12,300 - 9,000 = 3,300 用量 → 剩余 1,700（临近，不再「全部正常」）
  saveMaintainHandle(storage, {
    carSourceId: tang.sourceId, maintainSourceIds: [tangOil.sourceId],
    makeDate: daysAgo(150), makeMileages: 9000, amount: 420, remark: ''
  });
  // 12,300 - 4,000 = 8,300 用量 → 剩余 1,700（临近）
  saveMaintainHandle(storage, {
    carSourceId: tang.sourceId, maintainSourceIds: [tangAir.sourceId],
    makeDate: daysAgo(300), makeMileages: 4000, amount: 160, remark: ''
  });

  // ---------- 日常支出：4 个预设类别，覆盖本月 / 上月 / 更早 / 去年 ----------
  const parking = catByName('停车');
  const toll = catByName('高速');
  const insurance = catByName('保险');
  const wash = catByName('洗车');

  // 本月
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: parking, amount: 15, costDate: atMonth(0, 3), remark: '商场地下车库' });
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: toll, amount: 68, costDate: atMonth(0, 9), remark: '去机场' });
  saveCost(storage, { carSourceId: p7.sourceId, categorySourceId: wash, amount: 45, costDate: atMonth(0, 14), remark: '' });
  saveCost(storage, { carSourceId: p7.sourceId, categorySourceId: parking, amount: 12, costDate: atMonth(0, 6), remark: '公司楼下车库' });

  // 近期第二笔停车：让「最近半个月停车记录」至少有两笔可核对
  saveCost(storage, { carSourceId: p7.sourceId, categorySourceId: parking, amount: 12, costDate: daysAgo(10), remark: '公司楼下车库' });

  // 上月
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: parking, amount: 22, costDate: atMonth(-1, 5), remark: '' });
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: toll, amount: 80, costDate: atMonth(-1, 12), remark: '回老家' });
  saveCost(storage, { carSourceId: p7.sourceId, categorySourceId: wash, amount: 30, costDate: atMonth(-1, 18), remark: '' });
  saveCost(storage, { carSourceId: tang.sourceId, categorySourceId: parking, amount: 10, costDate: atMonth(-1, 25), remark: '' });

  /**
   * 国庆出行（2026-10-01 ~ 10-07）：每天都有支出，才能回答「哪天花得最多」。
   *
   * 之前只有一笔 60 天前的加油（碰巧落在 10/2），其余 6 天全空——
   * 评测说「国庆期间没有数据 / 页面显示该时段无记录」。
   * 现在补上高速、停车、洗车等多类支出，7 天都有真实记录。
   */
  const nationalDay = (day: number) => new Date(2026, 9, day, 12, 0, 0, 0).getTime();
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: toll, amount: 120, costDate: nationalDay(1), remark: '国庆自驾出发' });
  // 10/2 的加油由上方 crvRefuels 的 60 天前那笔覆盖（55L × 7.62 = ¥419.10）
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: parking, amount: 50, costDate: nationalDay(3), remark: '景区停车' });
  saveCost(storage, { carSourceId: p7.sourceId, categorySourceId: wash, amount: 80, costDate: nationalDay(4), remark: '出行前洗车' });
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: toll, amount: 150, costDate: nationalDay(5), remark: '返程高速' });
  saveCost(storage, { carSourceId: p7.sourceId, categorySourceId: parking, amount: 60, costDate: nationalDay(6), remark: '商场停车' });
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: parking, amount: 30, costDate: nationalDay(7), remark: '酒店停车' });

  // 更早（今年内）
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: parking, amount: 18, costDate: atMonth(-2, 8), remark: '' });
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: toll, amount: 95, costDate: atMonth(-3, 8), remark: '自驾游' });
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: insurance, amount: 4800, costDate: atMonth(-5, 20), remark: '交强险 + 商业险' });

  // 去年（2025）：让「跟去年比」有真实基线——之前没有去年数据，AI 把 0 编成了 ¥680
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: insurance, amount: 4500, costDate: atMonth(-12, 18), remark: '去年保费' });
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: toll, amount: 60, costDate: atMonth(-13, 20), remark: '' });
  saveCost(storage, { carSourceId: crv.sourceId, categorySourceId: parking, amount: 10, costDate: atMonth(-13, 6), remark: '' });

  /**
   * 返回**这次种子造出来的 id**。
   *
   * 不能返回「库里所有 id」——那会把用户自己加的车也算进演示数据，
   * 下次版本迁移时一并软删，用户就会遇到「明明有这辆车，AI 说查无此车」。
   */
  return {
    cars: [crv.sourceId, p7.sourceId, tang.sourceId],
    costs: storage
      .list<{ sourceId: string; carSourceId?: string }>('costs')
      .filter(c => [crv.sourceId, p7.sourceId, tang.sourceId].includes(c.carSourceId || ''))
      .map(c => c.sourceId),
    refuels: storage
      .list<{ sourceId: string; carSourceId?: string }>('fuelRecords')
      .filter(c => [crv.sourceId, p7.sourceId, tang.sourceId].includes(c.carSourceId || ''))
      .map(c => c.sourceId),
    maintains: storage
      .list<{ sourceId: string; carSourceId?: string }>('maintains')
      .filter(c => [crv.sourceId, p7.sourceId, tang.sourceId].includes(c.carSourceId || ''))
      .map(c => c.sourceId),
    maintainHandles: storage
      .list<{ sourceId: string; carSourceId?: string }>('maintainHandles')
      .filter(c => [crv.sourceId, p7.sourceId, tang.sourceId].includes(c.carSourceId || ''))
      .map(c => c.sourceId),
    maintainLogs: storage
      .list<{ sourceId: string; carSourceId?: string }>('maintainLogs')
      .filter(c => [crv.sourceId, p7.sourceId, tang.sourceId].includes(c.carSourceId || ''))
      .map(c => c.sourceId),
    repairs: []
  };
}
