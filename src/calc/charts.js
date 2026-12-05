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

// ============================================================
// v3.0 兩張圖改版規格 第一節：全公司逐月概況（毛利＋成本堆疊長條）要用的數字
// 全部用 companyMonthly（收入、成本、毛利、毛利率）與期間合計毛利率組出來，不另算。
// ============================================================

/** 萬元小數 1 位（收入 ÷ 10,000，四捨五入照計算規格第八節）；句子裡的負號用「−」（U+2212） */
export function wanText(v, minus = '−') {
  const s = roundHalfAway(v / 10000, 1).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return s.startsWith('-') ? `${minus}${s.slice(1)}` : s;
}

/**
 * 金額寫成萬元，但不到 1,000 元寫「不到 0.1 萬」（2-3 排行、1-3 虧損段共用）。
 * 先四捨五入到整數元再判斷，免得 999.99… 這種浮點誤差一下寫「0.1 萬」一下寫「不到 0.1 萬」（總控 12/5）。
 */
export function wanOrLess(v, minus = '−') {
  const r = roundHalfAway(v, 0);
  return Math.abs(r) < 1000 ? '不到 0.1 萬' : `${wanText(r, minus)} 萬`;
}

/** 1-3 虧損段的字：「虧 1.2 萬」；不到 1,000 元寫「虧不到 0.1 萬」（總控 12/5：「虧 0.0 萬」看起來像沒虧）。loss＝毛利的絕對值 */
export function lossText(loss, minus = '−') {
  const t = wanOrLess(loss, minus);
  return t.startsWith('不到') ? `虧${t}` : `虧 ${t}`;
}

/**
 * 1-4 第 3 行「比上月」：每個月和前一個月（rows 裡的前一個）的毛利率差（點）。
 * kind：'first' 圖上第一個月（不寫）、'none' 本月無交易、'na' 本月收入＝0（月份下方寫不適用）、
 *       'negSelf' 本月收入為負（不寫比上月）、'prevNone' 上個月無交易或不適用、'ok'。
 * tone 依四捨五入後的顯示值：▼ 5.0 點以上 'bad'、▼ 0.1～4.9 'warn'、▲ 和 0.0 null。
 * ref：上個月收入為負（照算，加「（僅供參考）」）。
 */
export function monthOverMonth(rows, dropPoints = MARGIN_ALERT.dropPoints) {
  return rows.map((m, i) => {
    if (i === 0) return { kind: 'first' };
    if (!m.rows) return { kind: 'none' };
    if (m.margin == null) return { kind: 'na' };
    if (m.negative) return { kind: 'negSelf' };
    const p = rows[i - 1];
    if (!p.rows || p.margin == null) return { kind: 'prevNone' };
    const value = (m.margin - p.margin) * 100;
    const shown = roundHalfAway(value, 1);
    const tone = shown <= -dropPoints ? 'bad' : shown < 0 ? 'warn' : null;
    return { kind: 'ok', value, shown, tone, ref: !!p.negative };
  });
}

/** 比上月的文字：「比上月 ▼ 1.2 點」「比上月 ▲ 0.8 點」「比上月 0.0 點」；compact 時縮成「▼1.2」。
 * 上個月收入為負（ref）：完整版加「（僅供參考）」、縮短版加「（參考）」（總控 12/5 裁定） */
export function momText(mm, compact = false) {
  if (mm.kind === 'prevNone') return '上月不能比較';
  if (mm.kind !== 'ok') return null;
  const v = mm.shown;
  const ref = mm.ref ? '（僅供參考）' : '';
  if (compact) return `${v < 0 ? '▼' : v > 0 ? '▲' : ''}${Math.abs(v).toFixed(1)}${mm.ref ? '（參考）' : ''}`;
  return `比上月 ${v < 0 ? '▼ ' : v > 0 ? '▲ ' : ''}${Math.abs(v).toFixed(1)} 點${ref}`;
}

/** 1-4：毛利率低於期間平均（兩邊都用四捨五入到小數 1 位的顯示值比；相等不算低於） */
export function belowAverage(margin, avg) {
  if (margin == null || avg == null) return false;
  return roundHalfAway(margin * 100, 1) < roundHalfAway(avg * 100, 1);
}

/** 1-6 結論標題的句型（句型編號 → 字串樣板）。{S}、{B} 是月份；{X}{Y}{a}{b} 萬元；{g}＝|gr|、{r}＝|rr|、{rs}＝帶正負號的 rr */
export const MONTHLY_HEADLINES = {
  T1: '只有 {B} 1 個月的資料：收入 {X} 萬、毛利 {Y} 萬（毛利率 {Z}）',
  T2: '{B}沒有交易，沒辦法和 {S}比較',
  T3: '{S}收入是 0，沒辦法算變化百分比；{B}收入 {X} 萬、毛利 {Y} 萬',
  T4: '{S}收入是負的，沒辦法算變化百分比；{B}收入 {X} 萬、毛利 {Y} 萬',
  T5: '{B}收入是{Bstate}，毛利 {Y} 萬，沒辦法和 {S}比百分比',
  T6: '毛利從 {S}的 {a} 萬變成 {B}的 {b} 萬；{revPart}',
  T7: '毛利比 {S}少 {g}%，掉得比收入（{rs}%）還快',
  T8: '毛利比 {S}少 {g}%，掉得比收入（{rs}%）慢',
  T9: '毛利和收入都比 {S}少 {g}%',
  T10: '收入和 {S}差不多，毛利卻少 {g}%',
  T11: '收入比 {S}多 {r}%，毛利卻少 {g}%',
  T12: '毛利和收入都和 {S}差不多',
  T13: '毛利和 {S}差不多，收入（{rs}%）',
  T14: '收入比 {S}少 {r}%，毛利卻多 {g}%',
  T15: '收入和 {S}差不多，毛利多 {g}%',
  T16: '毛利比 {S}多 {g}%，成長得比收入（{rs}%）還快',
  T17: '毛利比 {S}多 {g}%，但成長得比收入（{rs}%）慢',
  T18: '毛利和收入都比 {S}多 {g}%',
};
/** T6～T18 基準月毛利 < 0 時接在句尾 */
export const MONTHLY_HEADLINE_NEG_TAIL = '，{B}毛利已經是負的（{b} 萬）';

const fillT = (tpl, v) => tpl.replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? `{${k}}`));
const signed = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
/** 月份寫法照 v2.7 1-4：和基準月同年只寫月；跨年寫「2025 年 12 月」 */
const monthText = (m, baseMonth) => monthsLabel([m], baseMonth);

/**
 * 1-6 結論標題：S＝圖上第一個有交易的月份、B＝基準月；rr、gr 四捨五入到整數 %（0.5 往遠離 0 的方向進位），
 * 句子裡的比較一律用四捨五入後的整數。依 T1～T18 的順序判斷，第一個符合的就用。
 * @param {any[]} chartRows 圖上畫的月份（companyMonthly 最近 MONTHLY_CHART_MAX 個）
 * @param {any[]} allRows companyMonthly（判斷「期間只有 1 個月」）
 * @param {string} baseMonth
 * @returns {{ id: string, text: string, S: string|null, B: string, rr: number|null, gr: number|null }}
 */
export function monthlyHeadline(chartRows, allRows, baseMonth) {
  const Bm = allRows[allRows.length - 1];
  const Sm = chartRows.find((m) => m.rows) ?? chartRows[0];
  const B = monthText(Bm.month, baseMonth);
  const S = Sm ? monthText(Sm.month, baseMonth) : B;
  const v = { S, B, X: wanText(Bm.revenue), Y: wanText(Bm.profit), a: Sm ? wanText(Sm.profit) : '', b: wanText(Bm.profit) };
  const out = (id, extra = {}, tail = false) => {
    let text = fillT(MONTHLY_HEADLINES[id], { ...v, ...extra });
    if (tail && Bm.profit < 0) text += fillT(MONTHLY_HEADLINE_NEG_TAIL, v);
    return { id, text, S: Sm ? Sm.month : null, B: Bm.month, rr: extra.rr ?? null, gr: extra.gr ?? null };
  };
  if (Bm.rows && ((Sm && Sm.month === Bm.month) || allRows.length === 1)) {
    const Z = Bm.margin == null ? '不適用' : `${fmtPctPlain(Bm.margin)}${Bm.negative ? '，僅供參考' : ''}`;
    return out('T1', { Z });
  }
  if (!Bm.rows) return out('T2');
  if (Sm.revenue === 0) return out('T3');
  if (Sm.revenue < 0) return out('T4');
  if (Bm.revenue <= 0) return out('T5', { Bstate: Bm.revenue === 0 ? ' 0' : '負的' });
  const rr = roundHalfAway(((Bm.revenue - Sm.revenue) / Sm.revenue) * 100, 0);
  const rv = { rr, r: String(Math.abs(rr)), rs: signed(rr) };
  if (Sm.profit <= 0) {
    const revPart = rr === 0 ? `收入和 ${S}差不多` : `收入比 ${S}${rr > 0 ? '多' : '少'} ${Math.abs(rr)}%`;
    return out('T6', { ...rv, revPart }, true);
  }
  const gr = roundHalfAway(((Bm.profit - Sm.profit) / Sm.profit) * 100, 0);
  const x = { ...rv, gr, g: String(Math.abs(gr)) };
  let id;
  if (gr < 0) id = rr < 0 ? (gr < rr ? 'T7' : gr > rr ? 'T8' : 'T9') : rr === 0 ? 'T10' : 'T11';
  else if (gr === 0) id = rr === 0 ? 'T12' : 'T13';
  else id = rr < 0 ? 'T14' : rr === 0 ? 'T15' : gr > rr ? 'T16' : gr < rr ? 'T17' : 'T18';
  return out(id, x, true);
}

/** 毛利率 % 文字（和 util.fmtPct 同一套四捨五入） */
const fmtPctPlain = (ratio) => `${roundHalfAway(ratio * 100, 1).toFixed(1)}%`;
