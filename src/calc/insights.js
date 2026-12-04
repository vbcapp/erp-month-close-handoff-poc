// ============================================================
// 進階洞察的計算（進階洞察補充規格 v2.8）
// ------------------------------------------------------------
// 5 張圖各一個純函式：輸入＝清洗後資料（clean）＋ buildReport() 的結果（含基準日）＋設定。
// 只在本機畫面使用，交接包產生程式不可以引用這裡的結果。
// 既有計算一律不動；用到既有結果（逾期明細、低於成本明細）時直接讀 report。
// 計算都不先四捨五入，顯示時才四捨五入。
// ============================================================

import {
  MARGIN_ALERT, PRICE_GAP_ALERT, PRICE_GAP_TOP, LATE_TREND_MONTHS, LATE_TREND_MIN_DAYS, INSIGHT_TOP_DRIVERS,
} from '../config.js';
import { addMonths, daysBetween, lastDayOfMonth, monthDiff, monthOf } from './util.js';

const EPS = 1e-9;

/** 銷貨列：數量 > 0 且未稅金額 > 0（第一節）；其他納入列都是退貨／折讓列 */
export const isSale = (r) => r.qty > 0 && r.amount > 0;

/** 業務員欄去頭尾空白；空白歸「（未填業務員）」 */
export const NO_REP = '（未填業務員）';
export function repOf(r) {
  const s = String(r.raw?.salesRep ?? '').replace(/^[\s　 ]+|[\s　 ]+$/g, '');
  return s || NO_REP;
}

const sum = (rows, f) => rows.reduce((s, r) => s + f(r), 0);
const byText = (a, b) => String(a).localeCompare(String(b));

/** 納入資料依期間分好：前期（MARGIN_ALERT 比較期）、本月、近 3 個月（前期＋本月） */
export function periods(clean, report) {
  const included = clean.records.filter((r) => r.orderDate <= report.closingDate);
  const comp = new Set(report.compMonths);
  const base = included.filter((r) => r.month === report.baseMonth);
  const prev = included.filter((r) => comp.has(r.month));
  return { included, base, prev, recent: prev.concat(base) };
}

// ------------------------------------------------------------
// 1 號：毛利為什麼掉（第三節）
// ------------------------------------------------------------
/**
 * 把前期→本月的全公司毛利率變化拆成客戶組合、降價、進貨變貴三段（3-2）。
 * ok:false 時 reason：'bothNone' 前期與本月都算不出來（小修 #17）、'compNone' 前期沒有交易或收入 ≤ 0、'baseNone' 本月沒有交易或收入 ≤ 0、'mixNegative' R′ ≤ 0。
 */
export function marginBridge(clean, report, top = INSIGHT_TOP_DRIVERS) {
  const { base, prev } = periods(clean, report);
  const RP = sum(prev, (r) => r.revenue);
  const CP = sum(prev, (r) => r.cost);
  const RB = sum(base, (r) => r.revenue);
  const CB = sum(base, (r) => r.cost);
  const head = { compMonths: report.compMonths, baseMonth: report.baseMonth, RP, CP, RB, CB };
  const compBad = !prev.length || RP <= 0;
  const baseBad = !base.length || RB <= 0;
  if (compBad && baseBad) return { ...head, ok: false, reason: 'bothNone' };
  if (compBad) return { ...head, ok: false, reason: 'compNone' };
  if (baseBad) return { ...head, ok: false, reason: 'baseNone' };
  const mP = (RP - CP) / RP;
  const mB = (RB - CB) / RB;

  // 同一家客戶 × 同一個品號為一組；品號空白的列不分組（算在客戶組合）
  const key = (r) => `${r.custKey}\u0000${r.itemNo}`;
  const agg = (rows) => {
    const m = new Map();
    for (const r of rows) {
      if (!isSale(r) || r.itemNo == null) continue;
      const k = key(r);
      const a = m.get(k) || { custKey: r.custKey, itemNo: r.itemNo, itemName: r.itemName, nameDate: '', qty: 0, amt: 0, cost: 0 };
      a.qty += r.qty; a.amt += r.amount; a.cost += r.cost;
      if (r.orderDate >= a.nameDate) { a.nameDate = r.orderDate; a.itemName = r.itemName; }
      m.set(k, a);
    }
    return m;
  };
  const pAgg = agg(prev);
  const bAgg = agg(base);
  const groups = [];
  for (const [k, b] of bAgg) {
    const p = pAgg.get(k);
    if (!p || !(p.qty > 0) || !(p.amt > 0)) continue;
    groups.push({ custKey: b.custKey, itemNo: b.itemNo, itemName: b.itemName, q: b.qty, amtB: b.amt, costB: b.cost, pBar: p.amt / p.qty, cBar: p.cost / p.qty });
  }
  groups.sort((a, b) => byText(a.custKey, b.custKey) || byText(a.itemNo, b.itemNo));

  const compAmt = sum(groups, (g) => g.amtB);
  const compCost = sum(groups, (g) => g.costB);
  const RO = RB - compAmt;
  const CO = CB - compCost;
  const Rp = sum(groups, (g) => g.q * g.pBar) + RO;
  const Cp = sum(groups, (g) => g.q * g.cBar) + CO;
  const common = { ...head, mP, mB, total: (mB - mP) * 100, comparable: groups.length, comparableShare: compAmt / RB, Rp, Cp, RO, CO };
  if (Rp <= 0) return { ...common, ok: false, reason: 'mixNegative' };

  const m1 = (Rp - Cp) / Rp;
  const m2 = (RB - Cp) / RB;
  const mix = (m1 - mP) * 100;
  const price = (m2 - m1) * 100;
  const costSeg = (mB - m2) * 100;

  // 影響最大的（3-5）：降價依 q×(本月實收單價 − p̄) 由小到大；進貨變貴依 q×(本月單位成本 − c̄) 由大到小
  const priceDrivers = groups.map((g) => ({ ...g, priceB: g.amtB / g.q, effect: g.amtB - g.q * g.pBar }))
    .filter((g) => g.effect < -EPS)
    .sort((a, b) => (a.effect - b.effect) || byText(a.custKey, b.custKey) || byText(a.itemNo, b.itemNo))
    .slice(0, top);
  const costDrivers = groups.map((g) => ({ ...g, costUnitB: g.costB / g.q, effect: g.costB - g.q * g.cBar }))
    .filter((g) => g.effect > EPS)
    .sort((a, b) => (b.effect - a.effect) || byText(a.custKey, b.custKey) || byText(a.itemNo, b.itemNo))
    .slice(0, top);

  return { ...common, ok: true, m1, m2, mix, price, cost: costSeg, groups, priceDrivers, costDrivers };
}

// ------------------------------------------------------------
// 2 號：同品項賣價差（第四節）
// ------------------------------------------------------------
/**
 * 近 3 個月銷貨列，依品號 × 客戶算加權平均實收單價（Σ未稅金額 ÷ Σ數量）。
 * 2 家以上客戶買過、單位只有一種的品號才比價。
 */
export function priceSpread(clean, report, { alert = PRICE_GAP_ALERT, top = PRICE_GAP_TOP } = {}) {
  const { recent } = periods(clean, report);
  const items = new Map();
  for (const r of recent) {
    if (!isSale(r) || r.itemNo == null) continue;
    let it = items.get(r.itemNo);
    if (!it) { it = { itemNo: r.itemNo, itemName: r.itemName, nameDate: '', units: new Set(), revenue: 0, custs: new Map() }; items.set(r.itemNo, it); }
    if (r.orderDate >= it.nameDate) { it.nameDate = r.orderDate; it.itemName = r.itemName; }
    it.units.add(r.unit ?? '');
    it.revenue += r.amount;
    const c = it.custs.get(r.custKey) || { custKey: r.custKey, qty: 0, amt: 0 };
    c.qty += r.qty; c.amt += r.amount;
    it.custs.set(r.custKey, c);
  }
  const mixedUnits = [];
  const compared = [];
  for (const it of items.values()) {
    if (it.units.size > 1) {
      mixedUnits.push({ itemNo: it.itemNo, itemName: it.itemName, customers: it.custs.size, units: [...it.units].map((u) => u || '（空白）') });
      continue;
    }
    if (it.custs.size < 2) continue;
    const custs = [...it.custs.values()].map((c) => ({ ...c, avg: c.amt / c.qty }))
      .sort((a, b) => (a.avg - b.avg) || byText(a.custKey, b.custKey));
    const min = custs[0];
    const max = custs[custs.length - 1];
    const gap = max.avg / min.avg - 1;
    compared.push({ itemNo: it.itemNo, itemName: it.itemName, unit: [...it.units][0], revenue: it.revenue, custs, min, max, gap, flagged: gap >= alert - EPS });
  }
  compared.sort((a, b) => (Math.abs(b.gap - a.gap) > EPS ? b.gap - a.gap : 0) || (b.revenue - a.revenue) || byText(a.itemNo, b.itemNo));
  mixedUnits.sort((a, b) => byText(a.itemNo, b.itemNo));
  const shown = compared.slice(0, top);
  return {
    months: [...report.compMonths, report.baseMonth],
    compared, shown, mixedUnits,
    flagged: compared.filter((c) => c.flagged).length,
    moreFlagged: compared.slice(top).filter((c) => c.flagged).length,
    alert,
  };
}

// ------------------------------------------------------------
// 3 號：流失與晚付預警（第五節）
// ------------------------------------------------------------
/** 這一列的晚付天數（5-2 表格）；不算的列回傳 null */
export function lateDays(r, closingDate) {
  if (!(r.amount > 0) || r.overdueExcluded || !r.dueDate) return null;
  if (r.paidDate != null && r.paidDate <= closingDate) return { days: daysBetween(r.dueDate, r.paidDate), unpaid: false };
  if (r.dueDate < closingDate) return { days: daysBetween(r.dueDate, closingDate), unpaid: true };
  return null; // 沒收款而且還沒到期
}

/** 依到期月分組、依金額加權的平均晚付天數 */
function lateSeries(rows, closingDate, baseMonth) {
  const m = new Map();
  for (const r of rows) {
    const d = lateDays(r, closingDate);
    if (!d) continue;
    const month = monthOf(r.dueDate);
    if (month > baseMonth) continue;
    const a = m.get(month) || { month, amount: 0, weighted: 0, rows: 0, unpaid: false };
    a.amount += r.amount; a.weighted += r.amount * d.days; a.rows += 1;
    if (d.unpaid) a.unpaid = true;
    m.set(month, a);
  }
  return [...m.values()].map((a) => ({ ...a, avg: a.weighted / a.amount })).sort((a, b) => byText(a.month, b.month));
}

/** 越付越晚：最近 n 個有資料的到期月逐月增加，且最近比最早多 ≥ minDays */
export function lateTrend(series, n = LATE_TREND_MONTHS, minDays = LATE_TREND_MIN_DAYS) {
  if (series.length < n) return { judged: false, flagged: false };
  const last = series.slice(-n);
  const rising = last.every((p, i) => i === 0 || p.avg > last[i - 1].avg + EPS);
  const diff = last[last.length - 1].avg - last[0].avg;
  return { judged: true, flagged: rising && diff >= minDays - EPS, first: last[0], last: last[last.length - 1], diff, monthsApart: monthDiff(last[0].month, last[last.length - 1].month) };
}

export function churnAndLate(clean, report, { trendMonths = LATE_TREND_MONTHS, minDays = LATE_TREND_MIN_DAYS } = {}) {
  const { included, base, prev } = periods(clean, report);
  const overdueBy = new Map(report.overdue.map((g) => [g.key, g.amount]));

  // ---------- 3a 沒再下單 ----------
  const baseBuyers = new Set(base.filter(isSale).map((r) => r.custKey));
  const prevBuyers = new Set(prev.filter(isSale).map((r) => r.custKey));
  const churned = [...prevBuyers].filter((k) => !baseBuyers.has(k)).map((key) => {
    const pRows = prev.filter((r) => r.custKey === key);
    const orders = new Set(pRows.filter(isSale).map((r) => r.orderNo || '（無單號）'));
    const lastOrderDate = included.filter((r) => r.custKey === key && isSale(r)).reduce((d, r) => (r.orderDate > d ? r.orderDate : d), '');
    return { key, prevRevenue: sum(pRows, (r) => r.revenue), prevOrders: orders.size, lastOrderDate, overdue: overdueBy.get(key) ?? null };
  }).sort((a, b) => (b.prevRevenue - a.prevRevenue) || byText(a.key, b.key));

  // ---------- 3b 越付越晚 ----------
  const byCust = new Map();
  for (const r of included) {
    if (!byCust.has(r.custKey)) byCust.set(r.custKey, []);
    byCust.get(r.custKey).push(r);
  }
  const customers = [];
  for (const [key, rows] of byCust) {
    const series = lateSeries(rows, report.closingDate, report.baseMonth);
    if (!series.length) continue;
    customers.push({ key, series, latest: series[series.length - 1], ...lateTrend(series, trendMonths, minDays) });
  }
  const flagged = customers.filter((c) => c.flagged)
    .sort((a, b) => (b.latest.avg - a.latest.avg) || byText(a.key, b.key));
  const chartMonths = Array.from({ length: 6 }, (_, i) => addMonths(report.baseMonth, i - 5));
  return {
    closingDate: report.closingDate,
    baseMonth: report.baseMonth,
    partialMonth: report.closingDate !== lastDayOfMonth(report.closingDate),
    churned,
    late: { customers, flagged, others: customers.length - flagged.length, company: lateSeries(included, report.closingDate, report.baseMonth), chartMonths },
  };
}

// ------------------------------------------------------------
// 4 號：客戶健康四象限（第六節）
// ------------------------------------------------------------
export function median(values) {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

export const QUADRANTS = ['TR', 'BR', 'TL', 'BL'];

export function customerQuadrants(clean, report) {
  const { recent } = periods(clean, report);
  const overdueBy = new Map(report.overdue.map((g) => [g.key, g.amount]));
  const m = new Map();
  for (const r of recent) {
    const a = m.get(r.custKey) || { key: r.custKey, revenue: 0, cost: 0 };
    a.revenue += r.revenue; a.cost += r.cost;
    m.set(r.custKey, a);
  }
  const all = [...m.values()].map((c) => ({ ...c, margin: c.revenue > 0 ? (c.revenue - c.cost) / c.revenue : null, overdue: overdueBy.get(c.key) ?? 0 }));
  const plotted = all.filter((c) => c.revenue > 0).sort((a, b) => (b.revenue - a.revenue) || byText(a.key, b.key));
  const excluded = all.filter((c) => !(c.revenue > 0)).sort((a, b) => (a.revenue - b.revenue) || byText(a.key, b.key));
  const R = sum(recent, (r) => r.revenue);
  const C = sum(recent, (r) => r.cost);
  const companyMargin = R > 0 ? (R - C) / R : null;
  const months = [...report.compMonths, report.baseMonth];
  if (plotted.length < 4 || companyMargin == null) {
    return { months, ok: false, reason: plotted.length < 4 ? 'tooFew' : 'companyNone', plotted, excluded, companyMargin, medianRevenue: null, counts: null };
  }
  const medianRevenue = median(plotted.map((c) => c.revenue));
  // 剛好落在線上的算右邊／上面
  for (const c of plotted) {
    const right = c.revenue >= medianRevenue - 1e-6;
    const up = c.margin >= companyMargin - EPS;
    c.quadrant = up ? (right ? 'TR' : 'TL') : (right ? 'BR' : 'BL');
  }
  const counts = Object.fromEntries(QUADRANTS.map((q) => [q, plotted.filter((c) => c.quadrant === q).length]));
  return { months, ok: true, plotted, excluded, companyMargin, medianRevenue, counts, bigLoss: plotted.filter((c) => c.quadrant === 'BR') };
}

// ------------------------------------------------------------
// 5 號：業務員視角（第七節，依每一列上的業務員歸屬）
// ------------------------------------------------------------
export function salesReps(clean, report) {
  const { included, base, prev } = periods(clean, report);
  const reps = new Map();
  const get = (name) => {
    if (!reps.has(name)) reps.set(name, { name, custs: new Set(), revB: 0, costB: 0, rowsB: 0, revP: 0, costP: 0, rowsP: 0, below: 0, overdue: 0 });
    return reps.get(name);
  };
  for (const r of base) { const a = get(repOf(r)); a.revB += r.revenue; a.costB += r.cost; a.rowsB += 1; a.custs.add(r.custKey); }
  for (const r of prev) { const a = get(repOf(r)); a.revP += r.revenue; a.costP += r.cost; a.rowsP += 1; }
  for (const o of report.belowCost) for (const l of o.lines) get(repOf(l)).below += 1;
  const byRow = new Map(included.map((r) => [r.excelRow, r]));
  for (const g of report.overdue) {
    for (const o of g.orders) for (const l of o.lines) {
      const rec = byRow.get(l.excelRow);
      get(rec ? repOf(rec) : NO_REP).overdue += l.amount;
    }
  }
  const rows = [...reps.values()]
    .filter((a) => a.rowsB > 0 || a.below > 0 || a.overdue > 0)
    .map((a) => {
      const marginB = a.rowsB && a.revB > 0 ? (a.revB - a.costB) / a.revB : null;
      const marginP = a.rowsP && a.revP > 0 ? (a.revP - a.costP) / a.revP : null;
      return { name: a.name, customers: a.custs.size, revenue: a.revB, cost: a.costB, rows: a.rowsB, margin: marginB, prevMargin: marginP,
        change: marginB != null && marginP != null ? (marginB - marginP) * 100 : null, below: a.below, overdue: a.overdue };
    })
    .sort((a, b) => {
      const na = a.revenue > 0 ? 0 : 1;
      const nb = b.revenue > 0 ? 0 : 1;
      return (na - nb) || (b.revenue - a.revenue) || byText(a.name, b.name);
    });
  const low = MARGIN_ALERT.lowMarginPct;
  const maxBelow = Math.max(0, ...rows.map((x) => x.below));
  // 小修 #22：毛利率低於門檻一律寫；「低於成本最多」只在 2 位以上業務員、且最多那位 ≥ 2 筆時寫（並列全列）；同一人只寫一次
  const belowCounts = rows.length >= 2 && maxBelow >= 2;
  const attention = rows.filter((x) => (x.margin != null && x.margin * 100 < low - EPS) || (belowCounts && x.below === maxBelow)).map((x) => x.name);
  return {
    rows,
    single: rows.length <= 1,
    attention,
    check: {
      revenue: sum(rows, (x) => x.revenue), companyRevenue: sum(base, (r) => r.revenue),
      below: sum(rows, (x) => x.below), belowLines: report.belowLines,
      overdue: sum(rows, (x) => x.overdue), overdueTotal: report.overdueTotal,
    },
  };
}

// ------------------------------------------------------------
/**
 * 4 號橫軸（小修 #23）：範圍依實際最低、最高收入，對數空間兩端各延伸 0.1。
 * 刻度：範圍內的 10 的次方；不到 2 個改用 1、2、5 的倍數；還不到 2 個就標最低、最高收入的實際金額。
 */
export function quadAxis(minRev, maxRev) {
  const lo = Math.log10(minRev) - 0.1;
  const hi = Math.log10(maxRev) + 0.1;
  const inRange = (v) => Math.log10(v) >= lo - 1e-12 && Math.log10(v) <= hi + 1e-12;
  const decades = [];
  for (let k = Math.ceil(lo); k <= Math.floor(hi); k += 1) decades.push(10 ** k);
  if (decades.length >= 2) return { lo, hi, ticks: decades, kind: 'decade' };
  const steps = [];
  for (let k = Math.floor(lo); k <= Math.ceil(hi); k += 1) for (const m of [1, 2, 5]) { const v = m * 10 ** k; if (inRange(v)) steps.push(v); }
  if (steps.length >= 2) return { lo, hi, ticks: steps, kind: 'step' };
  return { lo, hi, ticks: minRev === maxRev ? [minRev] : [minRev, maxRev], kind: 'actual' };
}
