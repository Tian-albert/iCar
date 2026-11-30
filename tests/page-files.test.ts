// 守卫：**每个注册页面都必须有配套文件**
//
// 踩过的坑：新建 pages/category 时只写了 .ts / .wxml / .wxss，漏了 .json，
// 微信开发者工具直接拒绝注册该页面 →
//   「页面 [pages/category/index] 缺少 json 文件，无法注册为页面」
//   「Page "pages/category/index" has not been registered yet」
// 表现是**空白页**，而且只在开发者工具里报错（自测时看不出来）。
const fsx = require('fs') as any;

const APP_JSON = 'app.json';
const PAGES_DIR = 'pages';

describe('页面文件齐全性', () => {
  const app = JSON.parse(fsx.readFileSync(APP_JSON, 'utf8'));
  const pages: string[] = app.pages || [];

  it('app.json 里有页面', () => {
    expect(pages.length).toBeGreaterThan(0);
  });

  it('每个页面都有 .ts / .wxml / .wxss / .json 四个文件', () => {
    const missing: string[] = [];
    pages.forEach(p => {
      ['.ts', '.wxml', '.wxss', '.json'].forEach(ext => {
        if (!fsx.existsSync(`${p}${ext}`)) missing.push(`${p}${ext}`);
      });
    });
    expect(missing).toEqual([]);
  });

  it('每个页面的 .json 都能解析，且带 navigationBarTitleText', () => {
    const bad: string[] = [];
    pages.forEach(p => {
      const file = `${p}.json`;
      if (!fsx.existsSync(file)) return;
      try {
        const j = JSON.parse(fsx.readFileSync(file, 'utf8'));
        if (!j.navigationBarTitleText) bad.push(`${file} 缺 navigationBarTitleText`);
      } catch (e) {
        bad.push(`${file} 不是合法 JSON`);
      }
    });
    expect(bad).toEqual([]);
  });

  it('页面 json 里的 usingComponents 指向的组件都存在', () => {
    const bad: string[] = [];
    pages.forEach(p => {
      const file = `${p}.json`;
      if (!fsx.existsSync(file)) return;
      const j = JSON.parse(fsx.readFileSync(file, 'utf8'));
      const comps = j.usingComponents || {};
      Object.keys(comps).forEach(name => {
        const path = comps[name];
        if (typeof path !== 'string' || !path.startsWith('/')) {
          bad.push(`${file} 的 ${name} 路径异常：${path}`);
          return;
        }
        // /components/x/index → components/x/index.wxml
        const rel = path.replace(/^\//, '');
        if (!fsx.existsSync(`${rel}.wxml`)) bad.push(`${file} 的 ${name} → ${rel}.wxml 不存在`);
      });
    });
    expect(bad).toEqual([]);
  });
});
