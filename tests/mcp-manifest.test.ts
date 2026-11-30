// 守卫：mcp.json 结构完整性 + 体积
//
// 踩过的两个坑（用户实测「AI 说没有原子服务」）：
//   ① 我删了 queryCars 的 outputSchema.pagePath 却留下 linkText——孤儿字段。
//      linkText 的语义依赖 pagePath（x-link-text-field 指向它），
//      不合规的声明可能让平台把整份 mcp.json 判为无效 → AI 看不到任何接口，
//      只能靠 SKILL 知识库作答，回复就是「没有直接查询的原子服务」。
//   ② 原始体积 26.39 KB 超 24 KB 限制。中文描述占大头（UTF-8 每字 3 字节），
//      必须按**字节数**而非字符数校验。
const fsx = require('fs') as any;
const read = (p: string): string => fsx.readFileSync(p, 'utf-8');

const MCP = 'skills/icar/mcp.json';
const LIMIT_BYTES = 24 * 1024; // 24 KB

describe('mcp.json 结构与体积', () => {
  const raw = fsx.readFileSync(MCP);
  const json = JSON.parse(raw.toString('utf8'));

  it('体积在 24 KB 以内（按字节，不是字符）', () => {
    const bytes = raw.length;
    expect(bytes).toBeLessThanOrEqual(LIMIT_BYTES);
  });

  it('12 个接口齐全', () => {
    expect(json.apis.length).toBe(12);
    const names = json.apis.map((a: any) => a.name).sort();
    expect(names).toEqual(
      [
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
      ].sort()
    );
  });

  it('每个接口的 _meta.ui.pagePath 都指向真实存在的页面', () => {
    const bad: string[] = [];
    for (const a of json.apis) {
      const p = a._meta && a._meta.ui && a._meta.ui.pagePath;
      if (typeof p !== 'string' || !p) {
        bad.push(`${a.name}: 缺 pagePath`);
        continue;
      }
      if (!fsx.existsSync(p.replace(/^\//, '') + '.json')) {
        bad.push(`${a.name}: ${p} 页面不存在`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('outputSchema 里 linkText 与 pagePath 必须成对（孤儿字段会让整份声明作废）', () => {
    const bad: string[] = [];
    for (const a of json.apis) {
      const props = a.outputSchema && a.outputSchema.properties;
      if (!props) continue;
      const hasLink = 'linkText' in props;
      const hasPage = 'pagePath' in props;
      if (hasLink !== hasPage) {
        bad.push(`${a.name}: linkText=${hasLink} pagePath=${hasPage}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('声明为 page-link 的 pagePath 必须带 x-link-text-field', () => {
    const bad: string[] = [];
    for (const a of json.apis) {
      const p = a.outputSchema && a.outputSchema.properties && a.outputSchema.properties.pagePath;
      if (p && p.format === 'page-link' && !p['x-link-text-field']) {
        bad.push(a.name);
      }
    }
    expect(bad).toEqual([]);
  });

  it('queryStats 声明了 categoryName（否则「今年加油花了多少」只能给总支出）', () => {
    const a = json.apis.find((x: any) => x.name === 'queryStats');
    expect(a.inputSchema.properties.categoryName).toBeTruthy();
    expect(a.inputSchema.properties.categoryName.description).toContain('必传');
  });

  it('queryStats 落在分类专项页（带分类时要能看到该分类明细）', () => {
    const a = json.apis.find((x: any) => x.name === 'queryStats');
    expect(a._meta.ui.pagePath).toBe('pages/category/index');
  });

  it('参数描述保留了行为约束（不要猜 / 必传 / 会怎样错）', () => {
    const stats = json.apis.find((x: any) => x.name === 'queryStats');
    const props = stats.inputSchema.properties;
    // rangeText：不能让模型自己算天数
    expect(props.rangeText.description).toContain('不要自己算天数');
    // carName：多车不传会返回全车合计，模型得知道
    expect(props.carName.description).toContain('全车合计');

    const fuel = json.apis.find((x: any) => x.name === 'addRefuel');
    // isFull 传错油耗就废了
    expect(fuel.inputSchema.properties.isFull.description).toContain('油耗就废了');
  });
});
