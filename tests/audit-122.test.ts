// 守卫：v1.2.2 代码审计发现的回归点
//
// 这一批问题都是「静默错账 / 静默白屏」型——不报错、不崩溃，只是数据慢慢不对，
// 所以用测试把它们钉住，防止以后被改回去。
const fsx = require('fs') as any;
const read = (p: string): string => fsx.readFileSync(p, 'utf-8');

describe('数据层：演示数据与迁移', () => {
  const src = read('services/demo-seed.service.ts');

  it('演示数据的表名都是真实表（曾写成 refuels / repairs，删不掉变孤儿）', () => {
    // 注释里会提到历史错误拼写，所以要排除注释行再判断
    const codeLines = src
      .split('\n')
      .filter((l: string) => !/^\s*(\*|\/\/)/.test(l))
      .join('\n');
    // 这两个是历史错误拼写，库里没有这两张表
    expect(codeLines).not.toMatch(/'refuels'/);
    expect(codeLines).not.toMatch(/'repairs'/);
    // 真实表名必须在
    expect(codeLines).toContain("'fuelRecords'");
    expect(codeLines).toContain("'repairRecords'");
  });

  it('合并同名车时把油耗区间也改挂（否则区间留在已删车上）', () => {
    expect(src).toContain("'fuelConsumptions'");
  });

  it('同名合并只在演示数据上下文里执行（不能动真实用户的两辆同名车）', () => {
    expect(src).toMatch(/if \(meta\.demoSeededAt\) dedupeCarsByName\(storage\)/);
  });

  it('降级安装时把 schemaVersion 夹到上限（否则新迁移永久跳过）', () => {
    const mig = read('repositories/migration.ts');
    expect(mig).toContain('schemaDowngraded');
    expect(mig).toMatch(/current = LATEST_SCHEMA_VERSION/);
  });
});

describe('接口层：数值守卫与回读', () => {
  it('addMaintain 有金额上限与 round2（曾无上限、极小值落库）', () => {
    const src = read('skills-src/icar/apis/addMaintain.ts');
    expect(src).toContain('100000');
    expect(src).toContain('Math.round(rawAmount * 100) / 100');
    // 预设保养类别缺失时不能静默丢金额
    expect(src).toContain('没能入账');
  });

  it('addMaintain 写完有回读（曾四张表零校验直接宣称成功）', () => {
    const src = read('skills-src/icar/apis/addMaintain.ts');
    expect(src).toContain('readBackHandle');
    expect(src).toContain('readBackLog');
    expect(src).toContain('回读不到');
  });

  it('addRefuel 的里程有上限（曾一次误传 1e9 永久写坏车辆里程）', () => {
    const src = read('skills-src/icar/apis/addRefuel.ts');
    expect(src).toContain('MAX_MILEAGE');
    expect(src).toContain('2000000');
  });

  it('addCost 的金额 round2 后仍要 > 0（0.001 曾被归零仍落库）', () => {
    const src = read('skills-src/icar/apis/addCost.ts');
    expect(src).toMatch(/Math\.round\(rawAmount \* 100\) \/ 100/);
  });
});

describe('页面层：解码与区间', () => {
  it('页面不再裸用 decodeURIComponent(q.*)，统一走 safeDecode', () => {
    const pages = fsx
      .readdirSync('pages')
      .map((d: string) => `pages/${d}/index.ts`)
      .filter((p: string) => fsx.existsSync(p));
    const bad: string[] = [];
    for (const p of pages) {
      const src = read(p);
      if (/decodeURIComponent\(\s*q\./.test(src)) bad.push(p);
    }
    expect(bad).toEqual([]);
  });

  it('safeDecode 对含 % 的明文不抛错（车名「100%纯电」曾是白屏来源）', () => {
    const { safeDecode } = require('../utils/agent-handoff');
    // 合法转义 → 解码
    expect(safeDecode('%E5%8A%A0%E6%B2%B9')).toBe('加油');
    // 含裸 % 的明文 → 原样返回，不抛 URIError
    expect(safeDecode('100%纯电')).toBe('100%纯电');
    // 已解码的字符串再解一次无害
    expect(safeDecode('加油')).toBe('加油');
    // 空值
    expect(safeDecode('')).toBe('');
    expect(safeDecode(undefined)).toBe('');
  });

  it('区间解析统一收口到 parsePageRange，且 rangeType=all 真的不过滤', () => {
    const { parsePageRange, inRange } = require('../utils/date');

    const all = parsePageRange({ rangeType: 'all' });
    expect(all.start).toBe(0);
    expect(all.end).toBe(0);
    expect(all.label).toBe('全部时间');
    // 全部时间：任何时间点都命中
    expect(inRange(new Date(2020, 0, 1).getTime(), all.start, all.end)).toBe(true);

    // 月：从 1 号到月末 23:59
    const m = parsePageRange({ rangeType: 'month', year: '2026', month: '10' });
    expect(new Date(m.start).getDate()).toBe(1);
    expect(new Date(m.end).getDate()).toBe(31);
    expect(new Date(m.end).getHours()).toBe(23);
    expect(inRange(new Date(2026, 9, 31, 23, 0).getTime(), m.start, m.end)).toBe(true);
    expect(inRange(new Date(2026, 10, 1).getTime(), m.start, m.end)).toBe(false);

    // 具体日期优先于 rangeType
    const custom = parsePageRange({ rangeType: 'all', start: '2026-03-01', end: '2026-03-05' });
    expect(new Date(custom.start).getDate()).toBe(1);
    expect(new Date(custom.end).getDate()).toBe(5);
  });

  it('三个页面都用 parsePageRange（曾各写一份、同时漏判 all）', () => {
    for (const p of ['pages/records/index.ts', 'pages/category/index.ts', 'pages/category-all/index.ts']) {
      expect(read(p)).toContain('parsePageRange(q)');
    }
  });

  it('records 的「重置筛选」用 pickCategories（曾写不存在的 pickCategory，点了没反应）', () => {
    const src = read('pages/records/index.ts');
    expect(src).toContain('pickCategories: []');
    expect(src).not.toMatch(/pickCategory: ''/);
  });

  it('category-all 的月份分组不再被二次过滤清空', () => {
    const src = read('pages/category-all/index.ts');
    // 直接切片即可，monthLabel 已在 load 里算好
    expect(src).toContain('items: all.slice(0, shown)');
    expect(src).not.toContain('prev ? row :');
  });

  it('category-all 返回时真正重读数据（曾只 render 缓存，删了记录还在）', () => {
    const src = read('pages/category-all/index.ts');
    // 抓 onShow 方法体（到下一个顶层方法定义为止）
    const m = src.match(/onShow\(\)\s*\{[\s\S]*?\n  \},/);
    expect(m).toBeTruthy();
    // 必须调 load()，而不是只 render() 复用缓存
    expect(m![0]).toContain('this.load()');
    // 且要保留已加载条数，不能缩回 10 条
    expect(src).toContain('Math.max(prevShown, PAGE_SIZE)');
  });

  it('summary 的 emptyChart 会真的被置真（曾永远 false，零支出时图表区空白）', () => {
    const src = read('pages/summary/index.ts');
    expect(src).toMatch(/const emptyChart = /);
    expect(src).toContain('emptyChart,');
  });

  it('没有引用未定义的 CSS 变量 --color-line', () => {
    const app = read('app.wxss');
    expect(app).not.toContain('--color-line:');
    const pages = fsx
      .readdirSync('pages')
      .map((d: string) => `pages/${d}/index.wxss`)
      .filter((p: string) => fsx.existsSync(p));
    const bad: string[] = [];
    for (const p of pages) {
      if (/var\(--color-line\)/.test(read(p))) bad.push(p);
    }
    expect(bad).toEqual([]);
  });
});

describe('配置层：声明与实现一致', () => {
  it('addMaintain 的 landing 页是 records（追问轮要在这里分流选车）', () => {
    const mcp = JSON.parse(read('skills/icar/mcp.json'));
    const a = mcp.apis.find((x: any) => x.name === 'addMaintain');
    // landing 必须是 records：追问轮 handoff 是 ask=1，由它决定去车辆列表还是记账页。
    // 上一版改成 vehicle-detail，追问轮绕过分流，直接打开某辆车详情。
    expect(a._meta.ui.pagePath).toBe('pages/records/index');
  });

  it('SKILL 说清了「车名对不上」的两种不同行为', () => {
    const md = read('skills/icar/SKILL.md');
    // 写接口列候选、读接口回落全车合计 —— 两者必须区分，否则模型会把全车合计当单车答案
    expect(md).toContain('写接口列候选车名');
    expect(md).toContain('回落成全车合计');
  });

  it('SKILL.md 体积仍在 16000 字节以内', () => {
    expect(fsx.statSync('skills/icar/SKILL.md').size).toBeLessThanOrEqual(16000);
  });

  it('版本号五处一致为 1.2.2', () => {
    expect(JSON.parse(read('package.json')).version).toBe('1.2.2');
    expect(read('pages/about/index.ts')).toContain("version: '1.2.2'");
    expect(read('pages/user/index.wxml')).toContain('v1.2.2');
    expect(read('services/io.service.ts')).toContain("appVersion: '1.2.2'");
    expect(read('services/changelog.service.ts')).toContain("ver: 'v1.2.2'");
  });

  it('v1.2.2 更新日志重点说明了 AI 能力', () => {
    const src = read('services/changelog.service.ts');
    const block = src.slice(src.indexOf("ver: 'v1.2.2'"), src.indexOf("ver: 'v1.2.1'"));
    expect(block).toContain('AI');
    // 查与记两类都要提到
    expect(block).toContain('AI 助手');
    expect(block).toContain('AI 记账');
  });
});
