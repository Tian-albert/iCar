// 守卫：分类明细页 v2 + 两个普通用户入口 + 分页
//
// 这组改动有三处容易被误改坏：
//   ① 总览页分类行的箭头必须用 catchtap（否则点箭头会同时触发整行高亮）
//   ② 整行 bindtap 必须保留（环图联动的入口）
//   ③ 全部明细页必须分页（每屏 10 条），不能一次渲染几百条
const fsx = require('fs') as any;
const read = (p: string): string => fsx.readFileSync(p, 'utf-8');

describe('总览页分类行：箭头进明细，整行仍高亮', () => {
  const wxml = read('pages/summary/index.wxml');
  const ts = read('pages/summary/index.ts');

  it('箭头用 catchtap 阻断冒泡（否则会同时触发整行高亮）', () => {
    expect(wxml).toContain('catchtap="onTapCatDetail"');
  });

  it('整行仍保留 bindtap 做高亮 + 环图联动', () => {
    expect(wxml).toContain('bindtap="onTapCatRow"');
    expect(ts).toContain('onTapCatRow');
    expect(ts).toContain('activeCat');
  });

  it('跳转带上分类名与当前区间（否则明细页回落今年）', () => {
    expect(ts).toContain('onTapCatDetail');
    expect(ts).toContain('pages/category/index?');
    expect(ts).toMatch(/cat=\$\{encodeURIComponent\(name\)\}/);
    expect(ts).toContain('rangeType=');
  });

  it('分类行五段布局：比例条固定宽度 + 占比列 + 箭头热区', () => {
    const wxss = read('pages/summary/index.wxss');
    // 比例条不再 flex:1 抢宽度
    expect(wxss).toMatch(/\.cat-track\s*\{[^}]*flex:\s*0 0 88rpx/);
    // 占比列
    expect(wxss).toMatch(/\.cat-pct\s*\{/);
    // 箭头热区
    expect(wxss).toMatch(/\.cat-arrow\s*\{[^}]*flex:\s*0 0 56rpx/);
    // 长分类名省略，不能把箭头挤出去
    expect(wxss).toMatch(/\.cat-name\s*\{[^}]*text-overflow:\s*ellipsis/);
  });
});

describe('车辆详情页：分类支出入口', () => {
  const ts = read('pages/vehicle-detail/index.ts');
  const wxml = read('pages/vehicle-detail/index.wxml');

  it('聚合今年分类支出并渲染', () => {
    expect(ts).toContain('costCats');
    expect(wxml).toContain('costCats');
    expect(wxml).toContain('catc-row');
  });

  it('点箭头进分类明细，带 id（只看这辆车）', () => {
    expect(ts).toContain('onTapCostCat');
    expect(ts).toContain('pages/category/index?');
    // 必须带 id，否则会变成全车视图
    expect(ts).toMatch(/id=\$\{encodeURIComponent\(this\.data\.carId\)\}/);
  });
});

describe('分类全部明细页：分页每屏 10 条', () => {
  const ts = read('pages/category-all/index.ts');
  const wxml = read('pages/category-all/index.wxml');

  it('PAGE_SIZE 是 10，首屏只渲染 10 条', () => {
    expect(ts).toContain('const PAGE_SIZE = 10');
    // onShow 重读数据时保留已加载条数：下限是 PAGE_SIZE，上限是总数
    expect(ts).toMatch(/_shown = Math\.min\(/);
    expect(ts).toContain('Math.max(prevShown, PAGE_SIZE)');
  });

  it('触底每次追加 10 条，不是一次全加载', () => {
    expect(ts).toContain('onReachBottom');
    expect(ts).toMatch(/_shown = Math\.min\(shown \+ PAGE_SIZE/);
  });

  it('有「上拉加载更多 / 已全部加载」状态提示', () => {
    expect(wxml).toContain('上拉加载更多');
    expect(wxml).toContain('已全部加载');
  });

  it('按月分组（长列表更好找）', () => {
    expect(ts).toContain('monthLabel');
    expect(wxml).toContain('month-sep');
  });
});

describe('分类明细页 v2 结构', () => {
  const wxml = read('pages/category/index.wxml');

  it('Hero 卡承载金额，三小指标在下方', () => {
    expect(wxml).toContain('hero-amount');
    expect(wxml).toContain('hero-range');
    expect(wxml).toContain('mini-row');
  });

  it('占比进度条 + 按车拆分 + 最近 10 笔 + 全部入口', () => {
    expect(wxml).toContain('share-track');
    expect(wxml).toContain('car-bar-fill');
    expect(wxml).toContain('onOpenAll');
  });

  it('空态给出「其它分类」出口，而不是只有一句话', () => {
    expect(wxml).toContain('otherCats');
    expect(wxml).toContain('onPickOther');
  });
});
