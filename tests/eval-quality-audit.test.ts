// 守卫：评测集可答性审计（2026-12-02）
//
// 核心原则：每条正例都必须同时满足
//   ① 产品有能力回答
//   ② 种子/用户数据里有答案
//   ③ 页面能承接答案
// 超能力的用例不要用代码去迁就（例如实时油量），应移出正例。
const fsx = require('fs') as any;
const read = (p: string): string => fsx.readFileSync(p, 'utf-8');

const cases = (): any[] => JSON.parse(read('docs/ai-eval/eval-cases.json')).cases;
const positive = (): any[] => cases().filter(c => !(c.tags || []).includes('negative'));

describe('评测集可答性', () => {
  it('正例不问实时油量（产品不采集，不能伪造能力）', () => {
    const bad = positive().filter(c => /这箱油还剩多少|油箱剩余|剩余油量/.test(c.intent));
    expect(bad).toEqual([]);
  });

  it('负例不能是「查不到数据」（那是空态，不是超出能力）', () => {
    const bad = cases().filter(
      c => (c.tags || []).includes('negative') && /查一下我 \d{4} 年/.test(c.intent)
    );
    expect(bad).toEqual([]);
  });

  it('「比全年平均」必须指定子区间，否则今年 vs 全年平均是同一个数', () => {
    const c = positive().find(x => x.intent.includes('全年平均'));
    expect(c).toBeTruthy();
    expect(c.intent).toContain('这个月');
  });

  it('写操作链放在评测集末尾，避免污染后续读查询', () => {
    const all = cases();
    const last4 = all.slice(-4).map(c => c.intent).join('\n');
    expect(last4).toContain('同事的车');
    expect(last4).toContain('改名叫');
    expect(last4).toContain('改一下里程');
    expect(last4).toContain('买了多久');
  });

  it('补录保养必须带历史里程，不能 silently 用当前里程', () => {
    const c = positive().find(x => x.intent.includes('补录一笔保养'));
    expect(c).toBeTruthy();
    expect(c.intent).toContain('当时里程');
  });
});

describe('种子数据覆盖', () => {
  it('2025 年有加油/充电基线（同比油耗电耗有数据）', () => {
    const src = read('services/demo-seed.service.ts');
    expect(src).toContain('lastYearRefuels');
    expect(src).toContain('p7LastYear');
    expect(src).toContain('tangLastYear');
    expect(src).toContain('new Date(2025,');
  });

  it('「杂费」是支出预设（行车记录仪等有兜底类别）', () => {
    const src = read('repositories/seed.ts');
    expect(src).toContain("name: '杂费'");
  });

  it('addCost 把记录仪/数码/配件归到杂费', () => {
    const src = read('skills-src/icar/apis/addCost.ts');
    expect(src).toMatch(/记录仪\|数码\|车载\|配件\|其他/);
    expect(src).toContain('/杂费/');
  });
});

describe('接口能力补齐', () => {
  it('addCar 支持 initDate（买了多久有真实答案）', () => {
    const src = read('skills-src/icar/apis/addCar.ts');
    expect(src).toContain('initDate?: string');
    expect(src).toContain('parseInitDate');
    expect(src).toContain('购车日期不能晚于今天');
  });

  it('addCar 同名或旧名车幂等返回，避免跨轮评测重复加车', () => {
    const src = read('skills-src/icar/apis/addCar.ts');
    expect(src).toContain('alreadyExists');
    expect(src).toContain('(c.aliases || []).some');
    expect(src).toContain('不用重复添加');
  });

  it('addMaintain 补录历史且缺里程时追问，不用当前里程顶替', () => {
    const src = read('skills-src/icar/apis/addMaintain.ts');
    expect(src).toContain('need-historical-mileage');
    expect(src).toContain('makeDate < todayStart && !hasMileage');
    expect(src).toContain('不能用当前里程代替');
  });
});
