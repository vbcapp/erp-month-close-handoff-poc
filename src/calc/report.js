// ============================================================
// 月結報表：依基準日算出所有區塊
// ------------------------------------------------------------
// 依據：計算規格第一節（題目原文，照字面）與第六節。
// 判斷一律用未四捨五入的數值；顯示時才四捨五入（util.js）。
// 改基準日 → 重新呼叫 buildReport()，代號不變（代號跟檔案綁定）。
// ============================================================

import { MARGIN_ALERT, OVERDUE_BUCKETS } from '../config.js';
import { makeIssue, parseNumber } from '../csv/readCsv.js';
import { RESULT } from '../issueText.js';
import { addMonths, daysBetween, monthOf, monthRange } from './util.js';

const EPS = 1e-9;

/** 毛利率：收入為零 → null（畫面顯示「不適用」） */
export function marginOf(revenue, cost) {
  return revenue === 0 ? null : (revenue - cost) / revenue;
}

/** 一格逐月毛利率的狀態 */
function cell(agg) {
  if (!agg || agg.rows === 0) return { state: 'none', revenue: 0, cost: 0, rows: 0, margin: null };
  const margin = marginOf(agg.revenue, agg.cost);
  return { state: margin == null ? 'na' : 'ok', revenue: agg.revenue, cost: agg.cost, rows: agg.rows, margin, negative: agg.revenue < 0 };
}

function bucketOf(days) {
  for (let i = 0; i < OVERDUE_BUCKETS.length; i += 1) if (days <= OVERDUE_BUCKETS[i]) return i;
  return OVERDUE_BUCKETS.length;
}

/** 天數分級的標籤：['1～30 天', '31～60 天', '61～90 天', '90 天以上'] */
export function bucketLabels(sep = '～') {
  const out = [];
  let lo = 1;
  for (const hi of OVERDUE_BUCKETS) { out.push(`${lo}${sep}${hi} 天`); lo = hi + 1; }
  out.push(`${OVERDUE_BUCKETS[OVERDUE_BUCKETS.length - 1]} 天以上`);
  return out;
}

/**
 * @param {ReturnType<import('./clean.js').cleanRows>} clean
 * @param {string} closingDate 'YYYY-MM-DD'
 */
export function buildReport(clean, closingDate) {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  // 單據日期全部讀不懂時沒有預設基準日：沒有任何一列能算，直接回報「沒有產生報表」
  if (!closingDate) {
    return { empty: true, closingDate: null, baseMonth: null, afterBase: 0, pendingCount: clean.pending.length, noCountable: true };
  }
  const baseMonth = monthOf(closingDate);

  // ---------- 納入範圍：單據日期不晚於基準日 ----------
  const included = clean.records.filter((r) => r.orderDate <= closingDate);
  const afterBase = clean.records.length - included.length;
  const pendingAll = clean.pending.filter((p) => p.scope === 'all');
  // 沒有算進報表的列：未稅金額原文讀得懂的才加總；讀不懂的另外計數（不補零）
  let pendingAmount = 0;
  let pendingAmountUnknown = 0;
  for (const p of pendingAll) {
    const n = parseNumber(p.key.amount).value;
    if (n == null) pendingAmountUnknown += 1; else pendingAmount += n;
  }

  if (included.length === 0) {
    return { empty: true, closingDate, baseMonth, afterBase, pendingCount: clean.pending.length, noCountable: clean.records.length === 0 };
  }

  const firstMonth = included.map((r) => r.month).sort()[0];
  const months = monthRange(firstMonth <= baseMonth ? firstMonth : baseMonth, baseMonth);

  // ---------- 彙總：全公司×月、客戶×月 ----------
  const company = new Map(months.map((m) => [m, { revenue: 0, cost: 0, rows: 0 }]));
  const byCust = new Map();
  for (const r of included) {
    const c = company.get(r.month);
    c.revenue += r.revenue; c.cost += r.cost; c.rows += 1;
    if (!byCust.has(r.custKey)) byCust.set(r.custKey, new Map());
    const cm = byCust.get(r.custKey);
    const a = cm.get(r.month) || { revenue: 0, cost: 0, rows: 0 };
    a.revenue += r.revenue; a.cost += r.cost; a.rows += 1;
    cm.set(r.month, a);
  }

  const companyMonthly = months.map((m) => {
    const a = company.get(m);
    return { month: m, revenue: a.revenue, cost: a.cost, profit: a.revenue - a.cost, rows: a.rows, margin: a.rows ? marginOf(a.revenue, a.cost) : null, negative: a.rows > 0 && a.revenue < 0 };
  });

  // ---------- 各客戶逐月毛利率與變化（6-2） ----------
  const custMonthly = [];
  const remindersByDate = [];
  for (const [key, cm] of byCust) {
    const cust = clean.customers.get(key);
    const cells = months.map((m) => ({ month: m, ...cell(cm.get(m)) }));
    cells.forEach((c, i) => {
      const prev = cells[i - 1];
      c.change = prev && c.state === 'ok' && prev.state === 'ok' ? (c.margin - prev.margin) * 100 : null;
      // 4-8b：這格或前一格收入為負，變化也只供參考
      c.changeNegative = c.change != null && (c.negative || prev.negative);
      if (c.state !== 'none' && c.negative) {
        const iss = makeIssue({ severity: 'warn', code: 'negativeRevenue', excelRow: null, column: c.month, result: RESULT.customerCounted,
          rawValue: null, found: `${cust.displayName}（統編 ${cust.taxId}）${c.month} 收入為負數，不符合規則：客戶單月收入應為正數（收入為負時毛利率照公式算，僅供參考）。` });
        remindersByDate.push({ ...iss, key: { custName: cust.displayName } });
      }
    });
    const periodRevenue = cells.reduce((s, c) => s + c.revenue, 0);
    const periodCost = cells.reduce((s, c) => s + c.cost, 0);
    custMonthly.push({ key, name: cust.displayName, otherNames: cust.otherNames, erpCodes: [...cust.erpCodes], cells, periodRevenue, periodMargin: marginOf(periodRevenue, periodCost), periodNegative: periodRevenue < 0 });
  }
  custMonthly.sort((a, b) => b.periodRevenue - a.periodRevenue);

  // ---------- 毛利異常客戶（6-3） ----------
  const compMonths = Array.from({ length: MARGIN_ALERT.compareMonths }, (_, i) => addMonths(baseMonth, -(MARGIN_ALERT.compareMonths - i)));
  const marginAlerts = [];
  for (const [key, cm] of byCust) {
    const base = cm.get(baseMonth);
    if (!base || base.rows === 0 || base.revenue === 0) continue;
    const baseMargin = marginOf(base.revenue, base.cost);
    let compRev = 0; let compCost = 0; let compRows = 0;
    for (const m of compMonths) { const a = cm.get(m); if (a) { compRev += a.revenue; compCost += a.cost; compRows += a.rows; } }
    const compMargin = compRows && compRev !== 0 ? marginOf(compRev, compCost) : null;
    const change = compMargin == null ? null : (baseMargin - compMargin) * 100;
    const ruleA = change != null && change <= -MARGIN_ALERT.dropPoints + EPS;
    const ruleB = baseMargin * 100 < MARGIN_ALERT.lowMarginPct - EPS;
    if (!ruleA && !ruleB) continue;
    const cust = clean.customers.get(key);
    marginAlerts.push({ key, name: cust.displayName, baseRevenue: base.revenue, baseMargin, compMargin, change, ruleA, ruleB,
      baseNegative: base.revenue < 0, compNegative: compMargin != null && compRev < 0 });
  }
  marginAlerts.sort((a, b) => {
    if (a.ruleA !== b.ruleA) return a.ruleA ? -1 : 1;
    if (a.ruleA) return a.change - b.change;
    return a.baseMargin - b.baseMargin;
  });

  // ---------- 逾期帳款（6-4，照題目字面） ----------
  const overdueRows = included.filter((r) => !r.overdueExcluded && r.amount > 0
    && (r.paidDate == null || r.paidDate > closingDate)
    && r.dueDate < closingDate);
  const overdueMap = new Map();
  for (const r of overdueRows) {
    const days = daysBetween(r.dueDate, closingDate);
    let g = overdueMap.get(r.custKey);
    if (!g) {
      const cust = clean.customers.get(r.custKey);
      g = { key: r.custKey, name: cust.displayName, contact: cust.contact, amount: 0, maxDays: 0, lines: 0, orders: new Map(), buckets: new Array(OVERDUE_BUCKETS.length + 1).fill(0) };
      overdueMap.set(r.custKey, g);
    }
    g.amount += r.amount; g.lines += 1; g.maxDays = Math.max(g.maxDays, days);
    g.buckets[bucketOf(days)] += 1;
    const ok = r.orderNo || '（無單號）';
    if (!g.orders.has(ok)) g.orders.set(ok, { orderNo: ok, lines: [], amount: 0, maxDays: 0 });
    const o = g.orders.get(ok);
    o.lines.push({ excelRow: r.excelRow, orderDate: r.orderDate, dueDate: r.dueDate, paidDate: r.paidDate, amount: r.amount, days, item: r.itemName });
    o.amount += r.amount; o.maxDays = Math.max(o.maxDays, days);
  }
  const overdue = [...overdueMap.values()].map((g) => ({ ...g, orders: [...g.orders.values()].sort((a, b) => b.maxDays - a.maxDays) }))
    .sort((a, b) => b.amount - a.amount);
  const overdueTotal = overdue.reduce((s, g) => s + g.amount, 0);

  // ---------- 低於成本明細（6-5） ----------
  const belowRows = included.filter((r) => r.qty > 0 && r.unitPriceUsed < r.unitCost - EPS)
    .map((r) => {
      const cust = clean.customers.get(r.custKey);
      const profit = r.amount - r.qty * r.unitCost;
      return { ...r, custName: cust.displayName, profit, margin: marginOf(r.amount, r.qty * r.unitCost) };
    })
    .sort((a, b) => a.profit - b.profit);
  const belowOrders = new Map();
  for (const r of belowRows) {
    const k = r.orderNo || '（無單號）';
    if (!belowOrders.has(k)) belowOrders.set(k, { orderNo: k, custName: r.custName, custKey: r.custKey, lines: [], profit: 0 });
    const o = belowOrders.get(k);
    o.lines.push(r); o.profit += r.profit;
  }
  const belowCost = [...belowOrders.values()].sort((a, b) => a.profit - b.profit);

  const totals = companyMonthly.reduce((s, m) => ({ revenue: s.revenue + m.revenue, cost: s.cost + m.cost }), { revenue: 0, cost: 0 });
  const baseRow = companyMonthly[companyMonthly.length - 1];
  const prevRow = companyMonthly[companyMonthly.length - 2];

  return {
    empty: false,
    closingDate, baseMonth, months, compMonths,
    overview: {
      firstMonth: months[0], baseMonth,
      readRows: null, // 由呼叫端補（讀檔層的資料列數）
      includedRows: included.length,
      pendingRows: clean.pending.length,
      pendingAllRows: pendingAll.length,
      pendingOverdueRows: clean.pending.length - pendingAll.length,
      pendingAmount, pendingAmountUnknown,
      afterBase,
      customers: byCust.size,
      reminders: clean.reminders.length + remindersByDate.length,
      totalRevenue: totals.revenue, totalCost: totals.cost, totalMargin: marginOf(totals.revenue, totals.cost),
      base: baseRow, prev: prevRow,
    },
    companyMonthly, custMonthly, marginAlerts,
    overdue, overdueTotal, overdueLines: overdueRows.length,
    belowCost, belowLines: belowRows.length,
    remindersByDate,
    elapsedMs: Math.round(((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0) * 10) / 10,
  };
}
