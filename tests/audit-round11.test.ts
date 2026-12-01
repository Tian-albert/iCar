// 守卫：第十一轮（79 分）修复
//
// 主要问题：
//   ① 种子数据太薄——国庆只有 1 天有支出、每车保养项太少、保险年检到期日全空
//   ② 写操作追问轮落点不对——用户说了车名却还停在车辆列表 / 空详情页
//   ③ queryMaintain 单车落 vehicle-detail，看不到具体保养项
//   ④ FAQ 只落通用列表，没把答案带过去
//   ⑤ summary 自定义区间 end 只取 00:00，漏掉最后一天
const fsx = require('fs') as any;
const read = (p: string): string => fsx.readFileSync(p, 'utf-8');

describe('种子数据覆盖（v3）', () => {
  it('DEMO_DATA_VERSION 已升到 3（评测环境会自动刷新旧库）', () => {
    expect(read('services/demo-seed.service.ts')).toContain('DEMO_DATA_VERSION = 3');
  });

  it('国庆支出用固定日期，不靠 daysAgo 漂移', () => {
    const src = read('services/demo-seed.service.ts');
    expect(src).toContain('new Date(2026, 9, 2');
    expect(src).toContain('nationalDay');
    // 七天都有支出
    for (const d of [1, 3, 4, 5, 6, 7]) {
      expect(src).toContain(`nationalDay(${d})`);
    }
  });

  it('种子车填了保险 / 年检到期日', () => {
    const src = read('services/demo-seed.service.ts');
    expect(src).toContain('insuranceExpire: expireIn(30)');
    expect(src).toContain('inspectExpire: expireIn(90)');
  });
});

describe('写操作追问轮落点', () => {
  it('records 的 ask=1 支持车名反查，且只在唯一命中时认', () => {
    const src = read('pages/records/index.ts');
    expect(src).toContain('nameHint');
    expect(src).toContain('exact.length === 1');
    expect(src).toContain('fuzzy.length === 1');
    // 支持四个 Tab，不能永远落 cost
    expect(src).toContain("['cost', 'fuel', 'maintain', 'repair']");
  });

  it('vehicle-detail 收到 ask=1 时回车辆列表，不停在空详情页', () => {
    const src = read('pages/vehicle-detail/index.ts');
    expect(src).toContain("q.ask === '1'");
    expect(src).toContain("wx.switchTab({ url: '/pages/index/index' })");
  });

  it('updateCar / addCar 的追问 handoff 用 ask=1，不是 rangeType=all', () => {
    for (const f of ['updateCar', 'addCar']) {
      const src = read(`skills-src/icar/apis/${f}.ts`);
      expect(src).not.toContain("query: 'rangeType=all'");
      expect(src).toContain("query: 'ask=1'");
    }
  });

  it('addMaintain 的 landing 是 records，成功落保养 Tab', () => {
    const mcp = JSON.parse(read('skills/icar/mcp.json'));
    const a = mcp.apis.find((x: any) => x.name === 'addMaintain');
    expect(a._meta.ui.pagePath).toBe('pages/records/index');

    const src = read('skills-src/icar/apis/addMaintain.ts');
    expect(src).toContain('tab=maintain&new=1');
  });
});

describe('queryMaintain 落点与定位', () => {
  it('单车分支落 maintain-all，并带 focus=item&name=', () => {
    const src = read('skills-src/icar/apis/queryMaintain.ts');
    expect(src).toContain('pages/maintain-all/index?id=');
    expect(src).toContain('focus=item&name=');
    // 不再落 vehicle-detail
    expect(src).not.toContain('pagePath: `pages/vehicle-detail/index?id=');
  });

  it('多车对比也带 focus=item&name=', () => {
    const src = read('skills-src/icar/apis/queryMaintain.ts');
    expect(src).toContain('focusCars=${encodeURIComponent(focusIds)}${itemName');
  });

  it('保养页到期卡按用户问的天数显示，而不是写死 60 天', () => {
    const src = read('pages/maintain-all/index.ts');
    expect(src).toContain('_focusDays');
    expect(src).toContain('diff > focusDays');
    // 问到期优先看到期卡
    expect(src).toMatch(/if \(\(this as any\)\._focusExpire\) \{[\s\S]*#expireCard/);
  });
});

describe('FAQ 与区间', () => {
  it('queryFaq handoff 带具体答案，不只落通用列表', () => {
    const src = read('skills-src/icar/apis/queryFaq.ts');
    expect(src).toContain('a=${encodeURIComponent(item.a)}');
    expect(src).toContain("answer: hit ? item.a : ''");
  });

  it('FAQ 页顶部展示 AI 带来的答案', () => {
    const ts = read('pages/faq/index.ts');
    const wxml = read('pages/faq/index.wxml');
    expect(ts).toContain('agentAnswer');
    expect(wxml).toContain('agent-answer');
    expect(wxml).toContain('{{agentAnswer}}');
  });

  it('summary 自定义区间 end 含当天 23:59:59', () => {
    const src = read('pages/summary/index.ts');
    expect(src).toMatch(/end:\s*new Date\(this\.parseDate\(endDate\)\)\.setHours\(23, 59, 59, 999\)/);
  });

  it('queryStats 返回全年平均不含能耗成本与对比方向', () => {
    const src = read('skills-src/icar/apis/queryStats.ts');
    expect(src).toContain('annualExFuelPerKm');
    expect(src).toContain('annualAvgPerKmExFuel');
    expect(src).toContain('exFuelVsAnnual');
  });
});
