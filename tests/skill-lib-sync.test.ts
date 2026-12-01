// AI SKILL 分包：镜像一致性 + 官方限额 + 契约对齐
//
// 三类容易静默失效的问题：
// ① 主包 domain 改了、`skills/icar/lib` 没同步 → AI 算出的数字和 App 不一致；
// ② mcp.json 里声明的接口名与 index.ts 注册的不一致 → 模型能"看到"却调不到；
// ③ 超过官方体积限额（AGENTS.md 10KB / SKILL.md 16KB / mcp.json 24KB / page-meta 8KB）
//    → 上传或运行时被截断，且不会有明确报错。
const fsx = require('fs') as any;
const pathx = require('path') as any;
const BufferCtor: any = require('buffer').Buffer;

function read(rel: string): string {
  return fsx.readFileSync(rel, 'utf-8');
}

function bytes(text: string): number {
  return BufferCtor.byteLength(text, 'utf8');
}

function exists(rel: string): boolean {
  return fsx.existsSync(rel);
}

/** 需要与主包保持逐字节一致的镜像文件（与 scripts/sync-skill-lib.js 的 FILES 对应） */
const MIRRORED = [
  'types/models.ts',
  'utils/number.ts',
  'utils/date.ts',
  'utils/id.ts',
  'domain/fuel.service.ts',
  'domain/stats.service.ts',
  'domain/maintain.service.ts',
  'domain/date-range.ts'
];

describe('SKILL 数据层镜像一致性（skills-src，TS 源）', () => {
  it.each(MIRRORED)('%s 与主包逐字节一致', rel => {
    const source = read(rel);
    const copy = read(`skills-src/icar/lib/${rel}`);
    expect(copy).toBe(source);
  });

  it('镜像目录里没有多余文件（避免同步脚本漏删）', () => {
    const dirs = ['types', 'utils', 'domain'];
    const actual: string[] = [];
    for (const d of dirs) {
      const dir = pathx.join('skills-src/icar/lib', d);
      for (const name of fsx.readdirSync(dir)) {
        actual.push(`${d}/${name}`);
      }
    }
    expect(actual.sort()).toEqual(MIRRORED.slice().sort());
  });
});

describe('编译产物（skills/icar 下必须是纯 JS）', () => {
  const RUNTIME_JS = [
    'skills/icar/index.js',
    'skills/icar/apis/queryStats.js',
    'skills/icar/apis/queryMaintain.js',
    'skills/icar/apis/addCost.js',
    'skills/icar/lib/store.js'
  ];

  it('运行时文件全部存在，且没有任何 .ts 残留（真机会把 .ts 当 JS 加载并报 Invalid token）', () => {
    for (const f of RUNTIME_JS) {
      expect(fsx.existsSync(f)).toBe(true);
    }
    const tsFiles = walkTs('skills');
    expect(tsFiles).toEqual([]);
  });

  function walkTs(dir: string): string[] {
    const out: string[] = [];
    if (!fsx.existsSync(dir)) return out;
    for (const e of fsx.readdirSync(dir, { withFileTypes: true })) {
      const full = `${dir}/${e.name}`;
      if (e.isDirectory()) out.push(...walkTs(full));
      else if (e.name.endsWith('.ts')) out.push(full);
    }
    return out;
  }

  it('产物头部是合法 CommonJS（不是 TS 原文）', () => {
    for (const f of RUNTIME_JS) {
      const src = read(f);
      expect(src).toContain('"use strict"');
      expect(src).not.toMatch(/^\s*import\s|\binterface\s+\w+\s*\{/);
    }
  });
});

describe('官方体积限额', () => {
  it('AGENTS.md ≤ 10000 字节', () => {
    expect(bytes(read('AGENTS.md'))).toBeLessThanOrEqual(10000);
  });

  it('SKILL.md ≤ 16000 字节', () => {
    expect(bytes(read('skills/icar/SKILL.md'))).toBeLessThanOrEqual(16000);
  });

  it('mcp.json ≤ 24000 字节（剔除 outputSchema 与空白后计算）', () => {
    const json = JSON.parse(read('skills/icar/mcp.json'));
    for (const api of json.apis) delete api.outputSchema;
    const compact = JSON.stringify(json).replace(/\s+/g, '');
    expect(bytes(compact)).toBeLessThanOrEqual(24000);
  });

  it('page-meta.json ≤ 8000 字节', () => {
    expect(bytes(read('agent/page-meta.json'))).toBeLessThanOrEqual(8000);
  });
});

describe('契约对齐：mcp.json ↔ index.ts ↔ app.json', () => {
  const mcp = JSON.parse(read('skills/icar/mcp.json'));
  // TS 源在 skills-src；产物在 skills（契约测试校验源码，产物另由冒烟脚本守护）
  const indexSrc = read('skills-src/icar/index.ts');
  const appJson = JSON.parse(read('app.json'));

  it('声明的接口名与注册的接口名完全一致', () => {
    const declared = mcp.apis.map((a: any) => a.name).sort();
    // ES2017 lib 没有 matchAll，用 match + 字符串裁剪
    const registered = (indexSrc.match(/registerAPI\('[^']+'/g) || [])
      .map(s => s.replace("registerAPI('", '').replace("'", ''))
      .sort();
    expect(registered).toEqual(declared);
    expect(declared).toEqual([
      'addCar',
      'addCost',
      'addMaintain',
      'addRefuel',
      'queryCarDetail',
      'queryCars',
      'queryExpiring',
      'queryFaq',
      'queryMaintain',
      'queryRecords',
      'queryStats',
      'updateCar'
    ]);
  });

  it('每个接口都有 name / description / inputSchema（对象）', () => {
    for (const api of mcp.apis) {
      expect(typeof api.name).toBe('string');
      expect(api.description.length).toBeGreaterThan(10);
      expect(api.inputSchema.type).toBe('object');
    }
  });

  it('page-link 字段必须配同级 x-link-text-field，且指向 string 字段', () => {
    for (const api of mcp.apis) {
      const props = api.outputSchema && api.outputSchema.properties;
      if (!props) continue;
      for (const [key, schema] of Object.entries<any>(props)) {
        if (schema.format !== 'page-link') continue;
        expect(schema.type).toBe('string');
        const textField = schema['x-link-text-field'];
        expect(typeof textField).toBe('string');
        expect(props[textField]).toBeTruthy();
        expect(props[textField].type).toBe('string');
        expect(key).not.toBe(textField);
      }
    }
  });

  it('app.json 的 skill path 与 createSkill 的入参一致', () => {
    const skill = appJson.agent.skills[0];
    expect(skill.path).toBe('skills/icar');
    // index.ts 用常量 SKILL_PATH 传入，两者必须同值
    expect(indexSrc).toContain(`const SKILL_PATH = '${skill.path}'`);
    expect(indexSrc).toContain('createSkill(SKILL_PATH)');
  });

  it('app.json 配了独立分包与按需注入', () => {
    expect(appJson.lazyCodeLoading).toBe('requiredComponents');
    const pkg = appJson.subPackages.find((p: any) => p.root === 'skills');
    expect(pkg).toBeTruthy();
    expect(pkg.independent).toBe(true);
  });

  it('app.json 引用的 AGENTS.md / page-meta.json 都真实存在', () => {
    expect(exists(appJson.agent.instruction)).toBe(true);
    expect(exists(appJson.agent.pageMetadata)).toBe(true);
  });
});

describe('原子接口的边界行为', () => {
  const addCostSrc = read('skills-src/icar/apis/addCost.ts');
  const queryStatsSrc = read('skills-src/icar/apis/queryStats.ts');

  it('addCost 金额非法时先追问，不默认成 0 元', () => {
    expect(addCostSrc).toContain('缺少有效金额');
    expect(addCostSrc).toContain('amount <= 0');
  });

  it('addCost 写库后回读确认，再宣布成功', () => {
    expect(addCostSrc).toContain("list<Cost>('costs')");
    expect(addCostSrc).toContain('写入本地存储失败');
  });

  it('queryStats 复用主包 buildStats，而不是本地重写公式', () => {
    expect(queryStatsSrc).toContain('buildStats');
    expect(queryStatsSrc).not.toMatch(/costs\.reduce|amount\s*\//);
  });
});

describe('评测集自检：文件格式（2026-12-01 上传报「格式错误」）', () => {
  // 平台 schema 只认 intent + tags。我加了个 note 字段（给未注册用例写说明），
  // 上传直接报「当前文件格式存在错误」——第 10 次检测通过时没有这个字段。
  it('每条用例只有 intent 和 tags 两个字段', () => {
    const json = JSON.parse(read('docs/ai-eval/eval-cases.json'));
    const bad: string[] = [];
    json.cases.forEach((c: any, i: number) => {
      const extra = Object.keys(c).filter(k => k !== 'intent' && k !== 'tags');
      if (extra.length) bad.push(`第 ${i + 1} 条：${extra.join(', ')}`);
    });
    expect(bad).toEqual([]);
  });

  it('没有空 tags 数组（空数组应整个省略）', () => {
    const json = JSON.parse(read('docs/ai-eval/eval-cases.json'));
    const empty = json.cases.filter((c: any) => Array.isArray(c.tags) && c.tags.length === 0);
    expect(empty).toEqual([]);
  });

  it('文件是合法 JSON、无 BOM、无控制字符', () => {
    const buf = fsx.readFileSync('docs/ai-eval/eval-cases.json');
    // 无 BOM
    expect(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf).toBe(false);
    const text = buf.toString('utf8');
    expect(text.match(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g)).toBeNull();
    expect(() => JSON.parse(text)).not.toThrow();
  });
});

describe('评测集自检：未注册用例（平台动态判定，2026-12-01 两次反转）', () => {
  /**
   * 这块的判定权在平台，且**会随小程序能力变化而反转**：
   *   - 第 10 次检测：判定「涉及私有数据」→ 要求正好 2 条未注册用例（0 条直接不通过）
   *   - 第 11 次检测：判定「不要求」→ 反过来建议去掉 unregistered 标记
   *
   * 所以本地只做**一致性**校验，不强制条数：
   *   有未注册用例 → 必须 1 条 private_data + 1 条 product_service，上限 2 条
   *   没有 → 也合法（平台判定不需要时就是这种状态）
   */
  it('若存在未注册用例，必须 private_data 与 product_service 各一条且不超 2 条', () => {
    const json = JSON.parse(read('docs/ai-eval/eval-cases.json'));
    const unreg = json.cases.filter((c: any) => (c.tags || []).includes('unregistered'));

    if (unreg.length === 0) {
      // 平台判定不要求 → 空是合法的
      expect(unreg.length).toBe(0);
      return;
    }

    expect(unreg.length).toBeLessThanOrEqual(2);
    const tagsOf = (c: any) => c.tags || [];
    expect(unreg.some((c: any) => tagsOf(c).includes('private_data'))).toBe(true);
    expect(unreg.some((c: any) => tagsOf(c).includes('product_service'))).toBe(true);
    // 一条只能选一种类型
    unreg.forEach((c: any) => {
      const both = tagsOf(c).includes('private_data') && tagsOf(c).includes('product_service');
      expect(both).toBe(false);
    });
  });

  it('「导出备份」是普通正例（AI 的 queryFaq 能答），不应标 unregistered', () => {
    const json = JSON.parse(read('docs/ai-eval/eval-cases.json'));
    const backup = json.cases.find((c: any) => c.intent.includes('导出成备份文件'));
    expect(backup).toBeTruthy();
    expect(backup.tags || []).not.toContain('unregistered');
    // queryFaq 的关键词必须能命中它，否则这条会答不出
    const faq = read('skills-src/icar/apis/queryFaq.ts');
    expect(faq).toContain("'导出'");
  });

  it('「换界面皮肤」已移除（AI 侧无此能力，作为正例或负例都不合适）', () => {
    const json = JSON.parse(read('docs/ai-eval/eval-cases.json'));
    const skin = json.cases.find((c: any) => c.intent.includes('界面皮肤'));
    expect(skin).toBeUndefined();
  });

  it('负例仍在 8~10 条', () => {
    const json = JSON.parse(read('docs/ai-eval/eval-cases.json'));
    const neg = json.cases.filter((c: any) => (c.tags || []).includes('negative'));
    expect(neg.length).toBeGreaterThanOrEqual(8);
    expect(neg.length).toBeLessThanOrEqual(10);
  });
});

describe('评测集自检：复杂用例占比（2026-11-29 被驳回过一次）', () => {
  it('复杂用例占比 ≥29%（平台按「一句里 ≥4 个可核验信息点」判定）', () => {
    const json = JSON.parse(read('docs/ai-eval/eval-cases.json'));
    const positive = json.cases.filter(
      (c: any) => !(c.tags || []).includes('negative') && !(c.tags || []).includes('unregistered')
    );

    const RULES: RegExp[] = [
      /今年|去年|这一年|上个月|这个月|本月|最近|前几天|前阵子|国庆|2026|周[一二三四五六日天]|昨天|今天|前天|天/,
      /加油|油钱|油费|电费|充电|洗车|停车|高速|过路|保险|保养|空气滤芯|空调滤芯|机油机滤|机油|轮胎|刹车油|记录仪|罚款|支出|花费|多少钱|成本/,
      /我的 CRV|小鹏 P7|唐 DM-i|同事的车|同事的卡罗拉|老婆|老王的|哪辆|几辆车|我的车|车库里/,
      /几笔|几次|多少笔|多少项|几项|几个|一共|分别|各|对比|哪个月更多|哪个更急|谁先|差多少|停了/,
      /备注|去机场|国贸|商场|地下|4S|92 号|单价|原价|实际付|占多少|几成|占几成/,
      /顺便|然后|另外|以及|呢？/,
      /公里|km|百公里|油耗|电耗|每公里|有效里程|剩余|充了多少度|跑了多少/
    ];

    const count = (t: string) => {
      let n = RULES.filter(re => re.test(t)).length;
      if ((t.match(/？|\?/g) || []).length >= 2) n += 1;
      return n;
    };
    const complex = positive.filter((c: any) => count(c.intent) >= 4);
    const ratio = complex.length / positive.length;
    expect(ratio).toBeGreaterThanOrEqual(0.29);
  });

  it('车名提及率不因改写而上升（CRV 维持在 20% 以内）', () => {
    const json = JSON.parse(read('docs/ai-eval/eval-cases.json'));
    const positive = json.cases.filter((c: any) => !(c.tags || []).includes('negative'));
    const crv = positive.filter((c: any) => c.intent.includes('CRV')).length;
    expect(crv / positive.length).toBeLessThanOrEqual(0.2);
  });
});
