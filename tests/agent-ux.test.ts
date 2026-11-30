// 接力落点的三个体验约定
//
// 评测轨迹里的三句吐槽对应这三条：①「调出来一个空白的记录页」②「没滑到加油那里」
// ③「待处理里还是一堆正常项」。用文件级断言锁住，防止以后改页面时又丢。
const fsx2 = require('fs') as any;

const read = (p: string): string => fsx2.readFileSync(p, 'utf-8');

describe('接力落点：记录页接参数', () => {
  it('records 页面解析 carName / category / start / end', () => {
    const ts = read('pages/records/index.ts');
    expect(ts).toContain('q.carName');
    expect(ts).toContain('q.category');
    expect(ts).toContain('q.start');
    expect(ts).toContain('filterText');
  });

  it('有筛选时给出可清除的提示条', () => {
    const wxml = read('pages/records/index.wxml');
    expect(wxml).toContain('filterText');
    expect(wxml).toContain('onClearFilter');
  });
});

describe('接力落点：总览页按分类定位', () => {
  it('解析 focus=category&cat=xx 并滚动到分类卡', () => {
    const ts = read('pages/summary/index.ts');
    expect(ts).toContain('focusCat');
    expect(ts).toContain('pageScrollTo');
    expect(ts).toContain("'#catCard'");
    const wxml = read('pages/summary/index.wxml');
    expect(wxml).toContain('id="catCard"');
  });
});

describe('全车保养页：待处理不显示正常项', () => {
  it('pending 筛选下只渲染非 ok 项（不再靠置灰）', () => {
    const wxml = read('pages/maintain-all/index.wxml');
    expect(wxml).toMatch(/filter === 'all' \|\| mnt\.level !== 'ok'/);
    expect(wxml).not.toContain('item-dim');
  });
});

describe('评测遗留两处：类型徽标与 0 里程引导', () => {
  it('各车明细显示能量类型（「哪些车是混动」要能在页面上看到）', () => {
    const wxml = read('pages/summary/index.wxml');
    expect(wxml).toContain('car-type');
    expect(wxml).toContain('typeText');

    const ts = read('pages/summary/index.ts');
    expect(ts).toContain("'混动'");
    expect(ts).toContain("'纯电'");
  });

  it('0 里程的车在详情页给补录入口，而不是整页 0', () => {
    const wxml = read('pages/vehicle-detail/index.wxml');
    expect(wxml).toContain('mileages === 0');
    expect(wxml).toContain('mileage-hint');
    expect(wxml).toContain('bindtap="onEditCar"');
  });
});

describe('写操作落点分流（mcp 一个接口只能声明一个 landing 页，靠参数分流）', () => {
  it('records 页处理 ask=1 / go=maintain-manage / new=1', () => {
    const ts = read('pages/records/index.ts');
    // 追问轮：转「我的车辆」，不能停在记录页
    expect(ts).toContain("q.ask === '1'");
    expect(ts).toContain("'/pages/index/index'");
    // 保养项缺失：转保养项管理
    expect(ts).toContain("'maintain-manage'");
    // 刚记完：滚到最新一条
    expect(ts).toContain('_scrollNew');
    expect(ts).toContain('pageScrollTo');
    // 接力带的 id 是编码过的，必须解码，否则查不到车、列表空态
    // 统一走 safeDecode：三层来源解码状态不一致，裸 decode 遇到含 % 的车名会抛错白屏
    expect(ts).toContain('safeDecode(q.id)');
  });
});

describe('我的车辆：能量类型要能在列表里看到', () => {
  it('car 列表项带 energyText，模板渲染它', () => {
    const ts = read('pages/index/index.ts');
    expect(ts).toContain('energyText');
    expect(ts).toContain("'混动'");

    const wxml = read('pages/index/index.wxml');
    expect(wxml).toContain('item.energyText');
  });
});

describe('保养页按项定位（focus=item）', () => {
  it('支持 name 参数：切到「全部」并滚到该项、加高亮类', () => {
    const ts = read('pages/maintain-all/index.ts');
    expect(ts).toContain('_focusName');
    expect(ts).toContain('pageScrollTo');
    expect(ts).toContain('focusKey');

    const wxml = read('pages/maintain-all/index.wxml');
    expect(wxml).toContain('item-focus');
    expect(wxml).toContain('id="{{mnt.anchor}}"');
  });
});

describe('保险 / 年检到期在详情页可见', () => {
  it('详情页渲染到期行，未设置时整行不显示', () => {
    const wxml = read('pages/vehicle-detail/index.wxml');
    expect(wxml).toContain('insuranceText');
    expect(wxml).toContain('inspectText');
    expect(wxml).toContain('expire-row');

    const ts = read('pages/vehicle-detail/index.ts');
    expect(ts).toContain('expireTextOf');
  });
});

describe('第五轮修复：保养聚焦与记录页上下文', () => {
  it('保养页：接力按车过滤 + 缺项说明 + 默认全部视图', () => {
    const ts = read('pages/maintain-all/index.ts');
    // 只看这辆车，不再给全车列表
    expect(ts).toContain('viewGroups = [target]');
    // 没有这一项时说明「现有：…」
    expect(ts).toContain('focusHint');
    // 接力进入默认「全部」，与回答口径一致
    expect(ts).toContain('fromAgent');

    const wxml = read('pages/maintain-all/index.wxml');
    expect(wxml).toContain('focusHint');
  });

  it('记录页：页头显示车名·Tab，车找不到时给出口', () => {
    const ts = read('pages/records/index.ts');
    expect(ts).toContain('headerText');
    expect(ts).toContain('carMissing');
    expect(ts).toContain('onGoCars');

    const wxml = read('pages/records/index.wxml');
    expect(wxml).toContain('page-header');
    expect(wxml).toContain('missing-bar');
  });

  it('详情页：加车/改名后显示承接提示', () => {
    const ts = read('pages/vehicle-detail/index.ts');
    expect(ts).toContain('agentTip');
    expect(ts).toContain("intent === 'add'");
    const wxml = read('pages/vehicle-detail/index.wxml');
    expect(wxml).toContain('agent-tip');
  });
});

describe('第六轮：单车统计落点与保险到期展示', () => {
  it('summary 页带 id 时重定向到单车统计页（接口只能声明一个 landing 页）', () => {
    const ts = read('pages/summary/index.ts');
    expect(ts).toContain('singleId');
    expect(ts).toContain('wx.redirectTo');
    expect(ts).toContain('/pages/statistics/index?');
    // 必须带区间过去，否则单车页回到默认「全部」
    expect(ts).toContain('range=');
  });

  it('保养页展示保险/年检到期（不在保养项里，得单独读车辆档案）', () => {
    const ts = read('pages/maintain-all/index.ts');
    expect(ts).toContain('insuranceExpire');
    expect(ts).toContain('inspectExpire');
    expect(ts).toContain('expiring');

    const wxml = read('pages/maintain-all/index.wxml');
    expect(wxml).toContain('expire-card');
  });
});

describe('第七批：总览同比 + 具体保养项定位', () => {
  it('总览页有同比/环比（去年、上个月），并渲染在指标卡下方', () => {
    const ts = read('pages/summary/index.ts');
    expect(ts).toContain('prevRangeOf');
    expect(ts).toContain('compareText');
    // 年→去年、月→上个月，跨年要回退
    expect(ts).toContain("label: '去年'");
    expect(ts).toContain("label: '上个月'");

    const wxml = read('pages/summary/index.wxml');
    expect(wxml).toContain('compareText');
    expect(wxml).toContain('compare-line');
  });

  it('SKILL 要求问到具体保养项时传 itemName', () => {
    const md = read('skills/icar/SKILL.md');
    expect(md).toContain('itemName');
  });
});

describe('界面四项改造（2026-11-29）', () => {
  it('车辆统计页：支持任意区间（第 4 个维度 + 起止日期）', () => {
    const wxml = read('pages/statistics/index.wxml');
    expect(wxml).toContain('data-type="custom"');
    expect(wxml).toContain('mode="date"');
    expect(wxml).toContain('onStartDateChange');

    const ts = read('pages/statistics/index.ts');
    expect(ts).toContain("rangeType === 'custom'");
    expect(ts).toContain('parseDate');
    // 区间点击后要有默认值，不能给两个空 picker
    expect(ts).toContain('onStartDateChange');
  });

  it('设置页底部不再重复显示版本号', () => {
    const wxml = read('pages/user/index.wxml');
    expect(wxml).not.toContain('class="version"');
    const wxss = read('pages/user/index.wxss');
    expect(wxss).not.toMatch(/^\.version\s*\{/m);
  });

  it('车辆详情头部显示服役天数，购车日缺失时不显示', () => {
    const ts = read('pages/vehicle-detail/index.ts');
    expect(ts).toContain('serviceDaysSince');
    expect(ts).toContain('buildMileageLine');
    // null 时只给里程，不出现「已服役 0 天」
    expect(ts).toContain('days === null ? base');

    const wxml = read('pages/vehicle-detail/index.wxml');
    expect(wxml).toContain('mileageLine');
  });

  it('记录页普通用户筛选：入口 + 面板 + 复用同一套 _filter', () => {
    const ts = read('pages/records/index.ts');
    expect(ts).toContain('onOpenFilter');
    expect(ts).toContain('onApplyFilter');
    expect(ts).toContain('resolvePickRange');
    // 类别只对支出 Tab 生效
    expect(ts).toContain("activeTab === 'cost' ? this.data.pickCategories");

    const wxml = read('pages/records/index.wxml');
    expect(wxml).toContain('filter-entry');
    expect(wxml).toContain('filter-sheet');
    expect(wxml).toContain('pick-on');
  });
});

describe('统计页日期换行 + 支出类别多选', () => {
  it('区间日期独占一行，不再挤在 tab 右侧', () => {
    const wxml = read('pages/statistics/index.wxml');
    expect(wxml).toContain('range-dates');
    // date picker 必须落在 range-bar 之外（range-pickers 里只剩年月）
    const pickersBlock = wxml.split('class="range-pickers"')[1].split('</view>')[0];
    expect(pickersBlock).not.toContain('mode="date"');
  });

  it('类别多选：数据是数组、过滤按「命中任一」、chips 读 item.on', () => {
    const ts = read('pages/records/index.ts');
    expect(ts).toContain('pickCategories: [] as string[]');
    expect(ts).toContain('picked.some(k => name.includes(k))');
    // 选中超过 2 个时筛选条不铺满
    expect(ts).toContain('等 ${categories.length} 类');

    const wxml = read('pages/records/index.wxml');
    expect(wxml).toContain("{{item.on ? 'pick-on' : ''}}");
    expect(wxml).toContain('可多选');
  });
});

describe('记录页参数兼容（「小鹏 P7 上个月支出」要落在支出 Tab）', () => {
  it('兼容 tab / type 两种写法，end 扩到当天 23:59', () => {
    const ts = read('pages/records/index.ts');
    // 早期接口只传 type=cost，不兼容就会落到「加油」
    expect(ts).toContain("q.tab || q.type");
    // 区间兼容 rangeType+年月
    // 区间解析统一收口到 parsePageRange（三处复制粘贴曾同时漏判 rangeType=all）
    expect(ts).toContain('parsePageRange(q)');
    // end 必须扩到当天 23:59，否则会漏掉月末最后一天
    const dateUtil = read('utils/date.ts');
    expect(dateUtil).toContain('setHours(23, 59, 59, 999)');
  });
});

describe('记录页「全部」Tab（没说类型时不猜成加油）', () => {
  it('TabKey 含 all，合并流水按时间倒序，页头 Tab 名随车型', () => {
    const ts = read('pages/records/index.ts');
    expect(ts).toContain("type TabKey = 'all' |");
    expect(ts).toContain('mergedRecords');
    expect(ts).toContain('.sort((a, b) => b.ts - a.ts)');
    // 纯电车页头写「加油」是错的
    expect(ts).toContain("tab === 'fuel' ? recordNoun");

    const wxml = read('pages/records/index.wxml');
    expect(wxml).toContain('data-tab="all"');
    expect(wxml).toContain('merged-kind');
  });
});

describe('SKILL.md 与实现一致（2026-11-29 审稿）', () => {
  const md = read('skills/icar/SKILL.md');

  it('没有控制字符（PowerShell 反引号转义会插入 BEL）', () => {
    const bad = md.match(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g) || [];
    expect(bad).toEqual([]);
  });

  it('接口名拼写正确：没有独立的 ddMaintain', () => {
    expect(md.match(/(?<![A-Za-z])ddMaintain/g)).toBeNull();
    expect(md).toContain('`addMaintain`');
  });

  it('模糊时间只有一条口径：原样传 rangeText，不再教模型自己换算', () => {
    expect(md).toContain('模糊时间一律传 `rangeText`');
    // 旧文案「自己换算成具体日期」必须消失
    expect(md).not.toContain('自己换算成具体日期');
    expect(md).not.toContain('原样传**');
  });

  it('addCost 不再说「默认类别」（实际是反问）', () => {
    expect(md).not.toContain('接口会用默认类别');
    expect(md).not.toContain('已按 Y 记下');
    expect(md).toContain('匹配不上会返回可选列表');
  });

  it('四个写接口统一：多车没说也要调用接口拿接力', () => {
    expect(md).toContain('`addCost` / `addRefuel` / `addMaintain` / `updateCar`');
    // addMaintain 那条旧的「先问，不要调用」必须消失
    expect(md).not.toContain('多车没说 → 先问，不要调用');
  });

  it('三个新接口有使用说明小节', () => {
    expect(md).toContain('## queryExpiring · 到期提醒');
    expect(md).toContain('## queryCarDetail · 单车档案');
    expect(md).toContain('## queryFaq · 常见问题');
  });

  it('addRefuel / addMaintain 都写了 dateText 换算要求', () => {
    const fuel = md.slice(md.indexOf('## addRefuel'));
    const maintain = md.slice(md.indexOf('## addMaintain'));
    expect(fuel).toContain('`dateText`');
    expect(maintain).toContain('`dateText`');
  });
});

describe('第七轮 UI：分类专项页 + 保养页多车对比', () => {
  it('分类专项页已注册并渲染关键字段', () => {
    const app = JSON.parse(require('fs').readFileSync('app.json', 'utf-8'));
    expect(app.pages).toContain('pages/category/index');

    const wxml = read('pages/category/index.wxml');
    expect(wxml).toContain('categoryName');
    expect(wxml).toContain('totalText');
    expect(wxml).toContain('percentText');
    expect(wxml).toContain('carRows');

    const ts = read('pages/category/index.ts');
    expect(ts).toContain('resolveAgentParams');
  });

  it('总览页带 cat 时转发到分类专项页（mcp 只能声明一个 landing 页）', () => {
    const ts = read('pages/summary/index.ts');
    expect(ts).toContain('pages/category/index');
  });

  it('保养页支持 focusCars 多车对比', () => {
    const ts = read('pages/maintain-all/index.ts');
    expect(ts).toContain('_focusCars');
    expect(ts).toContain('focusCars');
    expect(ts).toContain('对比');
  });

  it('记录页 ask=1 带 carId 时直接进记账页', () => {
    const ts = read('pages/records/index.ts');
    expect(ts).toContain('pages/entry/index?carId=');
  });
});

describe('落点链路守卫', () => {
  it('summary 页同时认 id 与 carId（query 没送达时靠 payload 兜底）', () => {
    const src = read('pages/summary/index.ts');
    expect(src).toMatch(/q\.id\s*\|\|\s*q\.carId/);
    expect(src).toContain('/pages/statistics/index?');
  });

  it('payload 映射表包含 focusCars（多车对比参数不能被丢掉）', () => {
    const src = read('utils/agent-handoff.ts');
    expect(src).toContain("['focusCars', 'focusCars']");
  });
});

describe('第八轮修复：记录页空白 + 演示数据版本', () => {
  it('记录页：连 carId 都没有时也要有提示，不能一片空白', () => {
    const ts = read('pages/records/index.ts');
    expect(ts).toMatch(/carMissing:\s*carMissing\s*\|\|\s*!carId/);

    const wxml = read('pages/records/index.wxml');
    expect(wxml).toContain('这里还没有记录');
  });

  it('演示数据有版本号：版本变了会清掉旧演示数据重注', () => {
    const ts = read('services/demo-seed.service.ts');
    expect(ts).toContain('DEMO_DATA_VERSION');
    expect(ts).toContain('demoDataVersion');
    expect(ts).toContain('clearDemoData');
    // 只删清单里的 id，不按「表里所有数据」删（会误伤真实数据）
    expect(ts).toContain('demoDataIds');
  });
});
