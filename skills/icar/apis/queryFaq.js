"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.queryFaq = queryFaq;
const FAQ = [
    {
        key: 'backup',
        keywords: ['备份', '导出', '换手机', '迁移', '数据丢'],
        q: '换手机 / 数据怎么备份',
        a: '数据只存在这台手机上。换手机前到「设置 → 数据导入导出」导出备份文件，在新手机上导入即可。'
    },
    {
        key: 'recycle',
        keywords: ['删错', '恢复', '回收站', '误删'],
        q: '删错了能恢复吗',
        a: '可以。「设置 → 回收站」里能找回近期删除的记录，超过保留期的就无法恢复了。'
    },
    {
        key: 'category',
        keywords: ['分类', '类别', '加一个', '改名字'],
        q: '怎么新增或修改支出分类',
        a: '到「设置 → 支出分类管理」可以新增、改名、隐藏分类；预置分类不建议删除，会影响历史统计。'
    },
    {
        key: 'fix',
        keywords: ['记错', '改一下', '修改记录', '金额错'],
        q: '记错了怎么改',
        a: '到「全部记录」里找到那一条，点进去就能改金额、日期和备注；加油记录还会自动重算油耗。'
    },
    {
        key: 'maintain-cycle',
        keywords: ['保养周期', '多少公里保养', '保养项'],
        q: '保养周期怎么设置',
        a: '在「保养项管理」里给每项设周期（公里或天数），记一次保养后会自动顺延并提醒下次到期。'
    },
    {
        key: 'cost',
        keywords: ['每公里', '油耗怎么算', '成本怎么算'],
        q: '每公里成本 / 油耗是怎么算的',
        a: '每公里成本 = 区间支出 ÷ 区间有效里程；油耗 = 两次加满之间的油量 ÷ 里程 × 100。只统计有效的加满区间。'
    },
    {
        /**
         * 「现在这箱油还剩多少」是高频问法，但小程序**不采集实时油量**。
         *
         * 之前没有这一条，模型只能回「没有这个功能」，页面还落到通用 FAQ 列表——
         * 报告里「用户查当前油箱剩余油量，助手称无此功能」判为文字与页面双失。
         * 给一条明确解释 + 可执行的替代方案（记加满来算油耗），比一句「做不到」好。
         */
        key: 'fuel-level',
        keywords: ['油箱', '剩余油量', '还剩多少油', '油量', '这箱油'],
        q: '现在这箱油还剩多少',
        a: '小程序不采集实时油量，看不到油箱读数。但每次加油记下「加满 / 未加满」和升数，就能在车辆详情的油耗里看到百公里油耗与每公里油费。'
    }
];
async function queryFaq(args = {}) {
    const text = (args.question || '').trim();
    const hit = text
        ? FAQ.find(item => item.keywords.some(k => text.includes(k)))
        : undefined;
    const item = hit || FAQ[0];
    const answer = hit
        ? `Q：${item.q}\nA：${item.a}`
        : `常见问题有：${FAQ.map(f => f.q).join('；')}。要问哪一个？`;
    return {
        isError: false,
        content: [{ type: 'text', text: answer }],
        structuredContent: {
            matched: hit ? item.q : '',
            answer: hit ? item.a : '',
            topics: FAQ.map(f => f.q).join('、'),
            pagePath: hit ? `pages/faq/index?focus=${item.key}` : 'pages/faq/index',
            linkText: hit ? '查看这条说明' : '查看常见问题'
        },
        /**
         * 接力要带上**具体答案**，不能只落一个通用列表页。
         *
         * 报告里「问换手机数据会不会丢，打开的是常见问题列表」「导出备份打开
         * 常见问题页」——文字回答明明是对的，页面却没承接住。把命中的问题与
         * 答案一起送过去，页面顶部直接展示，用户不用在列表里再找一遍。
         */
        handoff: () => ({
            query: hit
                ? `focus=${item.key}&q=${encodeURIComponent(item.q)}&a=${encodeURIComponent(item.a)}`
                : '',
            payload: {
                matched: hit ? item.q : '',
                answer: hit ? item.a : '',
                topics: FAQ.length,
                focus: hit ? item.key : ''
            }
        })
    };
}
