// ============================================================
// 客戶獲利風險（客戶獲利風險圖規格 v2.9）
// ------------------------------------------------------------
// A 四象限：每家客戶本月收入 R、前期毛利率 m₀、本月毛利率 m₁、下降幅度 d、影響金額 I、象限。
// B 熱力圖：每家客戶的起點月與每格的五級分級。
// 全部從 buildReport() 的 custMonthly（每格收入、成本）與 compMonths 推出來，
// 毛利率一律用 report.js 的 marginOf，不另寫一套算法；判斷用未四捨五入的數值。
// 只在本機畫面，不進交接包。
// ============================================================

import { MARGIN_ALERT, HEAT_STEPS, RISK_RANK_TOP } from '../config.js';
import { roundHalfAway } from './util.js';
import { marginOf } from './report.js';
import { median } from './insights.js';

const EPS = 1e-9; // 和 report.js 毛利異常規則 A 同一個容差（剛好 5.00 點算「掉 5 點以上」）

/** 象限順序（數字表格排序也照這個）：優先處理、觀察改善、重點維護、一般監控 */
export const RISK_QUADRANTS = ['priority', 'watch', 'maintain', 'monitor'];
/** 1-1 沒有畫的原因，依序判斷、每家只算一種 */
export const RISK_REASONS = ['noBase', 'noComp', 'notPositive'];

/**
 * A 客戶獲利風險四象限的資料（1-1、1-2）。
 * @param {ReturnType<import('./report.js').buildReport>} report
 */
export function customerRisk(report, { dropPoints = MARGIN_ALERT.dropPoints } = {}) {
  if (!report.overview.base.rows) return { baseEmpty: true, plotted: [], excluded: [], ok: false };
  const idx = new Map(report.months.map((m, i) => [m, i]));
  const bi = idx.get(report.baseMonth);
  const plotted = [];
  const excluded = [];
  for (const c of report.custMonthly) {
    const base = c.cells[bi];
    let compRev = 0; let compCost = 0; let compRows = 0;
    for (const m of report.compMonths) {
      const x = idx.has(m) ? c.cells[idx.get(m)] : null; // 比較期早於資料最早月份＝沒有交易
      if (x) { compRev += x.revenue; compCost += x.cost; compRows += x.rows; }
    }
    let reason = null;
    if (!base.rows) reason = 'noBase';
    else if (!compRows) reason = 'noComp';
    else if (base.revenue <= 0 || compRev <= 0) reason = 'notPositive';
    if (reason) { excluded.push({ key: c.key, reason }); continue; }
    const m1 = marginOf(base.revenue, base.cost);
    const m0 = marginOf(compRev, compCost);
    const drop = (m0 - m1) * 100;
    plotted.push({ key: c.key, revenue: base.revenue, compMargin: m0, baseMargin: m1, drop, impact: drop > 0 ? (drop / 100) * base.revenue : 0 });
  }
  const medianRevenue = median(plotted.map((p) => p.revenue));
  const ok = plotted.length >= 4;
  const counts = Object.fromEntries(RISK_QUADRANTS.map((k) => [k, 0]));
  for (const p of plotted) {
    p.up = p.drop >= dropPoints - EPS;
    // 顯示「5.0 點」但實際未滿 5 點：說明句與表格寫「（未滿 5 點）」（1-3 門檻邊界）
    p.nearMiss = !p.up && roundHalfAway(p.drop, 1) >= dropPoints;
    if (ok) {
      const right = p.revenue >= medianRevenue - EPS;
      p.quadrant = p.up ? (right ? 'priority' : 'watch') : (right ? 'maintain' : 'monitor');
      counts[p.quadrant] += 1;
    } else p.quadrant = null;
  }
  const qi = (p) => (p.quadrant ? RISK_QUADRANTS.indexOf(p.quadrant) : 0);
  plotted.sort((a, b) => qi(a) - qi(b) || b.impact - a.impact || b.revenue - a.revenue);
  return {
    baseEmpty: false, plotted, excluded, ok, medianRevenue, counts, dropPoints,
    excludedCounts: Object.fromEntries(RISK_REASONS.map((k) => [k, excluded.filter((e) => e.reason === k).length])),
    noneDropped: plotted.every((p) => p.drop <= 0),
  };
}

/**
 * B 熱力圖一家客戶的每格（2-2、2-3）。
 * 起點月＝期間內第一個「有交易、而且收入 > 0」的月份；
 * 有顏色的格子＝起點月（含）以後、有交易、收入 > 0 的月份，依「和起點月比」的顯示值（小數 1 位）分五級；
 * 其他（無交易、不適用、收入為負、起點以前）＝灰格 'na'。
 * @param {any[]} cells custMonthly[].cells
 * @returns {{ startIndex: number, cells: { level: string, diff: number|null, isStart: boolean }[] }}
 */
export function heatRow(cells, steps = HEAT_STEPS) {
  const startIndex = cells.findIndex((x) => x.state === 'ok' && x.revenue > 0);
  const start = startIndex < 0 ? null : cells[startIndex];
  return {
    startIndex,
    cells: cells.map((x, i) => {
      if (!start || i < startIndex || x.state !== 'ok' || !(x.revenue > 0)) return { level: 'na', diff: null, isStart: false };
      const diff = (x.margin - start.margin) * 100;
      return { level: heatLevel(diff, steps), diff, isStart: i === startIndex };
    }),
  };
}

/** 五級：依顯示值（四捨五入到小數 1 位）分級。≥ +1 改善；−0.9～+0.9 穩定；−1～−2.9 輕度；−3～−6.9 明顯；≤ −7 嚴重 */
export function heatLevel(diff, [s1, s2, s3] = HEAT_STEPS) {
  const v = roundHalfAway(diff, 1);
  if (v >= s1) return 'up';
  if (v > -s1) return 'stable';
  if (v > -s2) return 'd1';
  if (v > -s3) return 'd2';
  return 'd3';
}

// ============================================================
// v3.0 兩張圖改版規格 第二節：四象限的點改標「有沒有逾期帳款」、右側「毛利少賺多少」排行、結論標題
// 逾期直接用主報表的逾期帳款清單（計算規格 6-4，report.overdue 的客戶小計），影響金額用 customerRisk 的 impact，不另算。
// ============================================================

/** 每家在基準日的逾期金額（＝逾期帳款區塊的客戶小計）；不在清單裡＝沒有逾期 */
export function riskOverdue(report) {
  return new Map(report.overdue.map((g) => [g.key, g.amount]));
}

/**
 * 2-3 毛利少賺多少：畫進圖的客戶中影響金額（四捨五入到元）> 0 的，依影響金額由大到小取前 top 名
 * （同額依本月收入由大到小、再依代號）。金額＝原本的影響金額。
 * @param {ReturnType<typeof customerRisk>} q
 * @param {Map<string, number>} overdue riskOverdue()
 * @param {(key: string) => string} [codeOf] 代號（同額排序用）
 */
export function riskRanking(q, overdue, codeOf = (k) => k, top = RISK_RANK_TOP) {
  return q.plotted.filter((p) => roundHalfAway(p.impact, 0) > 0) // 四捨五入到元後 > 0 才算少賺（浮點誤差的 0.000… 不進排行）
    .sort((a, b) => b.impact - a.impact || b.revenue - a.revenue || String(codeOf(a.key)).localeCompare(String(codeOf(b.key))))
    .slice(0, top)
    .map((p) => ({ key: p.key, impact: p.impact, revenue: p.revenue, quadrant: p.quadrant, overdue: overdue.get(p.key) ?? 0, hasOverdue: overdue.has(p.key) }));
}

/** 2-4 結論標題的句型（句型編號 → 字串樣板）；N＝優先處理家數、M＝其中有逾期、K＝觀察改善 */
export const RISK_HEADLINES = {
  Q1: '優先處理 {N} 家，其中 {M} 家同時有逾期帳款',
  Q2: '優先處理 {N} 家，全部同時有逾期帳款',
  Q3: '優先處理 {N} 家，都沒有逾期帳款',
  Q4: '優先處理 1 家，而且同時有逾期帳款',
  Q5: '優先處理 1 家，這家沒有逾期帳款',
  Q6: '這個月沒有優先處理的客戶，觀察改善 {K} 家',
  Q7: '這個月沒有客戶的毛利率比前期掉 {D} 點以上',
  Q8: '客戶獲利風險四象限',
};

/**
 * 2-4 結論標題。不畫圖（基準月無交易、可比較客戶少於 4 家）＝Q8，標題維持原名稱。
 * @returns {{ id: string, text: string, N: number, M: number, K: number }}
 */
export function riskHeadline(q, overdue, dropPoints = MARGIN_ALERT.dropPoints) {
  if (q.baseEmpty || !q.ok) return { id: 'Q8', text: RISK_HEADLINES.Q8, N: 0, M: 0, K: 0 };
  const pri = q.plotted.filter((p) => p.quadrant === 'priority');
  const N = pri.length; const M = pri.filter((p) => overdue.has(p.key)).length; const K = q.counts.watch;
  let id;
  if (N >= 2) id = M === N ? 'Q2' : M === 0 ? 'Q3' : 'Q1';
  else if (N === 1) id = M === 1 ? 'Q4' : 'Q5';
  else id = K > 0 ? 'Q6' : 'Q7';
  const text = RISK_HEADLINES[id].replace('{N}', String(N)).replace('{M}', String(M)).replace('{K}', String(K)).replace('{D}', String(dropPoints));
  return { id, text, N, M, K };
}
