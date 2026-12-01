// 守卫：单车统计的完整接力链路必须能把「哪辆车 + 哪个区间」送到统计页
//
// 用户报：「询问小鹏 P7 这一年花了多少，回答正确，但页面没数据」。
//
// 链路：queryStats(单车) → handoff.query/payload → pages/category（mcp 声明页）
//       → 无 cat → redirectTo pages/statistics
//
// 三个必须守住的点：
//   ① 单车 query 里必须带 id（否则中转后认不出车）
//   ② 分类页转发时，id 丢了要用 carName 反查（否则转发出去 carId 为空）
//   ③ 统计页 carId 为空时也要能靠车名/单车反查，不能直接 safeBack
const fsx = require('fs') as any;
const read = (p: string): string => fsx.readFileSync(p, 'utf-8');

describe('单车统计落点链路', () => {
  it('queryStats 单车分支：query 带 id，payload 带 carId 与区间', () => {
    const src = read('skills-src/icar/apis/queryStats.ts');
    // query 里的 id
    expect(src).toContain('id=${encodeURIComponent(car.sourceId)}');
    // payload 里的 carId + 区间（query 丢失时兜底）
    expect(src).toContain('carId: car.sourceId');
    expect(src).toContain('...rangePayload(range)');
    // 单车 pagePath 直指统计页
    expect(src).toContain('pages/statistics/index?id=');
  });

  it('分类页转发：id 丢了用车名反查，且两个目标页各用各的区间参数名', () => {
    const src = read('pages/category/index.ts');
    // 车名反查
    expect(src).toContain('nameHint');
    expect(src).toContain('carsAll.find');
    // 区间类型两个键名都认
    expect(src).toMatch(/const rt = q\.range \|\| q\.rangeType/);
    // 统计页认 range、总览页认 rangeType —— 用同一个名字会把区间丢掉，
    // 表现就是「查某月却显示全年」（第十轮 10 条关联性差的主因）
    expect(src).toContain('`range=${rt}`');
    expect(src).toContain('`rangeType=${rt}`');
  });

  it('统计页：carId 为空时靠车名/单车反查，不直接 safeBack', () => {
    const src = read('pages/statistics/index.ts');
    // 车名提示要保存下来
    expect(src).toContain('_carNameHint');
    // load 里反查
    expect(src).toContain('carsAll.find');
    // 只有一辆车时直接用那一辆
    expect(src).toContain('carsAll.length === 1');
    // 反查成功要回写 carId，后续逻辑与正常路径一致
    expect(src).toContain('this.setData({ carId: car.sourceId })');
  });
});
