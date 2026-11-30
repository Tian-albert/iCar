// 守卫：演示数据迁移不能误伤用户数据
//
// 踩过的坑（2026-11-30，用户报「明明有这辆车，AI 说查无此车」）：
//   上一版用 collectDemoIds 收集「注入后库里**全部** id」当演示数据清单，
//   于是用户自己加的车也被算了进去；下一次版本迁移时被一并软删。
//   同时重新注入前没清干净，又造出第二辆同名车 → resolveCarStrict 判 ambiguous。
//
// 这组测试锁住三条：
//   ① 清理只认清单里的 id，清单缺失时**不动任何数据**
//   ② seedDemoData 返回的是「自己造的那几辆」，不是库里全部
//   ③ 同名车会被合并（保留最早的，记录改挂），不再出现「对应多辆车」
const fsx = require('fs') as any;

const read = (p: string): string => fsx.readFileSync(p, 'utf-8');

describe('演示数据迁移的安全性', () => {
  const src = read('services/demo-seed.service.ts');

  it('没有「收集库里全部 id」的实现', () => {
    // collectDemoIds 会把用户的真实车辆也算进演示数据，下次迁移被误删
    expect(src).not.toContain('function collectDemoIds');
    expect(src).not.toContain('collectDemoIds(storage)');
  });

  it('清单缺失时不做清理，只对齐版本号', () => {
    // hasManifest 判断 + stale && !hasManifest 分支
    expect(src).toContain('hasManifest');
    expect(src).toMatch(/if \(stale && !hasManifest\)/);
    // 该分支必须 return false（没有注入，也没删东西）
    const branch = src.slice(src.indexOf('if (stale && !hasManifest)'));
    expect(branch.slice(0, 400)).toContain('return false');
  });

  it('seedDemoData 返回自己造的 id，不是库里全部', () => {
    expect(src).toMatch(/function seedDemoData\(storage: StorageAdapter\): Record<string, string\[\]>/);
    // 车辆清单必须显式只列三辆种子车
    expect(src).toContain('cars: [crv.sourceId, p7.sourceId, tang.sourceId]');
    // 其它表按 carSourceId 过滤，不是全表
    expect(src).toContain("includes(c.carSourceId || '')");
  });

  it('同名车辆会被合并（保留最早的，记录改挂）', () => {
    expect(src).toContain('dedupeCarsByName');
    expect(src).toContain('group.slice(1)');
    // 记录不能变孤儿：改挂到保留的那辆
    expect(src).toContain('carSourceId: keep.sourceId');
    // 车本身软删，不是硬删
    expect(src).toContain("storage.softDelete('cars', dup.sourceId)");
  });

  it('启动时会先自愈一次同名车', () => {
    // dedupeCarsByName 必须在 seedDemoDataIfNeeded 里被调用（且在三道闸之后）
    const idx = src.indexOf('dedupeCarsByName(storage)');
    expect(idx).toBeGreaterThan(0);
    const fnStart = src.indexOf('export function seedDemoDataIfNeeded');
    expect(idx).toBeGreaterThan(fnStart);
  });
});

describe('分类页样式齐全（避免「只有文字没排版」）', () => {
  it('wxml 用到的每个 class 都有样式定义', () => {
    const wxml = read('pages/category/index.wxml');
    const appWxss = read('app.wxss');
    const pageWxss = read('pages/category/index.wxss');

    const used = new Set<string>();
    const re = /class="([^"]*)"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(wxml))) {
      m[1].split(/\s+/).forEach(c => {
        const t = c.trim();
        if (t && !t.includes('{{')) used.add(t);
      });
    }

    const defined = new Set<string>();
    for (const css of [appWxss, pageWxss]) {
      const r = /\.([a-zA-Z][\w-]*)/g;
      let x: RegExpExecArray | null;
      while ((x = r.exec(css))) defined.add(x[1]);
    }

    const missing = [...used].filter(c => !defined.has(c));
    expect(missing).toEqual([]);
  });
});
