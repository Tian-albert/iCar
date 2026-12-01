// 常见问题（FAQ）
//
// 折叠式：默认全部收起，点标题展开一条（同时只开一条）。
// 为什么折叠而不是平铺：用户来 FAQ 是「我遇到了 X，有没有说明」——
// 扫 8 个标题比读 8 段正文快得多。平铺会把标题淹没在正文里。
//
// 内容原则：给**具体操作路径**，不写「请联系客服」这种废话。
import { FEEDBACK_EMAIL } from '../../utils/app-config';
import { resolveAgentParams } from '../../utils/agent-handoff';
import { applyPageSkin } from '../../utils/skin';

interface FaqItem {
  q: string;
  a: string;
}

interface FaqGroup {
  title: string;
  items: FaqItem[];
}

/**
 * 常见问题内容。
 *
 * 放在 TS 里而不是 WXML：答案里有多段文字与强调，写在模板里会很难维护，
 * 也不便于以后按版本调整。
 */
const FAQ_GROUPS: FaqGroup[] = [
  {
    title: '数据与备份',
    items: [
      {
        q: '数据存在哪里？会不会丢？',
        a: '全部存在你手机本地，不上传服务器，也不经过我们的服务器。这意味着：卸载小程序、清理微信存储、换手机，数据都会消失。建议定期到「数据导入导出」备份一份。'
      },
      {
        q: '换手机怎么把数据带过去？',
        a: '旧手机：「数据导入导出」→ 导出备份文件 → 发送到微信文件传输助手。新手机：下载该文件 →「数据导入导出」→ 从聊天记录导入。'
      },
      {
        q: '删掉的记录还能找回吗？',
        a: '能，30 天内都可以。删除只是移入「回收站」，到设置 → 回收站里点恢复即可。超过 30 天会被自动清理，之后无法恢复。'
      }
    ]
  },
  {
    title: '油耗与里程',
    items: [
      {
        q: '为什么油耗显示「--」？',
        a: '油耗需要「两次加满」才能算出：本次加满，且上一次也是加满（或低油量补油），两者之间的里程才算有效区间。只加过一次、或中间有未加满的记录，就会显示「--」。'
      },
      {
        q: '为什么「总里程」和仪表盘不一样？',
        a: '本 App 显示的是「建档后行驶里程」= 当前里程 − 购车时填的里程。这样每公里成本才准确：买车前跑的路不该算进你记录的开销里。'
      },
      {
        q: '混动车的油耗和电耗怎么分开算？',
        a: '加油记录按升算油耗，充电记录按度算电耗，两者分开统计、不会相加。若填写了 EV / HEV 里程拆分，还能看到各自的占比。'
      }
    ]
  },
  {
    title: '保养提醒',
    items: [
      {
        q: '保养提醒什么时候才会亮？',
        a: '默认剩余里程 ≤ 500 km 或剩余天数 ≤ 15 天时提醒。可在车辆详情 → 保养管理里按车调整这两个阈值。'
      },
      {
        q: '保养项删了怎么又冒出来了？',
        a: '这是旧版本的问题，已修复。现在删光后不会自动重建；如果想恢复默认保养项，在保养管理页点「恢复默认」。'
      }
    ]
  }
];

Page({
  data: {
    groups: FAQ_GROUPS,
    /** 当前展开项，格式「组序号-项序号」，'' 表示全部收起 */
    openKey: '',
    /** AI 接力带来的具体问题与答案（有则在顶部直接展示，不让用户去列表里找） */
    agentQuestion: '',
    agentAnswer: ''
  },

  onLoad(options: Record<string, string>) {
    applyPageSkin(this);
    const { params: q } = resolveAgentParams(this, options);
    const question = q.q || q.matched || '';
    const answer = q.a || q.answer || '';
    if (answer) {
      this.setData({ agentQuestion: question, agentAnswer: answer });
    }
  },

  /** 点标题展开/收起；再点同一条则收起 */
  onToggle(e: WechatMiniprogram.TouchEvent) {
    const key = e.currentTarget.dataset.key as string;
    this.setData({ openKey: this.data.openKey === key ? '' : key });
  },

  /**
   * 底部「没找到答案？点这里反馈」。
   *
   * 复用设置页的反馈方式（复制邮箱）：本 App 没有后端，无法收集在线反馈，
   * 复制邮箱是唯一能真正送达的渠道。
   */
  onFeedback() {
    wx.setClipboardData({
      data: FEEDBACK_EMAIL,
      success: () => wx.showToast({ title: '反馈邮箱已复制', icon: 'none' })
    });
  }
});
