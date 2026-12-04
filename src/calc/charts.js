// ============================================================
// 月結報表圖表要用的資料（月結報表圖表改版規格 v2.7 第二節）
// ------------------------------------------------------------
// 全部用 buildReport() 的結果或同一份納入資料再整理，不改任何既有計算。
// 判斷一律用未四捨五入的數值；顯示時才四捨五入（util.js）。
// ============================================================

import { MARGIN_ALERT, OVERDUE_BUCKETS, TREND_MONTHS, MONTHLY_CHART_MAX, LOSS_RANK_TOP } from '../config.js';
import { addMonths, lastDayOfMonth, monthDiff, monthRange, roundHalfAway } from './util.js';
import { marginOf } from './report.js';

const EPS = 1e-9; // 和 report.js 的門檻比較用同一個容差

/** 逾期天數歸段：含上限（30 天算第一段、31 天算第二段），和 report.js 的筆數分段同一套規則 */
export function ageBucket(days) {
  for (let i = 0; i < OVERDUE_BUCKETS.length; i += 1) if (days <= OVERDUE_BUCKETS[i]) return i;
  return OVERDUE_BUCKETS.length;
}

/**
 * 2-1 趨勢月份：以基準月為最後一個月、往前共 TREND_MONTHS 個日曆月，但不早於資料最早月份。
 * @returns {string[]} 'YYYY-MM'
 */
export function trendMonths(firstMonth, baseMonth, n = TREND_MONTHS) {
  const from = addMonths(baseMonth, -(n - 1));
  return monthRange(monthDiff(from, firstMonth) > 0 ? firstMonth : from, baseMonth);
}

/**
 * 把某個月當基準月，用 6-3 同一套規則算毛利異常家數（2-2 第三列）。
 * 規則和 report.js 的 marginAlerts 一致：基準月收入為 0 或無交易的客戶不判斷；
 * 比較期沒有交易或比較期收入為 0 → A 不適用，只看 B。
 * @param {Map<string, Map<string, {revenue:number, cost:number, rows:number}>>} byCust
 */
export function marginAlertCount(byCust, month) {
  const compMonths = Array.from({ length: MARGIN_ALERT.compareMonths }, (_, i) => addMonths(month, -(MARGIN_ALERT.compareMonths - i)));
  let n = 0;
  for (const cm of byCust.values()) {
    const base = cm.get(month);
    if (!base || base.rows === 0 || base.revenue === 0) continue;
    const baseMargin = marginOf(base.revenue, base.cost);
    let compRev = 0; let compCost = 0; let compRows = 0;
    for (const m of compMonths) { const a = cm.get(m); if (a) { compRev += a.revenue; compCost += a.cost; compRows += a.rows; } }
    const compMargin = compRows && compRev !== 0 ? marginOf(compRev, compCost) : null;
    const change = compMargin == null ? null : (baseMargin - compMargin) * 100;
    const ruleA = change != null && change <= -MARGIN_ALERT.dropPoints + EPS;
    const ruleB = baseMargin * 100 < MARGIN_ALERT.lowMarginPct - EPS;
    if (ruleA || ruleB) n += 1;
  }
  return n;
}

/**
 * 2-3 截止日 d 那一刻的逾期金額：條件同 6-4，只把基準日換成 d。
 * @param {any[]} records 已排除「不納入任何計算」的列（clean.records）
 */
export function overdueAt(records, d) {
  let sum = 0;
  for (const r of records) {
    if (r.orderDate > d || r.overdueExcluded || !(r.amount > 0)) continue;
    if (r.paidDate != null && r.paidDate <= d) continue;
    if (!(r.dueDate < d)) continue;
    sum += r.amount;
  }
  return sum;
}

/**
 * 2-2 結論卡的四條趨勢線。值為 null 的月份斷開、不畫點。
 * 最後一點＝卡片大數字（收入、毛利率、家數、逾期金額）。
 */
export function buildTrends(clean, report) {
  const months = trendMonths(report.months[0], report.baseMonth);
  const byMonth = new Map(report.companyMonthly.map((m) => [m.month, m]));
  const included = clean.records.filter((r) => r.orderDate <= report.closingDate);
  // 客戶×月彙總（同 report.js 的 byCust，只是這裡要拿來逐月重跑 6-3）
  const byCust = new Map();
  for (const r of included) {
    if (!byCust.has(r.custKey)) byCust.set(r.custKey, new Map());
    const cm = byCust.get(r.custKey);
    const a = cm.get(r.month) || { revenue: 0, cost: 0, rows: 0 };
    a.revenue += r.revenue; a.cost += r.cost; a.rows += 1;
    cm.set(r.month, a);
  }
  const points = months.map((m) => {
    const c = byMonth.get(m);
    const traded = !!(c && c.rows);
    const cutoff = m === report.baseMonth ? report.closingDate : lastDayOfMonth(m);
    let marginNote = null;
    if (!traded) marginNote = 'none';
    else if (c.margin == null) marginNote = 'na';
    else if (c.negative) marginNote = 'negative';
    return {
      month: m,
      cutoff,
      traded,
      revenue: traded ? c.revenue : null,
      margin: traded && c.margin != null && !c.negative ? c.margin : null,
      marginNote,
      alerts: traded ? marginAlertCount(byCust, m) : null,
      overdue: overdueAt(clean.records, cutoff),
    };
  });
  return { months, enough: months.length >= 2, points };
}

/**
 * 比較期的月份文字（v2.7 1-4，小修 #14）：
 * - 和基準月同一年：「9～10 月」「10 月」
 * - 整段在前一年：年份寫一次，「2025 年 11～12 月」「2025 年 12 月」
 * - 跨年：兩端都寫年，「2025 年 12 月～2026 年 1 月」
 * @param {string[]} list 月份（YYYY-MM，由舊到新）
 * @param {string} [baseMonth] 基準月；不給時視為和比較期同一年
 */
export function monthsLabel(list, baseMonth) {
  const first = list[0];
  const last = list[list.length - 1];
  const [y1, m1] = first.split('-').map(Number);
  const [y2, m2] = last.split('-').map(Number);
  if (y1 !== y2) return `${y1} 年 ${m1} 月～${y2} 年 ${m2} 月`;
  const yr = baseMonth && Number(baseMonth.slice(0, 4)) !== y1 ? `${y1} 年 ` : '';
  return list.length === 1 || m1 === m2 ? `${yr}${m1} 月` : `${yr}${m1}～${m2} 月`;
}

/**
 * 2-4 結論卡的對比文字（第三行）。tone：'bad' 紅、'warn' 橘、null 一般字色。
 * value 是未四捨五入的數值（% 或點），畫面再用同一個格式函式顯示。
 */
export function buildCompare(report) {
  const rows = report.companyMonthly;
  const base = rows[rows.length - 1];
  const prev = rows.length >= 2 ? rows[rows.length - 2] : null;

  let revenue;
  if (!base.rows) revenue = { kind: 'baseNone' };
  else if (!prev || !prev.rows) revenue = { kind: 'prevNone' };
  else if (prev.revenue <= 0) revenue = { kind: 'prevNotPositive' };
  else {
    const pct = ((base.revenue - prev.revenue) / prev.revenue) * 100;
    // 1-4 小修：顏色看畫面上四捨五入後的數字，「0.0%」不上色
    revenue = { kind: 'ok', value: pct, tone: roundHalfAway(pct, 1) < 0 ? 'warn' : null };
  }

  // 比較期：和 6-3 同一個比較期（基準月前 compareMonths 個日曆月）合併
  const inRange = new Map(rows.map((m) => [m.month, m]));
  let compRev = 0; let compCost = 0; let compRows = 0;
  for (const m of report.compMonths) { const a = inRange.get(m); if (a) { compRev += a.revenue; compCost += a.cost; compRows += a.rows; } }
  let margin;
  if (!base.rows || base.margin == null) margin = { kind: 'baseNone' };
  else if (!compRows || compRev <= 0) margin = { kind: 'compNone' };
  else {
    const pts = (base.margin - marginOf(compRev, compCost)) * 100;
    const shown = roundHalfAway(pts, 1); // 1-4 小修：看顯示值，「−5.0 點」算掉 5 點、「0.0 點」不上色
    const tone = shown <= -MARGIN_ALERT.dropPoints ? 'bad' : shown < 0 ? 'warn' : null;
    margin = { kind: 'ok', value: pts, tone, compMargin: marginOf(compRev, compCost) };
  }

  const longDays = OVERDUE_BUCKETS[1];
  const overdue = { customers: report.overdue.length, longCount: report.overdue.filter((g) => g.maxDays > longDays).length, longDays };
  return { revenue, margin, compLabel: monthsLabel(report.compMonths, report.baseMonth), overdue };
}

/**
 * 2-5 每家逾期客戶依帳齡分段的金額與筆數（依每一列自己的逾期天數歸段）。
 * 四段加總＝該客戶未稅金額小計（同一批列相加）。
 * @returns {Map<string, { amounts: number[], counts: number[] }>}
 */
export function overdueAging(report) {
  const out = new Map();
  for (const g of report.overdue) {
    const amounts = new Array(OVERDUE_BUCKETS.length + 1).fill(0);
    const counts = new Array(OVERDUE_BUCKETS.length + 1).fill(0);
    for (const o of g.orders) for (const l of o.lines) { const b = ageBucket(l.days); amounts[b] += l.amount; counts[b] += 1; }
    out.set(g.key, { amounts, counts });
  }
  return out;
}

/**
 * 2-6 虧損排行：虧損＝數量×單位成本−未稅金額（＝明細「該列毛利」取負號）。
 * 虧損 > 0 的列才進排行；由大到小，同額依訂單單號、再依原檔列號。
 */
export function lossRanking(report, top = LOSS_RANK_TOP) {
  const lines = report.belowCost.flatMap((o) => o.lines.map((l) => ({ ...l, orderKey: o.orderNo, loss: -l.profit })));
  const losing = lines.filter((l) => l.loss > EPS)
    .sort((a, b) => (b.loss - a.loss) || String(a.orderKey).localeCompare(String(b.orderKey)) || a.excelRow - b.excelRow);
  return {
    rows: losing.slice(0, top),
    more: Math.max(0, losing.length - top),
    noLoss: lines.length - losing.length,
    total: lines.length,
  };
}

/** 全公司逐月圖要畫的月份：最多 MONTHLY_CHART_MAX 個（最近的） */
export function monthlyChartRows(report, max = MONTHLY_CHART_MAX) {
  const rows = report.companyMonthly;
  return { rows: rows.slice(-max), clipped: rows.length > max };
}
