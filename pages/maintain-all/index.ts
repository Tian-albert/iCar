// 全车保养（所有车的临期 / 超期项）
//
// 为什么单独一页：概览只能放前几条，多车用户看不到其它车的待办；
// 而「保养管理页」是按单车 + 保养项周期维护的，语义不同，不能混用。
import { getStorage } from '../../store/index';
import { listCars } from '../../services/car.service';
import { formatCycle, getMaintainProgressBatch, MaintainProgressItem } from '../../services/maintain-record.service';
import { formatRemainText, isRemainOverdue } from '../../domain/maintain.service';
import { applyPageSkin } from '../../utils/skin';
import { resolveAgentParams, safeDecode } from '../../utils/agent-handoff';

interface ItemView {
  key: string;
  name: string;
  remainText: string;
  level: 'bad' | 'warn' | 'ok';
  /** 剩余比例（进度条宽度） */
  width: string;
  cycleText: string;
  /** 锚点 id：接力定位用（保养项 sourceId 含冒号，不能直接当选择器） */
  anchor: string;
}

interface GroupView {
  carSourceId: string;
  carName: string;
  carMeta: string;
  items: ItemView[];
  pendingCount: number;
  /** 该车是否还有待处理项（筛选「待处理」时用来决定是否显示） */
  hasPending: boolean;
}

Page({
  data: {
    pageStyle: '',
    /** pending = 只看超期+临期；all = 全部 */
    filter: 'pending' as 'pending' | 'all',
    groups: [] as GroupView[],
    pendingTotal: 0,
    allTotal: 0,
    loaded: false,
    /** 接力指定的保养项（匹配到的那条会高亮） */
    focusKey: '',
    /** 接力定位提示：只看某车 / 没有这一项时的说明 */
    focusHint: '',
    /** 保险 / 年检到期（天数由接力参数决定） */
    expiring: [] as Array<{ carName: string; name: string; text: string; level: string }>,
    /** 本次接力是问「到期」——即使没有到期项也要展示到期卡 */
    focusExpire: false
  },

  onLoad(options: Record<string, string>) {
    applyPageSkin(this);
    // 三层兜底：URL → handoff.query → handoff.payload
    const { params: q } = resolveAgentParams(this, options);
    (this as any)._focusName = q.name ? safeDecode(q.name) : '';
    (this as any)._focusCar = q.id ? safeDecode(q.id) : '';
    // 多车对比：focusCars=id1,id2,id3
    (this as any)._focusCars = q.focusCars
      ? safeDecode(q.focusCars)
          .split(',')
          .map(s => s.trim())
          .filter(Boolean)
      : [];
    // focus=expire：问「保险年检什么时候到期」时，页面要滚到到期卡而不是保养列表
    (this as any)._focusExpire = q.focus === 'expire';
    // 用户问「90 天内」就不能只显示 60 天；不传时默认 60
    (this as any)._focusDays = Math.min(365, Math.max(1, Number(q.days) || 60));
  },

  onShow() {
    this.load();
  },

  load() {
    const storage = getStorage();
    const cars = listCars(storage);
    const today = Date.now();
    const batch = getMaintainProgressBatch(
      storage,
      cars.map(c => c.sourceId),
      today
    );

    let pendingTotal = 0;
    let allTotal = 0;

    const groups: GroupView[] = cars.map((car, gi) => {
      const items = batch[car.sourceId] || [];
      const views: ItemView[] = items.map((it, ii) => {
        const bad = isRemainOverdue(it.remainMileage, it.remainDays);
        const level: 'bad' | 'warn' | 'ok' = bad ? 'bad' : it.urgent ? 'warn' : 'ok';
        return {
          key: it.maintain.sourceId,
          name: it.maintain.name,
          remainText: formatRemainText(it.remainMileage, it.remainDays),
          level,
          width: `${Math.max(4, Math.min(100, Math.round(it.progress * 100)))}%`,
          cycleText: formatCycle(it.maintain),
          // 用序号做锚点：保养项 sourceId 含冒号，直接当 id 选择器会失效
          anchor: `mnt-${gi}-${ii}`
        };
      });
      const pendingCount = views.filter(v => v.level !== 'ok').length;
      allTotal += views.length;
      pendingTotal += pendingCount;
      return {
        carSourceId: car.sourceId,
        carName: car.name,
        carMeta: `${car.mileages} km`,
        items: views,
        pendingCount,
        hasPending: pendingCount > 0
      };
    });

    /**
     * 接力进入时（带 carId 或 itemName）：
     *   ① 只显示这辆车 —— 「查小鹏 P7 保养项」不该给全车列表；
     *   ② 切到「全部」视图 —— 默认「待处理」不渲染正常项，看不到剩余量；
     *   ③ 指定的项找不到时，说清「这车没有它」，并列出实际有的项。
     */
    const focusName = (this as any)._focusName as string;
    const focusCar = (this as any)._focusCar as string;
    const focusCars = ((this as any)._focusCars as string[]) || [];
    let viewGroups = groups;
    let focusHint = '';
    let focusKey = '';
    let anchor = '';

    if (focusCar) {
      const target = groups.find(g => g.carSourceId === focusCar);
      if (target) {
        viewGroups = [target];
        focusHint = `只看 ${target.carName}`;
        if (focusName && !target.items.some(it => it.name.includes(focusName) || focusName.includes(it.name))) {
          const names = target.items.map(it => it.name).slice(0, 5).join('、') || '（还没有配置保养项）';
          focusHint += ` · 没有「${focusName}」，现有：${names}`;
        }
      }
    } else if (focusCars.length) {
      // 多车对比：只显示被点名的那几辆
      const picked = groups.filter(g => focusCars.includes(g.carSourceId));
      if (picked.length) {
        viewGroups = picked;
        focusHint = `对比 ${picked.map(g => g.carName).join('、')}`;
      }
    }

    if (focusName) {
      for (const g of viewGroups) {
        const hit = g.items.find(it => it.name.includes(focusName) || focusName.includes(it.name));
        if (hit) {
          focusKey = hit.key;
          anchor = hit.anchor;
          break;
        }
      }
      // 没指定车又找不到：把全库有这项的车提示出来，别让用户以为「没有这一项」
      if (!anchor && !focusCar) {
        const owners = groups.filter(g => g.items.some(it => it.name.includes(focusName)));
        focusHint = owners.length
          ? `有「${focusName}」的是：${owners.map(g => g.carName).slice(0, 3).join('、')}`
          : `还没有任何车配置「${focusName}」`;
      }
    }

    /**
     * 保险 / 年检到期也放这一页。
     *
     * 评测里「保险年检是否快到期」落到了这里，页面却只有保养项——因为这两项
     * 不在保养项里，必须单独从车辆档案读。只显示 60 天内到期或已过期的。
     */
    const DAY = 86400000;
    const focusDays = Number((this as any)._focusDays) || 60;
    const expiring: Array<{ carName: string; name: string; text: string; level: string }> = [];
    // 指定了车就只看这辆车的到期项，不能把别的车混进来
    const expireCars = focusCar ? cars.filter(c => c.sourceId === focusCar) : cars;
    for (const car of expireCars) {
      const items: Array<[string, number | undefined]> = [
        ['保险', car.insuranceExpire],
        ['年检', car.inspectExpire]
      ];
      for (const [name, ts] of items) {
        if (!ts) continue;
        const diff = Math.ceil((ts - today) / DAY);
        if (diff > focusDays) continue;
        const d = new Date(ts);
        const ymd = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
        expiring.push({
          carName: car.name,
          name,
          text: diff < 0 ? `${ymd}（已过期 ${-diff} 天）` : `${ymd}（剩 ${diff} 天）`,
          level: diff < 0 ? 'bad' : 'warn'
        });
      }
    }

    // 接力进入默认「全部」：与回答口径一致（回答里会提到正常项）
    const fromAgent = !!(focusCar || focusName || focusCars.length || (this as any)._focusExpire);
    this.setData({
      groups: viewGroups,
      pendingTotal,
      allTotal,
      loaded: true,
      focusKey,
      focusHint,
      expiring,
      focusExpire: !!(this as any)._focusExpire,
      ...(fromAgent || anchor ? { filter: 'all' } : {})
    });

    if ((this as any)._focusExpire) {
      // 问「到期」就优先看到期卡，哪怕同时还带了 itemName
      const scroll = () => (wx as any).pageScrollTo({ selector: '#expireCard', duration: 300, offsetTop: -12 });
      (wx as any).nextTick ? (wx as any).nextTick(scroll) : setTimeout(scroll, 60);
    } else if (anchor) {
      const scroll = () => (wx as any).pageScrollTo({ selector: `#${anchor}`, duration: 300, offsetTop: -12 });
      (wx as any).nextTick ? (wx as any).nextTick(scroll) : setTimeout(scroll, 60);
    }
  },

  onFilterChange(e: WechatMiniprogram.TouchEvent) {
    const filter = e.currentTarget.dataset.filter as 'pending' | 'all';
    this.setData({ filter });
  },

  /** 点车名或某个保养项 → 该车的详情页（保养进度区块） */
  onTapCar(e: WechatMiniprogram.TouchEvent) {
    const id = e.currentTarget.dataset.id as string;
    if (!id) return;
    wx.navigateTo({ url: `/pages/vehicle-detail/index?id=${id}&section=maintain` });
  }
});
