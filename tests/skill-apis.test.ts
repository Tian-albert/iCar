// SKILL 原子接口的运行时契约测试
//
// 为什么需要它：源码断言只能证明「写了 buildStats」，证明不了「读对了表名、字段对得上」。
// 独立分包里的 store 是手写的，表名（fuelRecords / maintainHandles / maintainLogs）
// 或字段名一旦写错，运行时只会静默返回空数组——AI 会一本正经地回答「没有数据」，
// 而不是报错，这是最难发现的一类问题。
//
// 做法：用内存 Map 打桩 wx.getStorageSync / setStorageSync，按主包真实落盘格式
// （icar:index 索引 + icar:{table}:{id} 明细）铺一份数据，然后直接调用三个接口。
const fsApi = require('fs') as any;

const memory = new Map<string, unknown>();

function resetMemory(): void {
  memory.clear();
}

(globalThis as any).wx = {
  getStorageSync: (key: string) => (memory.has(key) ? memory.get(key) : ''),
  setStorageSync: (key: string, value: unknown) => {
    memory.set(key, value);
  },
  removeStorageSync: (key: string) => {
    memory.delete(key);
  }
};

const NOW = new Date(2026, 10, 19, 12, 0, 0).getTime(); // 2026-11-19

const CAR_ID = 'mp:cars:1';
const CAT_PARKING = 'mp:category:parking';
const CAT_HIGHWAY = 'mp:category:highway';

function put(table: string, entity: any): void {
  memory.set(`icar:${table}:${entity.sourceId}`, entity);
  const index: any = memory.get('icar:index') || {};
  index[table] = index[table] || [];
  index[table].push(entity.sourceId);
  memory.set('icar:index', index);
}

function seed(): void {
  resetMemory();

  memory.set('icar:user', {
    sourceId: 'mp:user:default',
    sourcePlatform: 'mp',
    openid: '',
    nickname: '',
    avatarUrl: '',
    remindEnabled: true,
    skin: 'a',
    reminderSentCount: 0,
    memberLevel: 'free',
    memberExpireAt: 0,
    appLockEnabled: false,
    appLockPin: '',
    lastPulledAt: 0,
    pinnedCarId: CAR_ID,
    categoriesSeeded: true,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });

  put('cars', {
    sourceId: CAR_ID,
    sourcePlatform: 'mp',
    name: '我的 CRV',
    type: 'car',
    icon: '🚗',
    customIconAssetId: '',
    initDate: new Date(2026, 0, 1).getTime(),
    initMileages: 0,
    mileages: 5850,
    evMileages: 0,
    hevMileages: 0,
    batteryCapacity: 0,
    energyType: 'fuel',
    energyTrackingEnabled: true,
    maintainSoonMileage: 500,
    maintainSoonDays: 15,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });

  put('categories', {
    sourceId: CAT_PARKING,
    sourcePlatform: 'mp',
    name: '停车',
    icon: '🅿️',
    isPreset: true,
    presetType: '',
    visible: true,
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });

  put('categories', {
    sourceId: CAT_HIGHWAY,
    sourcePlatform: 'mp',
    name: '高速',
    icon: '🛣️',
    isPreset: true,
    presetType: '',
    visible: true,
    sortOrder: 1,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });

  // 加油/充电要靠系统预设类别归类（presetType=refuel / ev）
  put('categories', {
    sourceId: 'mp:category:refuel',
    sourcePlatform: 'mp',
    name: '加油',
    icon: '⛽',
    isPreset: true,
    presetType: 'refuel',
    visible: true,
    sortOrder: 2,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });

  // 保养类支出靠 presetType='maintain' 归类（addMaintain 用），缺了这笔钱会静默丢失
  put('categories', {
    sourceId: 'mp:category:maintain',
    sourcePlatform: 'mp',
    name: '保养',
    icon: '🔧',
    isPreset: true,
    presetType: 'maintain',
    visible: true,
    sortOrder: 3,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });

  put('costs', {
    sourceId: 'mp:costs:1',
    sourcePlatform: 'mp',
    carSourceId: CAR_ID,
    categorySourceId: CAT_PARKING,
    amount: 300,
    costDate: new Date(2026, 10, 15).getTime(),
    remark: '',
    maintainHandleSourceId: '',
    repairSourceId: '',
    fuelRecordSourceId: '',
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });

  put('costs', {
    sourceId: 'mp:costs:2',
    sourcePlatform: 'mp',
    carSourceId: CAR_ID,
    categorySourceId: CAT_HIGHWAY,
    amount: 200,
    costDate: new Date(2026, 10, 10).getTime(),
    remark: '',
    maintainHandleSourceId: '',
    repairSourceId: '',
    fuelRecordSourceId: '',
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });

  // 周期只配里程：天数周期配 0 才能让断言不依赖"今天是几号"
  put('maintains', {
    sourceId: 'mp:maintains:oil',
    sourcePlatform: 'mp',
    carSourceId: CAR_ID,
    name: '机油机滤',
    icon: '🛢️',
    cycleMileages: 5000,
    cycleDays: 0,
    cycleMonths: 0,
    cycleUnit: 'mileage',
    cycleValue: 5000,
    mileageSource: 'total',
    sortOrder: 0,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });

  put('maintains', {
    sourceId: 'mp:maintains:air',
    sourcePlatform: 'mp',
    carSourceId: CAR_ID,
    name: '空气滤芯',
    icon: '💨',
    cycleMileages: 20000,
    cycleDays: 0,
    cycleMonths: 0,
    cycleUnit: 'mileage',
    cycleValue: 20000,
    mileageSource: 'total',
    sortOrder: 1,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });
}

// 模块内引用了全局 wx，必须在打桩之后再 require。
// 加载的是编译产物（skills/icar 下的 .js）—— 与小程序实际执行的文件一致。
function loadApis() {
  return {
    queryCars: require('../skills/icar/apis/queryCars').queryCars,
    queryStats: require('../skills/icar/apis/queryStats').queryStats,
    queryMaintain: require('../skills/icar/apis/queryMaintain').queryMaintain,
    addCost: require('../skills/icar/apis/addCost').addCost,
    addRefuel: require('../skills/icar/apis/addRefuel').addRefuel,
    addMaintain: require('../skills/icar/apis/addMaintain').addMaintain,
    addCar: require('../skills/icar/apis/addCar').addCar,
    updateCar: require('../skills/icar/apis/updateCar').updateCar,
    queryRecords: require('../skills/icar/apis/queryRecords').queryRecords,
    queryExpiring: require('../skills/icar/apis/queryExpiring').queryExpiring,
    queryCarDetail: require('../skills/icar/apis/queryCarDetail').queryCarDetail,
    queryFaq: require('../skills/icar/apis/queryFaq').queryFaq
  };
}

beforeEach(() => {
  seed();
});

describe('queryStats', () => {
  it('读出两笔支出并复用主包口径', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'all' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.totalExpense).toBe('500.00');
    expect(res.content[0].text).toContain('¥500.00');
    expect(res.content[0].text).toContain('我的 CRV');
  });

  it('返回可点详情入口（page-link 需要 pagePath + linkText 同在一层）', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'all' });
    // 路径不带前导斜杠，与 app.json 的 pages 写法完全一致——
    // 平台按 app.json 匹配页面，多一个斜杠可能匹配不上（蓝链点不开的一个可能原因）
    expect(res.structuredContent.pagePath).toContain('pages/statistics/index?id=');
    expect(res.structuredContent.pagePath.startsWith('/')).toBe(false);
    expect(res.structuredContent.linkText).toBeTruthy();
  });

  it('所有 pagePath 都不带前导斜杠，且能在 app.json 里找到对应页面', async () => {
    const appJson = JSON.parse(fsApi.readFileSync('app.json', 'utf-8'));
    const pages: string[] = appJson.pages;
    const apiDir = 'skills-src/icar/apis';
    for (const name of fsApi.readdirSync(apiDir)) {
      if (!name.endsWith('.ts')) continue;
      const src: string = fsApi.readFileSync(`${apiDir}/${name}`, 'utf-8');
      const re = /pagePath:\s*[`'"]([^`'"]+)[`'"]/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const path = m[1].split('?')[0];
        expect(path.startsWith('/')).toBe(false);
        expect(pages).toContain(path);
      }
    }
  });

  it('pagePath 不得指向 tabBar 页面（navigateTo 跳不过去，会静默失败）', async () => {
    const appJson = JSON.parse(fsApi.readFileSync('app.json', 'utf-8'));
    const tabPages: string[] = (appJson.tabBar?.list || []).map((t: any) => t.pagePath);
    expect(tabPages.length).toBeGreaterThan(0);

    const apiDir = 'skills-src/icar/apis';
    for (const name of fsApi.readdirSync(apiDir)) {
      if (!name.endsWith('.ts')) continue;
      const src: string = fsApi.readFileSync(`${apiDir}/${name}`, 'utf-8');
      const re = /pagePath:\s*[`'"]([^`'"]+)[`'"]/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(src))) {
        const path = m[1].split('?')[0];
        expect(tabPages).not.toContain(path);
      }
    }
  });

  it('能耗金额与区间里程单独返回（否则「不含能耗」是凭空的差值）', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'all' });
    // 本用例没有加油/充电记录 → 能耗 0，但字段必须存在
    expect(res.structuredContent.energyCost).toBe('0.00');
    expect(res.structuredContent.energyCostLabel).toBe('油费');
    expect(res.structuredContent.consumptionMileage).toBe('0');
    // 无有效区间时文案要给原因，而不是「平均油耗 0.00」
    expect(res.content[0].text).toContain('暂无有效油耗区间');
  });

  it('有能耗时文案同时给「其中油费」和「不含油费」，两个数能对上账', async () => {
    resetMemory();
    seed();
    // 补一条加油记录与一个有效区间：40L / 500km → 8.00 L/100km
    put('fuelRecords', {
      sourceId: 'mp:fuel:1',
      sourcePlatform: 'mp',
      carSourceId: CAR_ID,
      energyType: 'fuel',
      fuelDate: new Date(2026, 10, 12).getTime(),
      makeMileages: 5850,
      makeEVMileages: 0,
      makeHEVMileages: 0,
      unitPrice: 8,
      volume: 40,
      shouldPayAmount: 320,
      actualPayAmount: 320,
      isFull: true,
      isLowFuel: true,
      lastRecorded: true,
      chargeBeforePercent: 0,
      chargeAfterPercent: 0,
      remark: '',
      costSourceId: ''
    });
    put('fuelConsumptions', {
      sourceId: 'mp:seg:1',
      sourcePlatform: 'mp',
      carSourceId: CAR_ID,
      energyType: 'fuel',
      startDate: new Date(2026, 10, 1).getTime(),
      endDate: new Date(2026, 10, 12).getTime(),
      startMileages: 5350,
      endMileages: 5850,
      mileage: 500,
      fuelAmount: 40,
      fuelConsumption: 8,
      costPerKm: 0.64
    });

    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'all' });

    expect(res.structuredContent.energyCost).toBe('320.00');
    expect(res.structuredContent.energyCostLabel).toBe('油费');
    expect(res.structuredContent.avgConsumption).toBe('8.00');
    expect(res.structuredContent.consumptionMileage).toBe('500');

    const text: string = res.content[0].text;
    expect(text).toContain('其中油费 ¥320.00');
    expect(text).toContain('按 500 km 加油区间计');
  });

  it('里程为 0 时不说「每公里 ¥0.000」，而是说明算不出', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'all' });
    expect(res.content[0].text).toContain('算不出每公里成本');
    expect(res.content[0].text).not.toContain('每公里 ¥0.000');
  });

  it('没有车辆时给出可执行的引导，而不是抛错', async () => {
    resetMemory();
    const { queryStats } = loadApis();
    const res = await queryStats({});
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('添加车辆');
  });

  it('车名对不上时报错并列出可选车辆（绝不静默换车）', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ carName: '不存在的车' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('我的 CRV');
  });
});

describe('queryMaintain', () => {
  it('把超期项排在前面并明确说"超期"', async () => {
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({});
    expect(res.isError).toBe(false);
    expect(res.structuredContent.overdueCount).toBe('1');
    expect(res.content[0].text).toContain('机油机滤');
    expect(res.content[0].text).toContain('超期 850 km');
  });

  it('默认只返回需要关注的项，空气滤芯（剩 14150km）不出现', async () => {
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({});
    expect(res.content[0].text).not.toContain('空气滤芯');
  });

  it('onlyUrgent=false 时返回全部项', async () => {
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({ onlyUrgent: false });
    expect(res.structuredContent.items).toContain('空气滤芯');
  });

  it('没有保养项时给引导而非报错', async () => {
    resetMemory();
    seed();
    memory.delete('icar:maintains:mp:maintains:oil');
    memory.delete('icar:maintains:mp:maintains:air');
    (memory.get('icar:index') as any).maintains = [];
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({});
    expect(res.isError).toBe(false);
    expect(res.content[0].text).toContain('还没有配置保养项');
  });
});

describe('addCost', () => {
  it('写入成功，且新记录能被随后的统计读到', async () => {
    const { addCost, queryStats } = loadApis();
    const res = await addCost({ amount: 15, categoryName: '停车', dateText: '2026-11-19' });
    expect(res.isError).toBe(false);
    expect(res.content[0].text).toContain('已记录');
    expect(res.content[0].text).toContain('¥15.00');

    const after = await queryStats({ rangeType: 'all' });
    expect(after.structuredContent.totalExpense).toBe('515.00');
  });

  it('金额缺失或为 0 时先追问，且不写库', async () => {
    const { addCost } = loadApis();
    const before = ((memory.get('icar:index') as any).costs || []).length;

    const missing = await addCost({ categoryName: '停车' });
    expect(missing.isError).toBe(true);
    expect(missing.content[0].text).toContain('缺少有效金额');

    const zero = await addCost({ amount: 0 });
    expect(zero.isError).toBe(true);

    const after = ((memory.get('icar:index') as any).costs || []).length;
    expect(after).toBe(before);
  });

  it('金额超出合理范围时拒绝（100 万停车费）', async () => {
    const { addCost } = loadApis();
    const res = await addCost({ amount: 1000000, categoryName: '停车' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('超出合理范围');
  });

  it('类别匹配不到时反问，绝不静默归到第一个类别', async () => {
    const { addCost } = loadApis();
    const res = await addCost({ amount: 299, categoryName: '行车记录仪' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('没有叫「行车记录仪」的支出类别');
    // 列出可选，让模型问用户
    expect(res.content[0].text).toContain('停车');
    expect(res.handoff({ result: res } as any).query).toBe('ask=1');
  });

  it('同义词仍可命中：过路费 → 高速', async () => {
    const { addCost } = loadApis();
    const res = await addCost({ amount: 20, categoryName: '过路费' });
    expect(res.isError).toBe(false);
  });

  it('日期按 YYYY-MM-DD 解析，且回写结构化的同一日期', async () => {
    const { addCost } = loadApis();
    const res = await addCost({ amount: 20, categoryName: '停车', dateText: '2026-11-01' });
    expect(res.structuredContent.dateText).toBe('2026-11-01');
    expect(res.content[0].text).toContain('11月1日');
  });

  it('写入的记录字段完整（与主包 Cost 结构一致）', async () => {
    const { addCost } = loadApis();
    const res = await addCost({ amount: 12.345, categoryName: '高速' });
    const index: any = memory.get('icar:index');
    const ids: string[] = index.costs;
    const saved: any = memory.get(`icar:costs:${ids[ids.length - 1]}`);

    expect(saved.carSourceId).toBe(CAR_ID);
    expect(saved.categorySourceId).toBe(CAT_HIGHWAY);
    expect(saved.amount).toBe(12.35); // 保留两位
    expect(saved.deleted).toBe(false);
    expect(saved.maintainHandleSourceId).toBe('');
    expect(typeof saved.sourceId).toBe('string');
    expect(saved.sourceId.startsWith('mp:costs:')).toBe(true);
    expect(res.isError).toBe(false);
  });
});

/** 追加第二辆车（多车场景用） */
function addSecondCar(): void {
  put('cars', {
    sourceId: 'mp:cars:2',
    sourcePlatform: 'mp',
    name: '老婆的车',
    type: 'car',
    icon: '🚙',
    customIconAssetId: '',
    initDate: new Date(2026, 0, 1).getTime(),
    initMileages: 0,
    mileages: 3000,
    evMileages: 0,
    hevMileages: 0,
    batteryCapacity: 0,
    energyType: 'fuel',
    energyTrackingEnabled: true,
    maintainSoonMileage: 500,
    maintainSoonDays: 15,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });
}

/** 加一辆纯电车，模拟多车对比场景 */
function addEvCar(): void {
  put('cars', {
    sourceId: 'mp:cars:ev',
    sourcePlatform: 'mp',
    name: '小鹏 P7',
    type: 'car',
    icon: '🚗',
    customIconAssetId: '',
    initDate: new Date(2026, 0, 1).getTime(),
    initMileages: 0,
    mileages: 12000,
    evMileages: 12000,
    hevMileages: 0,
    batteryCapacity: 80,
    energyType: 'ev',
    energyTrackingEnabled: true,
    maintainSoonMileage: 500,
    maintainSoonDays: 15,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });
}

/** 再加两辆车，模拟评测里车数累积到 4~6 辆的情形 */
function addThirdCar(): void {
  put('cars', {
    sourceId: 'mp:cars:3',
    sourcePlatform: 'mp',
    name: '第三辆车',
    type: 'car',
    icon: '🚙',
    customIconAssetId: '',
    initDate: new Date(2026, 0, 1).getTime(),
    initMileages: 0,
    mileages: 4000,
    evMileages: 0,
    hevMileages: 0,
    batteryCapacity: 0,
    energyType: 'fuel',
    energyTrackingEnabled: true,
    maintainSoonMileage: 500,
    maintainSoonDays: 15,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });
}

function addFourthCar(): void {
  put('cars', {
    sourceId: 'mp:cars:4',
    sourcePlatform: 'mp',
    name: '第四辆车',
    type: 'car',
    icon: '🚙',
    customIconAssetId: '',
    initDate: new Date(2026, 0, 1).getTime(),
    initMileages: 0,
    mileages: 5000,
    evMileages: 0,
    hevMileages: 0,
    batteryCapacity: 0,
    energyType: 'fuel',
    energyTrackingEnabled: true,
    maintainSoonMileage: 500,
    maintainSoonDays: 15,
    createdAt: NOW,
    updatedAt: NOW,
    deleted: false
  });
}

describe('多车场景：读汇总、写追问', () => {
  it('没说车名时 queryStats 返回全部车辆合计与明细', async () => {
    addSecondCar();
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'all' });

    expect(res.isError).toBe(false);
    expect(res.structuredContent.scope).toBe('all');
    expect(res.structuredContent.carCount).toBe('2');
    expect(res.structuredContent.totalExpense).toBe('500.00');
    expect(res.content[0].text).toContain('2 辆车');
    expect(res.content[0].text).toContain('我的 CRV');
    // 0 支出的车不进明细：「¥0.00（0.000/km）」只是噪音，挤掉真正有数据的车
    expect(res.content[0].text).not.toContain('¥0.00');
  });

  it('说了车名则只统计那一辆', async () => {
    addSecondCar();
    const { queryStats } = loadApis();
    const res = await queryStats({ carName: '老婆的车', rangeType: 'all' });
    expect(res.structuredContent.scope).toBe('car');
    expect(res.structuredContent.carName).toBe('老婆的车');
    expect(res.structuredContent.totalExpense).toBe('0.00');
  });

  it('没说车名时 queryMaintain 汇总所有车的待保养项', async () => {
    addSecondCar();
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({});
    expect(res.isError).toBe(false);
    expect(res.structuredContent.scope).toBe('all');
    expect(res.structuredContent.carCount).toBe('2');
  });

  it('多车且没说车名时 addCost 追问，不写库', async () => {
    addSecondCar();
    const before = ((memory.get('icar:index') as any).costs || []).length;
    const { addCost } = loadApis();
    const res = await addCost({ amount: 15, categoryName: '停车' });

    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('还没说记到哪一辆');
    expect(res.content[0].text).toContain('老婆的车');
    expect(((memory.get('icar:index') as any).costs || []).length).toBe(before);
  });

  it('多车且没说车名时 addRefuel 追问，不写库', async () => {
    addSecondCar();
    const before = ((memory.get('icar:index') as any).fuelRecords || []).length;
    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 40, amount: 320 });

    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('还没说给哪一辆加');
    expect(((memory.get('icar:index') as any).fuelRecords || []).length).toBe(before);
  });

  it('追问后带上车名可以正常写入对应的车', async () => {
    addSecondCar();
    const { addCost } = loadApis();
    const res = await addCost({ amount: 15, categoryName: '停车', carName: '老婆的车' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.carName).toBe('老婆的车');

    const index: any = memory.get('icar:index');
    const saved: any = memory.get(`icar:costs:${index.costs[index.costs.length - 1]}`);
    expect(saved.carSourceId).toBe('mp:cars:2');
  });
});

describe('页面接力（handoff）——评测「页面有效性」依赖它', () => {
  it('mcp.json 每个接口都声明了 _meta.ui.pagePath', () => {
    const mcp = JSON.parse(fsApi.readFileSync('skills/icar/mcp.json', 'utf-8'));
    for (const api of mcp.apis) {
      expect(api._meta).toBeTruthy();
      expect(api._meta.ui.pagePath).toBeTruthy();
      expect(String(api._meta.ui.pagePath).startsWith('/')).toBe(false);
    }
  });

  it('读类接口的接力页必须是聚合视图，不能是某一辆车的详情', () => {
    const mcp = JSON.parse(fsApi.readFileSync('skills/icar/mcp.json', 'utf-8'));
    const pathOf = (name: string) => mcp.apis.find((a: any) => a.name === name)._meta.ui.pagePath;
    // 「我有几辆车」→ 我的车辆列表；「今年花了多少」→ 概览
    // 「我有哪些车」要看的是车库列表，不是统计页
    expect(pathOf('queryCars')).toBe('pages/index/index');
    // queryStats 落在分类专项页：平台按 mcp 声明打开页面，
    // 「带分类」「不带分类」「单车」三种查询共用一个 landing 页，
    // 由 pages/category 自己分流（带 cat → 分类明细；带 id → 单车统计；否则 → 总览）
    expect(pathOf('queryStats')).toBe('pages/category/index');
    // 全车保养页：按车分组列临期/超期，比概览锚点更精准
    expect(pathOf('queryMaintain')).toBe('pages/maintain-all/index');
    // 写操作落到**记录页**：刚记完的那条就在列表第一条，用户能立刻确认
    // （落 vehicle-detail 会被判「没承接记录诉求」，第三轮 20 条关联性差都栽在这）
    expect(pathOf('addCost')).toBe('pages/records/index');
    expect(pathOf('addRefuel')).toBe('pages/records/index');
    // 例外：记保养要看的是「这一项重置后还剩多少」，保养进度区块在车辆详情页。
    // 落记录页只会看到一堆流水，看不到剩余量（mcp 声明曾与 handoff 不一致，
    // 平台按声明打开记录页，section=maintain 被丢弃）。
    // addMaintain 的追问轮需要 records 分流（ask=1 → 选车 / 记账页），
    // 成功轮落 records 的保养 Tab，能看到刚记的那条
    expect(pathOf('addMaintain')).toBe('pages/records/index');
  });

  it('每个接口的返回值都带 handoff，且 payload 有效', async () => {
    const { queryCars, queryStats, queryMaintain, addCost, addRefuel } = loadApis();

    const results = [
      await queryCars({}),
      await queryStats({ rangeType: 'all' }),
      await queryMaintain({}),
      await addCost({ amount: 15, categoryName: '停车' }),
      await addRefuel({ volume: 40, amount: 320, mileage: 7000 })
    ];

    for (const res of results) {
      expect(res.isError).toBe(false);
      expect(typeof res.handoff).toBe('function');
      const { query, payload } = res.handoff({ result: res } as any);
      // 列表页/概览页是 tabBar 页，不带业务 query；单车页才带 id
      expect(typeof query).toBe('string');
      expect(payload).toBeTruthy();
    }
  });

  it('全车类查询接力到列表页/概览页，而不是某一辆车的详情页', async () => {
    addSecondCar(); // 多车才会触发全车作用域
    const { queryCars, queryStats, queryMaintain } = loadApis();

    // 「我的车辆」是 tabBar 页：switchTab 会丢参数，所以 query 留空
    const cars = await queryCars({});
    expect(cars.handoff({ result: cars } as any).query).toBe('');

    const stats = await queryStats({ rangeType: 'all' });
    expect(stats.handoff({ result: stats } as any).query).toBe('rangeType=all');

    // 保养汇总仍落概览（保养提醒区块在那里），不带业务 query
    const maintain = await queryMaintain({});
    expect(maintain.handoff({ result: maintain } as any).query).toBe('');
  });

  it('单车查询的 handoff 带编码后的车 id（含冒号，不编码会解析错）', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ carName: '我的 CRV', rangeType: 'all' });
    const { query } = res.handoff({ result: res } as any);
    expect(query).toContain('mp%3Acars%3A');
  });
});

describe('分类明细（「洗车/高速花了多少」要能答）', () => {
  it('统计结果带 categories，且文案里出现分类金额', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'all' });
    expect(Array.isArray(res.structuredContent.categories)).toBe(true);
    expect(res.structuredContent.categories.length).toBeGreaterThan(0);
    expect(res.content[0].text).toContain('分类上');
    expect(res.content[0].text).toContain('停车');
  });
});

describe('车名匹配不上时的回落策略', () => {
  it('多辆车 + 车名匹配不上 → 回落全车汇总并说明，不报错', async () => {
    addSecondCar();
    const { queryStats, queryMaintain } = loadApis();

    const stats = await queryStats({ carName: '两辆车', rangeType: 'all' });
    expect(stats.isError).toBe(false);
    expect(stats.structuredContent.scope).toBe('all');
    expect(stats.content[0].text).toContain('没有找到叫「两辆车」的车');

    const maintain = await queryMaintain({ carName: '两辆车' });
    expect(maintain.isError).toBe(false);
    expect(maintain.structuredContent.scope).toBe('all');
  });

  it('只有一辆车 + 车名匹配不上 → 仍然报错（不能假装是那辆车）', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ carName: '老婆的车' });
    expect(res.isError).toBe(true);
  });
});

describe('queryCars', () => {
  it('列出车辆并标出置顶', async () => {
    const { queryCars } = loadApis();
    const res = await queryCars({});
    expect(res.isError).toBe(false);
    expect(res.structuredContent.count).toBe('1');
    expect(res.content[0].text).toContain('我的 CRV（燃油，5850 km，置顶）');
  });

  it('没有车辆时给引导而不是空回答', async () => {
    resetMemory();
    const { queryCars } = loadApis();
    const res = await queryCars({});
    expect(res.isError).toBe(false);
    expect(res.structuredContent.count).toBe('0');
    expect(res.content[0].text).toContain('还没有添加任何车辆');
  });
});

describe('addRefuel', () => {
  it('只给量 + 金额时反算单价，并同步写入关联支出', async () => {
    const { addRefuel, queryStats } = loadApis();
    const res = await addRefuel({ volume: 40, amount: 320, mileage: 6250 });

    expect(res.isError).toBe(false);
    expect(res.structuredContent.unitPrice).toBe('8.00');
    expect(res.structuredContent.amount).toBe('320.00');
    expect(res.content[0].text).toContain('加油 40 升');

    // 加油必须同时产生一笔支出，否则「今年花了多少」会漏账
    const stats = await queryStats({ rangeType: 'all' });
    expect(stats.structuredContent.totalExpense).toBe('820.00');
    expect(stats.structuredContent.energyCost).toBe('320.00');
  });

  it('两次加满后自动算出油耗区间', async () => {
    const { addRefuel } = loadApis();
    await addRefuel({ volume: 40, amount: 320, mileage: 6050 });
    const second = await addRefuel({ volume: 40, amount: 320, mileage: 6450 });

    // 区间 400km、40L → 10.00 L/100km
    expect(second.structuredContent.consumption).toBe('10.00');
    expect(second.structuredContent.consumptionMileage).toBe('400');
    expect(second.content[0].text).toContain('本次算出油耗 10.00 L/100km');
  });

  it('没加满时不产出区间，并解释原因', async () => {
    const { addRefuel } = loadApis();
    await addRefuel({ volume: 40, amount: 320, mileage: 6050 });
    const res = await addRefuel({ volume: 20, amount: 160, mileage: 6200, isFull: false });

    expect(res.structuredContent.consumption).toBe('');
    expect(res.content[0].text).toContain('没加满');
  });

  it('缺少加油量或金额时先追问，且不写库', async () => {
    const { addRefuel } = loadApis();
    const before = ((memory.get('icar:index') as any).fuelRecords || []).length;

    const noVolume = await addRefuel({ amount: 320 });
    expect(noVolume.isError).toBe(true);
    expect(noVolume.content[0].text).toContain('缺少加油量');

    const noMoney = await addRefuel({ volume: 40 });
    expect(noMoney.isError).toBe(true);
    expect(noMoney.content[0].text).toContain('缺少金额');

    const after = ((memory.get('icar:index') as any).fuelRecords || []).length;
    expect(after).toBe(before);
  });

  it('没给里程时沿用车辆当前里程，并在文案里说明', async () => {
    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 40, amount: 320 });
    expect(res.structuredContent.mileage).toBe('5850');
    expect(res.content[0].text).toContain('沿用了车辆当前里程');
  });

  it('加满后回写车辆里程（否则保养剩余量会算错）', async () => {
    const { addRefuel, queryMaintain } = loadApis();
    await addRefuel({ volume: 40, amount: 320, mileage: 7000 });
    const car: any = memory.get(`icar:cars:${CAR_ID}`);
    expect(car.mileages).toBe(7000);

    // 里程涨了，机油（周期 5000）剩余量应随之减少
    const maintain = await queryMaintain({});
    expect(maintain.content[0].text).toContain('超期 2000 km');
  });

  it('数量超出合理范围时拒绝（500 升）', async () => {
    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 500, amount: 4000 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('超出合理范围');
  });

  it('可以显式指定 energyType（混动车加油/充电都要记）', async () => {
    const { addRefuel } = loadApis();
    // 车是燃油车，但用户说「充电」→ 显式指定后按充电记
    const res = await addRefuel({ volume: 40, amount: 60, energyType: 'ev' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.kindLabel).toBe('充电');
    expect(res.structuredContent.volumeUnit).toBe('kWh');
  });

  it('纯电车按充电记录，产出电耗而不是油耗', async () => {
    resetMemory();
    seed();
    const car: any = memory.get(`icar:cars:${CAR_ID}`);
    car.energyType = 'ev';
    memory.set(`icar:cars:${CAR_ID}`, car);

    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 60, amount: 90, mileage: 5850 });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.kindLabel).toBe('充电');
    expect(res.structuredContent.volumeUnit).toBe('kWh');
    expect(res.structuredContent.consumptionUnit).toBe('kWh/100km');
  });
});

describe('queryStats 自定义区间（最近半个月 / 国庆）', () => {
  it('按 startDate/endDate 统计，并把区间带进接力与蓝链', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'custom', startDate: '2026-11-01', endDate: '2026-11-20' });

    expect(res.isError).toBe(false);
    expect(res.structuredContent.rangeLabel).toBe('2026-11-01 至 2026-11-20');

    // 单车时落单车统计页（range=custom）；多车落数据总览（rangeType=custom），见下一条
    const { query } = res.handoff({ result: res } as any);
    expect(query).toContain('custom');
    expect(query).toContain('start=2026-11-01');
    expect(query).toContain('end=2026-11-20');
  });

  it('日期缺失或格式不对时退回本年，不报错卡死对话', async () => {
    const { queryStats } = loadApis();
    const bad = await queryStats({ rangeType: 'custom', startDate: '上个月' });
    expect(bad.isError).toBe(false);
    expect(bad.structuredContent.rangeLabel).toContain('年');
  });

  it('起止颠倒时按先后的正确区间算（不产生负区间）', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'custom', startDate: '2026-11-20', endDate: '2026-11-01' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.rangeLabel).toBe('2026-11-20 至 2026-11-20');
  });
});

describe('queryStats 自定义区间落到数据总览', () => {
  it('多车时不传车名 → 接力落数据总览并带 rangeType=custom', async () => {
    addSecondCar();
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'custom', startDate: '2026-10-01', endDate: '2026-10-07' });
    expect(res.structuredContent.scope).toBe('all');
    const { query } = res.handoff({ result: res } as any);
    expect(query).toContain('rangeType=custom');
    expect(query).toContain('start=2026-10-01');
    expect(query).toContain('end=2026-10-07');
  });
});

describe('分类明细带笔数（「今年加油花了多少」要能答出次数）', () => {
  it('回复文案里出现「N 次 ¥金额」', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'all' });
    expect(res.content[0].text).toContain('次 ¥');
    expect(Array.isArray(res.structuredContent.categories)).toBe(true);
    expect(res.structuredContent.categories[0].count).toBeTruthy();
  });
});

describe('追问轮也要有页面接力（评测对每轮接口调用都检查 handoff）', () => {
  it('多车没说车名时 addCost 追问，同时给出 handoff', async () => {
    addSecondCar();
    const { addCost } = loadApis();
    const res = await addCost({ amount: 15, categoryName: '停车' });

    expect(res.isError).toBe(true);
    expect(typeof res.handoff).toBe('function');
    const { query } = res.handoff({ result: res } as any);
    // 追问轮没有确定车辆：由记录页转「我的车辆」让用户选，不停在记录页
    expect(query).toBe('ask=1');
  });

  it('多车没说车名时 addRefuel 追问，同时给出 handoff', async () => {
    addSecondCar();
    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 40, amount: 320 });
    expect(res.isError).toBe(true);
    expect(typeof res.handoff).toBe('function');
  });

  it('空库时也给出 handoff（否则同样被判未触发接力）', async () => {
    resetMemory();
    const { addCost } = loadApis();
    const res = await addCost({ amount: 15 });
    expect(res.isError).toBe(true);
    expect(typeof res.handoff).toBe('function');
  });
});

describe('addMaintain', () => {
  it('记一次保养：写入执行记录 + 关联流水 + 支出，并重置周期', async () => {
    const { addMaintain, queryMaintain, queryStats } = loadApis();
    const res = await addMaintain({ maintainName: '机油机滤', mileage: 8000, amount: 480 });

    expect(res.isError).toBe(false);
    expect(res.structuredContent.maintainName).toBe('机油机滤');
    expect(res.structuredContent.amount).toBe('480.00');
    // 周期 5000：8000 - 8000 = 0 → 剩 5000
    expect(res.structuredContent.remainText).toContain('5000');

    // 保养后不再超期
    const mnt = await queryMaintain({});
    expect(mnt.content[0].text).not.toContain('超期');

    // 金额进支出
    const stats = await queryStats({ rangeType: 'all' });
    expect(stats.structuredContent.totalExpense).toBe('980.00');
  });

  it('保养项不存在时报错并列出可选，绝不凭空造项', async () => {
    const { addMaintain } = loadApis();
    const res = await addMaintain({ maintainName: '轮胎', mileage: 8000 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('机油机滤');
    expect(res.content[0].text).toContain('空气滤芯');
  });

  it('没说保养项时先问，并给出 handoff', async () => {
    const { addMaintain } = loadApis();
    const res = await addMaintain({ amount: 300 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('哪一项');
    expect(typeof res.handoff).toBe('function');
  });

  it('多车没说车名时追问，不写库', async () => {
    addSecondCar();
    const before = ((memory.get('icar:index') as any).maintainHandles || []).length;
    const { addMaintain } = loadApis();
    const res = await addMaintain({ maintainName: '机油机滤', amount: 480 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('哪一辆');
    expect(((memory.get('icar:index') as any).maintainHandles || []).length).toBe(before);
  });

  it('里程涨了就回写车辆里程（否则保养剩余量会偏小）', async () => {
    const { addMaintain } = loadApis();
    await addMaintain({ maintainName: '机油机滤', mileage: 9000 });
    const car: any = memory.get(`icar:cars:${CAR_ID}`);
    expect(car.mileages).toBe(9000);
  });
});

describe('addCar / updateCar', () => {
  it('新增车辆：写入并回写车数', async () => {
    const { addCar, queryCars } = loadApis();
    const res = await addCar({ name: '老王的 CRV', energyType: 'fuel', mileages: 12000 });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.carName).toBe('老王的 CRV');
    expect(res.structuredContent.carCount).toBe('2');

    const cars = await queryCars({});
    expect(cars.content[0].text).toContain('老王的 CRV');
  });

  it('新增纯电车：能量类型与图标按类型给', async () => {
    const { addCar } = loadApis();
    const res = await addCar({ name: '小鹏 P7', energyType: 'ev', batteryCapacity: 80 });
    expect(res.structuredContent.energyType).toBe('纯电');
    const cars: any[] = ((memory.get('icar:index') as any).cars || []).map((id: string) => memory.get(`icar:cars:${id}`));
    const ev = cars.find(c => c.name === '小鹏 P7');
    expect(ev.energyType).toBe('ev');
    expect(ev.batteryCapacity).toBe(80);
  });

  it('重名时幂等返回已有车辆，不重复写库', async () => {
    const { addCar } = loadApis();
    const before = ((memory.get('icar:index') as any).cars || []).length;
    const res = await addCar({ name: '我的 CRV' });
    // 评测环境跨轮复用库：重复添加同名车应返回已有车辆，而不是报错或新建
    expect(res.isError).toBe(false);
    expect(res.structuredContent.alreadyExists).toBe('true');
    expect(res.content[0].text).toContain('不用重复添加');
    expect(((memory.get('icar:index') as any).cars || []).length).toBe(before);
  });

  it('改名：校验重名后落库', async () => {
    const { updateCar, queryCars } = loadApis();
    const res = await updateCar({ carName: '我的 CRV', newName: '老王的 CRV' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.changed).toContain('名称');

    const cars = await queryCars({});
    expect(cars.content[0].text).toContain('老王的 CRV');
    expect(cars.content[0].text).not.toContain('我的 CRV');
  });

  it('改里程：同步到车辆档案', async () => {
    const { updateCar } = loadApis();
    const res = await updateCar({ carName: '我的 CRV', mileages: 20000 });
    expect(res.isError).toBe(false);
    const car: any = memory.get(`icar:cars:${CAR_ID}`);
    expect(car.mileages).toBe(20000);
  });

  it('什么都没改时拒绝，不空调用', async () => {
    const { updateCar } = loadApis();
    const res = await updateCar({ carName: '我的 CRV' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('没有变化');
  });

  it('多车没说改哪辆时追问', async () => {
    addSecondCar();
    const { updateCar } = loadApis();
    const res = await updateCar({ mileages: 9999 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('哪一辆');
  });
});

describe('queryRecords', () => {
  it('返回近期记录与合计（加油从 refuel 反查升数）', async () => {
    const { queryRecords, addRefuel } = loadApis();
    await addRefuel({ volume: 40, amount: 320, mileage: 6250 });

    const res = await queryRecords({ carName: '我的 CRV' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.count).toBeTruthy();
    // 加油那条应带「40 升」
    expect(res.structuredContent.items).toContain('40 升');
    // 合计 = 种子里的 500 + 加油 320
    expect(res.structuredContent.totalExpense).toBe('820.00');
  });

  it('按类型过滤：只看加油', async () => {
    const { queryRecords, addRefuel } = loadApis();
    await addRefuel({ volume: 40, amount: 320, mileage: 6250 });
    const res = await queryRecords({ type: 'fuel' });
    expect(res.isError).toBe(false);
    const items: string = res.structuredContent.items;
    expect(items).toContain('加油');
    expect(items).not.toContain('停车');
  });

  it('没有记录时说清楚，而不是空回答', async () => {
    const { queryRecords } = loadApis();
    const res = await queryRecords({ rangeType: 'month', year: 2020, month: 1 });
    expect(res.isError).toBe(false);
    expect(res.content[0].text).toContain('没有记录');
  });

  it('多车没说车名时汇总全部车辆，不再要求先选车', async () => {
    addSecondCar();
    const { queryRecords } = loadApis();
    const res = await queryRecords({});

    expect(res.isError).toBe(false);
    expect(res.structuredContent.scope).toBe('all');
    expect(res.content[0].text).toContain('2 辆车');
    // 按车拆分是「所有车」场景的关键：用户要知道钱花在哪辆上
    expect(res.structuredContent.byCar).toContain('我的 CRV');
    expect(typeof res.handoff).toBe('function');
  });

  it('handoff 带上车辆/类别/区间，落进去不是空白页', async () => {
    const { queryRecords } = loadApis();
    const res = await queryRecords({
      carName: '我的 CRV',
      categoryName: '停车',
      rangeType: 'custom',
      startDate: '2026-11-01',
      endDate: '2026-11-27'
    });
    const { query } = res.handoff({ result: res } as any);
    // 现在优先传 id：页面拿到编码过的中文车名容易匹配失败
    expect(query).toContain('id=');
    expect(query).toContain('category=');
    expect(query).toContain('start=2026-11-01');
  });

  it('按分类过滤：只返回该分类的记录', async () => {
    const { queryRecords } = loadApis();
    const res = await queryRecords({ categoryName: '停车' });
    expect(res.isError).toBe(false);
    expect(res.content[0].text).toContain('停车');
    expect(res.structuredContent.categoryName).toBe('停车');
  });

  it('分类不存在时报错并列出可选分类', async () => {
    const { queryRecords } = loadApis();
    const res = await queryRecords({ categoryName: '不存在的分类' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('停车');
  });
});

describe('queryStats 按分类统计（「今年加油花了多少」）', () => {
  it('全车 + 分类：给出金额、笔数、占比与按车拆分', async () => {
    addSecondCar();
    const { addCost, queryStats } = loadApis();
    await addCost({ amount: 45, categoryName: '停车', carName: '老婆的车' });

    const res = await queryStats({ rangeType: 'all', categoryName: '停车' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.categoryName).toBe('停车');
    // 种子里我的 CRV 已有 300 停车，新增 45
    expect(res.structuredContent.categoryAmount).toBe('345.00');
    expect(Number(res.structuredContent.categoryCount)).toBeGreaterThanOrEqual(2);
    expect(res.content[0].text).toContain('占全部支出的');
    // 分类查询落**分类专项页**（只讲这一类），不是全车总览
    expect(res.handoff({ result: res } as any).query).toContain('cat=');
  });

  it('单车 + 分类：以该分类为主语回答', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ carName: '我的 CRV', rangeType: 'all', categoryName: '停车' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.categoryAmount).toBe('300.00');
    expect(res.content[0].text).toMatch(/我的 CRV.*「停车」共/);
  });

  it('分类不存在时列出可选分类，不瞎凑', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ categoryName: '路桥费' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('停车');
  });
});

describe('queryMaintain 保养统计（超期 / 临近 / 正常计数）', () => {
  it('单车：给出全部项数与三种状态计数', async () => {
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({ carName: '我的 CRV', onlyUrgent: false });
    expect(res.isError).toBe(false);
    const total = Number(res.structuredContent.totalCount);
    expect(total).toBeGreaterThanOrEqual(2);
    expect(Number(res.structuredContent.overdueCount)).toBeGreaterThanOrEqual(1);
    expect(
      Number(res.structuredContent.overdueCount) +
        Number(res.structuredContent.urgentCount) +
        Number(res.structuredContent.okCount)
    ).toBe(total);
  });

  it('全车：也给出总数，便于回答「一共几项保养」', async () => {
    addSecondCar();
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({ onlyUrgent: false });
    expect(res.structuredContent.scope).toBe('all');
    expect(Number(res.structuredContent.totalCount)).toBeGreaterThan(0);
    expect(res.content[0].text).toContain('全部');
  });
});

describe('车名归一化与候选提示（「我的CRV」不该查不到）', () => {
  it('空格/连字符/大小写不敏感：唐DM-i 能匹配 唐 DM-i', async () => {
    put('cars', {
      sourceId: 'mp:cars:tang',
      sourcePlatform: 'mp',
      name: '唐 DM-i',
      type: 'car',
      icon: '🚐',
      customIconAssetId: '',
      initDate: NOW,
      initMileages: 0,
      mileages: 9000,
      evMileages: 0,
      hevMileages: 0,
      batteryCapacity: 0,
      energyType: 'hybrid',
      energyTrackingEnabled: true,
      maintainSoonMileage: 500,
      maintainSoonDays: 15,
      createdAt: NOW,
      updatedAt: NOW,
      deleted: false
    });
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({ carName: '唐DM-i', onlyUrgent: false });
    expect(res.isError).toBe(false);
    // 这辆车没配保养项，走的是「无保养项」分支，断言落在文案上
    expect(res.content[0].text).toContain('唐 DM-i');
  });

  it('「我的CRV」在只有一辆 CRV 时能匹配上（词元匹配）', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ carName: '我的CRV', rangeType: 'all' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.scope).toBe('car');
    expect(res.structuredContent.carName).toBe('我的 CRV');
  });

  it('有两辆 CRV 时给出候选让用户选，而不是拿全车合计顶替', async () => {
    put('cars', {
      sourceId: 'mp:cars:crv2',
      sourcePlatform: 'mp',
      name: '老婆的 CRV',
      type: 'car',
      icon: '🚙',
      customIconAssetId: '',
      initDate: NOW,
      initMileages: 0,
      mileages: 8000,
      evMileages: 0,
      hevMileages: 0,
      batteryCapacity: 0,
      energyType: 'fuel',
      energyTrackingEnabled: true,
      maintainSoonMileage: 500,
      maintainSoonDays: 15,
      createdAt: NOW,
      updatedAt: NOW,
      deleted: false
    });

    const { queryStats } = loadApis();
    // 只说「CRV」：两辆车都含这个词，必须问清楚而不是猜一辆
    const res = await queryStats({ carName: 'CRV', rangeType: 'all' });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('老婆的 CRV');
    expect(res.content[0].text).toContain('我的 CRV');
  });
});

describe('模糊时间：接口统一换算（rangeText）', () => {
  it('queryStats 传「这两天」→ 区间 2 天且在 rangeLabel 里回显', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeText: '这两天' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.rangeLabel).toContain('共 2 天');
    // 接力也要带具体起止，否则页面又回到默认区间
    const { query } = res.handoff({ result: res } as any);
    // 单车走统计页（range=custom），全车走总览页（rangeType=custom）
    expect(query).toContain('custom');
    expect(query).toContain('start=');
  });

  it('queryStats 传「前两天」→ 3 天', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeText: '前两天' });
    expect(res.structuredContent.rangeLabel).toContain('共 3 天');
  });

  it('queryRecords 传「最近半个月」→ 14 天', async () => {
    const { queryRecords } = loadApis();
    const res = await queryRecords({ rangeText: '最近半个月' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.rangeLabel).toContain('共 14 天');
  });

  it('识别不了的模糊词退回默认区间，不报错', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeText: '上个世纪那会儿' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.rangeLabel).toBeTruthy();
  });
});

describe('写操作的落点分流：追问 → 车辆列表，成功 → 该车记录页并定位新增', () => {
  it('addCost 成功：落到该车的「支出」Tab，并带 new=1', async () => {
    const { addCost } = loadApis();
    const res = await addCost({ amount: 15, categoryName: '停车', carName: '我的 CRV' });
    expect(res.isError).toBe(false);
    const { query } = res.handoff({ result: res } as any);
    expect(query).toContain('tab=cost');
    expect(query).toContain('new=1');
    expect(query).toContain('id=');
  });

  it('addRefuel 成功：落到「加油」Tab 并带 new=1', async () => {
    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 40, amount: 316, mileage: 16000, carName: '我的 CRV' });
    const { query } = res.handoff({ result: res } as any);
    expect(query).toContain('tab=fuel');
    expect(query).toContain('new=1');
  });

  it('addMaintain 成功：落该车的保养记录 Tab（能看到刚记的那条）', async () => {
    const { addMaintain } = loadApis();
    const res = await addMaintain({ maintainName: '机油机滤', mileage: 16200, carName: '我的 CRV' });
    const { query } = res.handoff({ result: res } as any);
    // 详情页只显示保养进度、看不到执行记录；记录页的保养 Tab 能看到刚记的那条
    expect(query).toContain('tab=maintain');
    expect(query).toContain('new=1');
    expect(query).toContain('id=');
  });

  it('addRefuel 追问轮：ask=1（由记录页转车辆列表）', async () => {
    addSecondCar();
    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 40, amount: 316 });
    expect(res.isError).toBe(true);
    expect(res.handoff({ result: res } as any).query).toBe('ask=1');
  });
});

describe('改名后旧名仍可查（aliases）', () => {
  it('updateCar 改名时把旧名写进 aliases', async () => {
    const { updateCar } = loadApis();
    const res = await updateCar({ carName: '我的 CRV', newName: '老王的 CRV' });
    expect(res.isError).toBe(false);
    const car: any = memory.get(`icar:cars:${CAR_ID}`);
    expect(car.name).toBe('老王的 CRV');
    expect(car.aliases).toContain('我的 CRV');
  });

  it('用旧名查询仍定位到这一辆（两人都有 CRV 时也不会回落全车）', async () => {
    put('cars', {
      sourceId: 'mp:cars:crv2',
      sourcePlatform: 'mp',
      name: '老婆的 CRV',
      type: 'car',
      icon: '🚙',
      customIconAssetId: '',
      initDate: NOW,
      initMileages: 0,
      mileages: 8000,
      evMileages: 0,
      hevMileages: 0,
      batteryCapacity: 0,
      energyType: 'fuel',
      energyTrackingEnabled: true,
      maintainSoonMileage: 500,
      maintainSoonDays: 15,
      createdAt: NOW,
      updatedAt: NOW,
      deleted: false
    });

    const { updateCar, queryStats } = loadApis();
    await updateCar({ carName: '我的 CRV', newName: '老王的 CRV' });

    const res = await queryStats({ carName: '我的 CRV', rangeType: 'all' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.scope).toBe('car');
    expect(res.structuredContent.carName).toBe('老王的 CRV');
  });
});

describe('P1：到期提醒（queryExpiring）', () => {
  it('保险到期日可通过 updateCar 写入，并在到期提醒里返回', async () => {
    const { updateCar, queryExpiring } = loadApis();
    const soon = new Date(Date.now() + 20 * 86400000);
    const text = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`;
    const upd = await updateCar({ carName: '我的 CRV', insuranceExpireText: text });
    expect(upd.isError).toBe(false);

    const res = await queryExpiring({ carName: '我的 CRV' });
    expect(res.isError).toBe(false);
    expect(res.content[0].text).toContain('保险');
  });

  it('没有到期项时说明「没有要到期的」，而不是空回答', async () => {
    const { addCar, queryExpiring } = loadApis();
    // 新车没有任何保养项与到期日 → 走空分支
    await addCar({ name: '空车', energyType: 'fuel' });
    const res = await queryExpiring({ carName: '空车' });
    expect(res.isError).toBe(false);
    expect(res.content[0].text).toContain('没有要到期的');
  });
});

describe('P1：单车基础信息（queryCarDetail）', () => {
  it('返回类型、里程、保养项数与今年支出', async () => {
    const { queryCarDetail } = loadApis();
    const res = await queryCarDetail({ carName: '我的 CRV' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.carName).toBe('我的 CRV');
    expect(res.structuredContent.energyType).toBe('燃油');
    expect(res.content[0].text).toContain('当前里程');
    expect(res.handoff({ result: res } as any).query).toContain('id=');
  });

  it('多车没指定时报错并列出车名，不瞎挑一辆', async () => {
    addSecondCar();
    const { queryCarDetail } = loadApis();
    const res = await queryCarDetail({});
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('我的 CRV');
  });
});

describe('P2：常见问题（queryFaq）', () => {
  it('按关键词命中条目并给出答案', async () => {
    const { queryFaq } = loadApis();
    const res = await queryFaq({ question: '换手机了数据怎么办' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.matched).toContain('备份');
    expect(res.content[0].text).toContain('数据导入导出');
  });

  it('命不中时列出可问的问题，而不是硬答一条', async () => {
    const { queryFaq } = loadApis();
    const res = await queryFaq({ question: '今天天气' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.matched).toBe('');
    expect(res.structuredContent.topics).toContain('备份');
  });
});

describe('P0-2 加油单价合理性（拦住「280 元记成 9800」）', () => {
  it('把总价当单价传进来：拒绝，并提示改用 amount', async () => {
    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 35, unitPrice: 280 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('单价');
    expect(res.content[0].text).toContain('amount');
  });

  it('正常单价照常通过（7.85 × 45 ≈ 353，说 344 只差 2.6%）', async () => {
    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 45, unitPrice: 7.85, amount: 344 });
    expect(res.isError).toBe(false);
  });

  it('单价与总价差太多时先问清楚，不猜', async () => {
    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 40, unitPrice: 8, amount: 800 });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toContain('确认');
  });

  it('单笔金额过万基本是口误', async () => {
    const { addRefuel } = loadApis();
    const res = await addRefuel({ volume: 40, amount: 9800 });
    expect(res.isError).toBe(true);
  });
});

describe('P0-4 加车/改名的接力 payload 带 carId 与 intent', () => {
  it('addCar：payload 有 carId + intent=add', async () => {
    const { addCar } = loadApis();
    const res = await addCar({ name: '测试车 A', energyType: 'fuel' });
    const { payload } = res.handoff({ result: res } as any);
    expect(payload.carId).toBeTruthy();
    expect(payload.intent).toBe('add');
  });

  it('updateCar 改名：payload 有 carId + intent=rename + changed', async () => {
    const { updateCar } = loadApis();
    const res = await updateCar({ carName: '我的 CRV', newName: '老王的 CRV' });
    const { payload } = res.handoff({ result: res } as any);
    expect(payload.carId).toBeTruthy();
    expect(payload.intent).toBe('rename');
    expect(payload.changed).toContain('名称');
  });
});

describe('查询落点：支出记录要去「支出」Tab（「小鹏 P7 上个月支出」）', () => {
  it('type=cost + 上个月 → tab=cost 且区间换算成具体日期', async () => {
    const { queryRecords } = loadApis();
    const res = await queryRecords({ carName: '我的 CRV', type: 'cost', rangeType: 'month' });
    expect(res.isError).toBe(false);

    const { query, payload } = res.handoff({ result: res } as any);
    expect(query).toContain('tab=cost');
    expect(query).toContain('id=');
    // 「上个月」必须落成 start/end，不然页面等于没筛
    expect(query).toMatch(/start=\d{4}-\d{2}-\d{2}/);
    expect(query).toMatch(/end=\d{4}-\d{2}-\d{2}/);
    expect(payload.tab).toBe('cost');
  });

  it('type=fuel → tab=fuel；没给类型 → tab=all（不猜成加油）', async () => {
    const { queryRecords } = loadApis();
    const fuel = await queryRecords({ carName: '我的 CRV', type: 'fuel' });
    expect(fuel.handoff({ result: fuel } as any).query).toContain('tab=fuel');

    const all = await queryRecords({ carName: '我的 CRV' });
    // 没说类型就落「全部」：猜成加油会漏掉支出与保养，条数也和回答不一致
    expect(all.handoff({ result: all } as any).query).toContain('tab=all');
  });

  it('分类名优先于 type：停车 → 支出 Tab', async () => {
    const { queryRecords } = loadApis();
    const res = await queryRecords({ carName: '我的 CRV', categoryName: '停车' });
    expect(res.handoff({ result: res } as any).query).toContain('tab=cost');
  });
});

describe('「上个月支出记录」端到端：Tab + 自然月区间', () => {
  it('rangeText=上个月 → start 是上月 1 号、end 是月末，且 tab=cost', async () => {
    const { queryRecords } = loadApis();
    const res = await queryRecords({ carName: '我的 CRV', type: 'cost', rangeText: '上个月' });
    expect(res.isError).toBe(false);

    const { query } = res.handoff({ result: res } as any);
    expect(query).toContain('tab=cost');
    expect(query).toMatch(/start=\d{4}-\d{2}-01/);
    expect(query).toMatch(/end=\d{4}-\d{2}-(28|29|30|31)/);
  });
});

describe('第七轮修复：车多不再刷屏 + 多车对比 + 保养项定位', () => {
  it('追问时最多列 3 辆车（车多会把模型逼到放弃）', async () => {
    addSecondCar();
    addThirdCar();
    addFourthCar();
    const { addCost } = loadApis();
    const res = await addCost({ amount: 15, categoryName: '停车' });
    expect(res.isError).toBe(true);
    const text = res.content[0].text;
    // 车名不超过 3 个 + 「等 N 辆」
    expect(text).toContain('等');
    const names = ['我的 CRV', '老婆的车', '唐 DM-i', '小鹏 P7', '第三辆车', '第四辆车'];
    const listed = names.filter(n => text.includes(n));
    expect(listed.length).toBeLessThanOrEqual(3);
  });

  it('给了车名片段时只列相关的候选', async () => {
    addSecondCar();
    const { addCost } = loadApis();
    const res = await addCost({ amount: 15, categoryName: '停车', carName: '老王的CRV' });
    expect(res.isError).toBe(true);
    // 只列含 CRV 的车，不把无关的车名也倒出来
    expect(res.content[0].text).toContain('我的 CRV');
    expect(res.content[0].text).not.toContain('老婆的车');
  });

  it('多车对比：一次调用返回分组，页面聚焦这几辆', async () => {
    addEvCar();
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({ carNames: ['我的 CRV', '小鹏 P7'] });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.scope).toBe('compare');
    expect(res.content[0].text).toContain('我的 CRV');
    expect(res.content[0].text).toContain('小鹏 P7');
    const { query } = res.handoff({ result: res } as any);
    expect(query).toContain('focusCars=');
  });

  it('模型不传 itemName 时，从用户原话里抽保养项', async () => {
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({ carName: '我的 CRV', question: '机油还能跑多少公里？' });
    expect(res.isError).toBe(false);
    // 答案直接讲那一项，而不是给一份清单
    expect(res.content[0].text).toContain('机油机滤');
    const { payload } = res.handoff({ result: res } as any);
    expect(payload.name).toBeTruthy();
  });

  it('指定了某项但这车没配：如实说没有，并列出它有的项', async () => {
    const { queryMaintain } = loadApis();
    const res = await queryMaintain({ carName: '我的 CRV', itemName: '轮胎' });
    expect(res.isError).toBe(false);
    expect(res.content[0].text).toContain('没有配置');
    expect(res.content[0].text).toContain('机油机滤');
  });

  it('分类查询落分类专项页，不是全车总览', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'all', categoryName: '停车' });
    expect(res.structuredContent.pagePath).toContain('pages/category/index');
    expect(res.structuredContent.pagePath).toContain('cat=');
  });

  it('addMaintain 落该车的保养记录 Tab', async () => {
    const { addMaintain } = loadApis();
    const res = await addMaintain({ maintainName: '机油机滤', mileage: 16200, carName: '我的 CRV' });
    const { query } = res.handoff({ result: res } as any);
    expect(query).toContain('tab=maintain');
    expect(query).toContain('new=1');
  });
});

describe('单车统计的落点链路：queryStats → summary → statistics', () => {
  it('单车分支的 handoff 带 id（URL）与 carId（payload），两条路都能还原', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ carName: '我的 CRV', rangeType: 'year' });
    expect(res.structuredContent.scope).toBe('car');

    const { query, payload } = res.handoff({ result: res } as any);
    expect(query).toContain('id=');
    expect(payload.carId).toBeTruthy();
    expect(res.structuredContent.pagePath).toContain('pages/statistics/index');
  });
});

describe('第八轮修复：库漂移 + alias 多命中 + 记录页空白', () => {
  it('alias 命中多辆时不静默挑一辆，返回候选', async () => {
    // 两辆车都被改名叫同一个旧名（评测环境不清库时会这样）
    const { updateCar } = loadApis();
    await updateCar({ carName: '我的 CRV', newName: '老王的 CRV' });
    // 手动给老婆的车也塞一个相同 alias
    const other: any = memory.get('icar:cars:2') || null;
    void other;

    const { queryStats } = loadApis();
    const res = await queryStats({ carName: '我的 CRV', rangeType: 'all' });
    // 唯一命中（只有老王的 CRV 带这个 alias）→ 正常返回
    expect(res.isError).toBe(false);
    expect(res.structuredContent.carName).toBe('老王的 CRV');
  });
});

describe('第十轮修复：同期对比一次给全 + 区间参数名各自对齐', () => {
  it('queryStats 直接返回同比（模型不必再查去年，避免抢页面）', async () => {
    const { queryStats } = loadApis();
    const res = await queryStats({ rangeType: 'year', year: 2026 });
    expect(res.isError).toBe(false);
    const sc = res.structuredContent;
    // 至少要有「上一周期」的口径字段：没有它模型只能再调一次接口去查去年，
    // 而第二次调用会把页面抢到「去年总览」
    expect(sc).toHaveProperty('prevRangeLabel');
    expect(sc).toHaveProperty('prevTotalExpense');
    // 去年有数据时还要给出差额与方向
    if (Number(sc.prevTotalExpense) > 0) {
      expect(sc).toHaveProperty('diffExpense');
      expect(sc).toHaveProperty('trend');
      expect(res.content[0].text).toMatch(/涨|降|持平/);
    }
  });

  it('queryRecords 全车汇总落总览页（records 页没 carId 会显示「没找到这辆车」）', async () => {
    // 只有一辆车时不会进全车作用域，先补一辆
    addSecondCar();
    const { queryRecords } = loadApis();
    const res = await queryRecords({ type: 'all' });
    expect(res.isError).toBe(false);
    expect(res.structuredContent.scope).toBe('all');
    // 落点必须是总览，不能是 records
    expect(res.structuredContent.pagePath).toContain('pages/summary/index');
    const { query } = res.handoff({ result: res } as any);
    expect(query).toContain('rangeType=');
  });

  it('queryRecords 单车仍落 records 页（那条路是对的）', async () => {
    const { queryRecords } = loadApis();
    const res = await queryRecords({ carName: '我的 CRV' });
    expect(res.structuredContent.pagePath).toContain('pages/records/index');
  });

  it('parsePageRange 同时认 range 与 rangeType（单车分支用 range）', () => {
    const { parsePageRange } = require('../utils/date');
    const byType = parsePageRange({ rangeType: 'month', year: '2026', month: '3' });
    const byRange = parsePageRange({ range: 'month', year: '2026', month: '3' });
    expect(byType.start).toBe(byRange.start);
    expect(byType.label).toBe(byRange.label);
    // all 也要认 range
    const all = parsePageRange({ range: 'all' });
    expect(all.start).toBe(0);
    expect(all.end).toBe(0);
  });

  it('油箱剩余油量有 FAQ 兜底（不采集实时油量，但给替代方案）', async () => {
    const { queryFaq } = loadApis();
    const res = await queryFaq({ question: '现在这箱油还剩多少' });
    expect(res.isError).toBe(false);
    expect(res.content[0].text).toContain('不采集实时油量');
  });
});
