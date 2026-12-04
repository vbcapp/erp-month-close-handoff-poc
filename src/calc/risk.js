// ============================================================
// 客戶獲利風險（客戶獲利風險圖規格 v2.9）
// ------------------------------------------------------------
// A 四象限：每家客戶本月收入 R、前期毛利率 m₀、本月毛利率 m₁、下降幅度 d、影響金額 I、象限。
// B 熱力圖：每家客戶的起點月與每格的五級分級。
// 全部從 buildReport() 的 custMonthly（每格收入、成本）與 compMonths 推出來，
// 毛利率一律用 report.js 的 marginOf，不另寫一套算法；判斷用未四捨五入的數值。
// 只在本機畫面，不進交接包。
// ============================================================

import { MARGIN_ALERT, HEAT_STEPS } from '../config.js';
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
