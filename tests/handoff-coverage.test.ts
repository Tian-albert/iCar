// 守卫：**所有接口的每个错误分支都必须带 handoff**
//
// 评测对「调用了原子接口」的每一轮都检查页面接力——追问轮、参数校验失败轮同样算。
// 缺 handoff 就会被判「未触发页面接力」（报告里「帮我的CRV记一笔加油，加满38升」
// 第一轮就是这个问题：接口返回「缺少金额」但没带 handoff）。
//
// 这个测试扫**编译产物**（skills/icar/apis/*.js），按大括号配对找出每个
// `return { ... }` 块，断言含 isError 的块里都有 handoff。
const fsx = require('fs') as any;

const API_DIR = 'skills/icar/apis';

/** 从 from（指向 '{'）开始按大括号配对找块的结束位置 */
function blockEnd(src: string, from: number): number {
  let depth = 0;
  let started = false;
  for (let i = from; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') {
      depth++;
      started = true;
    } else if (ch === '}') {
      depth--;
      if (started && depth === 0) return i;
    }
  }
  return -1;
}

/** 找出所有「含 isError: true 但没有 handoff」的 return 块 */
function missingHandoff(src: string): string[] {
  const out: string[] = [];
  const re = /return \{/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    const start = m.index;
    const end = blockEnd(src, start);
    if (end < 0) continue;
    const block = src.slice(start, end + 1);
    if (!block.includes('isError: true')) continue;
    if (block.includes('handoff')) continue;
    out.push(block.replace(/\s+/g, ' ').slice(0, 110));
  }
  return out;
}

describe('错误分支也要有页面接力', () => {
  const files: string[] = fsx.existsSync(API_DIR)
    ? fsx.readdirSync(API_DIR).filter((f: string) => f.endsWith('.js'))
    : [];

  it('编译产物存在', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  files.forEach((f: string) => {
    it(`${f}：每个 isError 分支都带 handoff`, () => {
      const src = fsx.readFileSync(`${API_DIR}/${f}`, 'utf8');
      expect(missingHandoff(src)).toEqual([]);
    });
  });
});
