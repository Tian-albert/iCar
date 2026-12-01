"use strict";
/** 日期工具：统一按本地时区计算（设计报告 5.2.2 强调 UTC+8 本地时区换算） */
Object.defineProperty(exports, "__esModule", { value: true });
exports.startOfDay = startOfDay;
exports.daysBetween = daysBetween;
exports.serviceDaysSince = serviceDaysSince;
exports.formatDate = formatDate;
exports.formatDateTime = formatDateTime;
exports.monthLabel = monthLabel;
exports.monthLabelWithYear = monthLabelWithYear;
exports.parsePageRange = parsePageRange;
exports.inRange = inRange;
const DAY_MS = 86400000;
/** 取某时间戳的本地当日 00:00:00.000 */
function startOfDay(ts) {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
}
/** 两个时间戳之间相差的整天数（按本地日 00:00 对齐） */
function daysBetween(fromTs, toTs) {
    return Math.floor((startOfDay(toTs) - startOfDay(fromTs)) / DAY_MS);
}
/**
 * 已服役天数：购车日 → 今天。
 *
 * - 按本地日 00:00 对齐，同一天不同时刻算 0 天
 * - 购车日缺失 / 非正数 → null（调用方显示 --）
 * - 购车日在未来 → 钳到 0，不显示负数
 */
function serviceDaysSince(initDate, now) {
    if (!(initDate > 0))
        return null;
    const days = daysBetween(initDate, now);
    return days > 0 ? days : 0;
}
/** 格式化 "yyyy-MM-dd"（本地时区） */
function formatDate(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
/** 格式化 "yyyy-MM-dd HH:mm"（本地时区） */
function formatDateTime(ts) {
    const d = new Date(ts);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
/** 取本地月份标签，如 "7月" */
function monthLabel(ts) {
    return `${new Date(ts).getMonth() + 1}月`;
}
/**
 * 跨年场景下的月份标签：带年份，避免「全部」范围把 2025/7 与 2026/7 合并成一个点。
 * 仅在跨度跨年时使用，单年内仍用短标签以保持紧凑。
 */
function monthLabelWithYear(ts) {
    const d = new Date(ts);
    return `${d.getFullYear()}/${d.getMonth() + 1}`;
}
/**
 * 页面侧区间解析（records / category / category-all 共用）。
 *
 * 三处原来各写一份，`rangeType=all` 都漏判 → 落进「今年 1/1–12/31」分支，
 * 于是「全部时间」实际只算今年，金额与 AI 回答对不上。这里统一收口。
 *
 * 优先级：`start`/`end`（具体日期）> `rangeType`。
 * `end` 一律扩到当天 23:59:59——只取 0 点会漏掉月末最后一天。
 */
function parsePageRange(q, now = Date.now()) {
    const dayEnd = (ts) => new Date(ts).setHours(23, 59, 59, 999);
    const cur = new Date(now);
    const y = Number(q.year) || cur.getFullYear();
    const m = Math.min(12, Math.max(1, Number(q.month) || cur.getMonth() + 1));
    /**
     * 区间类型有两个键名，**必须都认**：
     *   `rangeType` —— 总览页 / 分类页（全车）用
     *   `range`     —— 统计页 / 分类页（单车）用
     *
     * 接口侧就是两套（summaryQuery 用 rangeType、carStatsQuery 用 range），
     * 之前这里只读 rangeType，导致单车分类查询的区间整段丢失、退回「今年」。
     */
    const rt = q.rangeType || q.range || '';
    // ① 具体起止日期
    const s = q.start ? new Date(q.start).getTime() : NaN;
    const e = q.end ? new Date(q.end).getTime() : NaN;
    if (!isNaN(s) && !isNaN(e)) {
        const start = Math.min(s, e);
        const end = dayEnd(Math.max(s, e));
        return { start, end, label: `${formatDate(start).slice(5)} ~ ${formatDate(end).slice(5)}` };
    }
    // ② 全部时间：不过滤
    if (rt === 'all') {
        return { start: 0, end: 0, label: '全部时间' };
    }
    // ③ 月
    if (rt === 'month') {
        const start = new Date(y, m - 1, 1).getTime();
        const end = dayEnd(new Date(y, m, 0).getTime());
        return { start, end, label: `${y} 年 ${m} 月` };
    }
    // ④ 年（含区间类型缺失时的默认）
    const start = new Date(y, 0, 1).getTime();
    const end = dayEnd(new Date(y, 11, 31).getTime());
    return { start, end, label: `${y} 年度` };
}
/** 判断时间戳是否落在区间内（start/end 为 0 表示不限） */
function inRange(ts, start, end) {
    if (start && ts < start)
        return false;
    if (end && ts > end)
        return false;
    return true;
}
