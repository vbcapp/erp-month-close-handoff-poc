// ============================================================
// 清洗層：把讀好的列分成「納入候選」「待處理」，並列出「資料提醒」
// ------------------------------------------------------------
// 依據：計算規格第四、五、七節。和基準日無關的事都在這裡做完；
// 和基準日有關的（納入範圍、逾期、逐月表）在 report.js。
// 原則：算不出來 → 待處理（說明原因，不補零、不硬合併）；有疑慮但算得出來 → 照算＋提醒。
// ============================================================

import { COLUMNS, TAX_ID_LENGTH, AMOUNT_MISMATCH_TOLERANCE, LATEST_DATE_SUSPECT } from '../config.js';
import { makeIssue } from '../csv/readCsv.js';
import { PENDING_SCOPE, SCOPE_RESULT, RESULT, ISSUE_TEXT } from '../issueText.js';
import { lastDayOfMonth, monthOf, monthDiff, fmtPrice, fmtMoney } from './util.js';

const LABEL = Object.fromEntries(COLUMNS.map((c) => [c.key, c.label]));
const shown = (v) => (v == null || v === '' ? '（空白）' : v);

/** 統一編號檢查碼（財政部規則，可被 5 整除；第 7 碼為 7 時有例外）。只用來在技術資訊計數，不影響計算。 */
export function taxIdChecksumOk(id) {
  if (!/^\d{8}$/.test(id)) return false;
  const w = [1, 2, 1, 2, 1, 2, 4, 1];
  let sum = 0;
  for (let i = 0; i < 8; i += 1) {
    const p = Number(id[i]) * w[i];
    sum += Math.floor(p / 10) + (p % 10);
  }
  return sum % 5 === 0 || (id[6] === '7' && (sum + 1) % 5 === 0);
}

/** 待處理清單、資料提醒清單共用：方便經理回 ERP 查的欄位（只在本機顯示） */
function keyFields(row) {
  return {
    orderDate: row.raw.orderDate, orderNo: row.raw.orderNo, custName: row.raw.custName,
    itemName: row.raw.itemName, amount: row.raw.amount,
  };
}

function reason(code, row, key, extra = '') {
  return makeIssue({ severity: 'error', code, excelRow: row.excelRow, column: LABEL[key], rawValue: shown(row.raw[key]), extra });
}

/** 一列的待處理原因（計算規格第五節） */
function pendingReasons(row) {
  if (row.rowIssue) return [row.rowIssue];
  const v = row.values;
  const out = [];
  if (v.orderDate == null) out.push(reason('orderDateBad', row, 'orderDate'));
  if (v.taxId == null) out.push(reason('taxIdBlank', row, 'taxId', row.fails.taxId ? '被 Excel 轉成科學記號，看不出原本的號碼' : ''));
  if (v.amount == null) out.push(reason('amountBad', row, 'amount'));
  if (v.qty == null) out.push(reason('qtyBad', row, 'qty'));
  if (v.unitCost == null) out.push(reason('unitCostBad', row, 'unitCost'));
  if (v.qty === 0 && v.unitPrice == null) out.push(reason('qtyZeroNoPrice', row, 'unitPrice', '數量為 0'));
  if (v.dueDate == null) out.push(reason('dueDateBad', row, 'dueDate'));
  if (row.raw.paidDate !== '' && v.paidDate == null) out.push(reason('paidDateBad', row, 'paidDate'));
  return out;
}

/**
 * @param {ReturnType<import('../csv/readCsv.js').readErpCsv>} read
 */
export function cleanRows(read) {
  const pending = [];          // { excelRow, scope, reasons, key }
  const reminders = [];        // Issue + key
  const records = [];          // 可以進計算的列（含「只不納入逾期」的列）
  const fileNotices = [];      // 整份檔案層級、和清洗有關的提示

  // ---------- 1. 逐列分類 ----------
  for (const row of read.rows) {
    const reasons = pendingReasons(row);
    const scope = reasons.some((r) => PENDING_SCOPE[r.code] === 'all' || !PENDING_SCOPE[r.code]) ? 'all'
      : reasons.length ? 'overdue' : null;
    if (scope) {
      // 結果行跟著「這一列」走：同一列多個原因，結果都取最大的影響範圍（計算規格第五節）
      for (const r of reasons) if (r.code !== 'unexpectedRow') r.result = SCOPE_RESULT[scope];
      pending.push({ excelRow: row.excelRow, scope, reasons, key: keyFields(row) });
    }
    if (scope === 'all') continue;

    const v = row.values;
    const priceBackfilled = v.unitPrice == null;
    const unitPriceUsed = priceBackfilled ? v.amount / v.qty : v.unitPrice;
    records.push({
      excelRow: row.excelRow,
      raw: row.raw,
      orderDate: v.orderDate,
      month: monthOf(v.orderDate),
      orderNo: v.orderNo,
      custKey: v.taxId,
      qty: v.qty,
      unitPrice: v.unitPrice,
      unitPriceUsed,
      priceBackfilled,
      unitCost: v.unitCost,
      amount: v.amount,
      revenue: v.amount,
      cost: v.qty * v.unitCost,
      dueDate: v.dueDate,
      paidDate: v.paidDate,
      overdueExcluded: scope === 'overdue',
      itemNo: v.itemNo,
      itemName: v.itemName,
      unit: v.unit,
    });

    // ---------- 2. 單列的資料提醒 ----------
    const remind = (code, key, extra = '', causeOverride) => {
      const iss = makeIssue({ severity: 'warn', code, excelRow: row.excelRow, column: LABEL[key], rawValue: shown(row.raw[key]), extra });
      if (causeOverride) { iss.cause = causeOverride; iss.causeKnown = true; }
      reminders.push({ ...iss, key: keyFields(row) });
    };
    if (priceBackfilled) remind('priceBackfilled', 'unitPrice', `回推單價 ${fmtPrice(unitPriceUsed)}`);
    if (v.qty === 0) {
      remind('qtyZero', 'qty', v.amount !== 0 ? `未稅金額 ${fmtMoney(v.amount)}` : '', v.amount !== 0 ? '可能是折讓或補價。' : undefined);
    }
    if (!priceBackfilled) {
      const expect = v.qty * v.unitPrice;
      if (Math.abs(v.amount - expect) > AMOUNT_MISMATCH_TOLERANCE) {
        remind('amountMismatch', 'amount', `數量×單價＝${fmtMoney(expect)}`);
      }
    }
    if (v.paidDate && v.orderDate && v.paidDate < v.orderDate) remind('paidBeforeOrder', 'paidDate', `單據日期 ${v.orderDate}`);
    if (v.unitCost === 0) remind('unitCostZero', 'unitCost');
    if ((v.qty > 0 && v.amount < 0) || (v.qty < 0 && v.amount > 0)) remind('signMismatch', 'amount', `數量 ${row.raw.qty}`);
    for (const k of row.parenKeys) remind('parenNegative', k);
  }

  // ---------- 3. 疑似重複列（20 欄完全相同；照算、不刪） ----------
  // 只看有算進報表的列：這則提醒的結果是「這一列有算進報表」，沒算進報表的列已經在上面的清單裡
  // （第三輪驗收：整份沒算進報表時，這裡不能再說「有算進報表」）
  const notCounted = new Set(pending.filter((p) => p.scope === 'all').map((p) => p.excelRow));
  const seenRows = new Map();
  for (const row of read.rows) {
    if (row.rowIssue || notCounted.has(row.excelRow)) continue;
    const sig = COLUMNS.map((c) => row.raw[c.key]).join('\u0001');
    if (seenRows.has(sig)) {
      const iss = makeIssue({ severity: 'warn', code: 'duplicateRow', excelRow: row.excelRow, column: LABEL.orderNo,
        rawValue: shown(row.raw.orderNo), extra: `和第 ${seenRows.get(sig)} 列 20 欄完全相同` });
      reminders.push({ ...iss, key: keyFields(row) });
    } else seenRows.set(sig, row.excelRow);
  }

  // ---------- 4. 客戶歸戶（以統編） ----------
  const customers = new Map();
  for (const rec of records) {
    let c = customers.get(rec.custKey);
    if (!c) {
      c = { key: rec.custKey, taxId: rec.custKey, names: new Map(), erpCodes: new Set(), rows: 0, firstRow: rec.excelRow, latestRow: null };
      customers.set(rec.custKey, c);
    }
    c.rows += 1;
    const name = rec.raw.custName || '（未填名稱）';
    const n = c.names.get(name) || { count: 0, latest: '' };
    n.count += 1;
    if (rec.orderDate >= n.latest) n.latest = rec.orderDate;
    c.names.set(name, n);
    if (rec.raw.custCode) c.erpCodes.add(rec.raw.custCode);
    if (!c.latestRow || rec.orderDate >= c.latestRow.orderDate) c.latestRow = rec;
  }
  for (const c of customers.values()) {
    // 顯示名稱：出現最多次的寫法；同樣多取最新單據日期那列的寫法（計算規格 4-4）
    const sorted = [...c.names.entries()].sort((a, b) => b[1].count - a[1].count || (b[1].latest > a[1].latest ? 1 : -1));
    c.displayName = sorted[0][0];
    c.otherNames = sorted.slice(1).map(([n]) => n);
    c.contact = { contact: c.latestRow.raw.contact, phone: c.latestRow.raw.phone, email: c.latestRow.raw.email };
    delete c.latestRow;
  }

  // ---------- 5. 客戶層級的資料提醒 ----------
  for (const c of customers.values()) {
    if (c.names.size > 1 || c.erpCodes.size > 1) {
      const iss = makeIssue({ severity: 'warn', code: 'sameTaxIdDiffName', excelRow: c.firstRow, column: '統一編號',
        rawValue: c.taxId, extra: `客戶名稱有 ${[...c.names.keys()].map((n) => `「${n}」`).join('、')}，ERP 客戶代號有 ${[...c.erpCodes].join('／') || '（空白）'}，共 ${c.rows} 列` });
      iss.result = RESULT.customerCounted;
      reminders.push({ ...iss, key: { custName: c.displayName } });
    }
  }
  const byName = new Map();
  for (const c of customers.values()) {
    for (const name of c.names.keys()) {
      if (!byName.has(name)) byName.set(name, new Set());
      byName.get(name).add(c.taxId);
    }
  }
  for (const [name, ids] of byName) {
    if (ids.size > 1) {
      const first = Math.min(...[...ids].map((id) => customers.get(id).firstRow));
      const iss = makeIssue({ severity: 'warn', code: 'sameNameDiffTaxId', excelRow: first, column: '客戶名稱',
        rawValue: name, extra: `出現在統編 ${[...ids].join('、')}`, result: RESULT.customerCounted });
      reminders.push({ ...iss, key: { custName: name } });
    }
  }
  let checksumFail = 0;
  for (const c of customers.values()) {
    const id = c.taxId;
    if (new RegExp(`^\\d{${TAX_ID_LENGTH}}$`).test(id)) {
      if (!taxIdChecksumOk(id)) checksumFail += 1;
      continue;
    }
    const padded = /^\d+$/.test(id) ? id.padStart(TAX_ID_LENGTH, '0') : null;
    const twin = padded && padded !== id && customers.has(padded);
    const iss = makeIssue({
      severity: 'warn', code: twin ? 'taxIdLostZero' : 'taxIdFormat', excelRow: c.firstRow, column: '統一編號', rawValue: id,
      extra: twin ? `共 ${id.length} 碼，可能是 ${padded} 少了開頭的 0` : `共 ${id.length} 碼`,
      result: RESULT.customerCounted,
    });
    reminders.push({ ...iss, key: { custName: c.displayName } });
  }

  // ---------- 6. 預設基準日與「最晚日期疑似打錯」 ----------
  const dated = read.rows.map((r) => r.values.orderDate).filter(Boolean).sort();
  const latestOrderDate = dated.length ? dated[dated.length - 1] : null;
  const defaultClosingDate = latestOrderDate ? lastDayOfMonth(latestOrderDate) : null;
  if (latestOrderDate) {
    const latestMonth = monthOf(latestOrderDate);
    const inLatest = dated.filter((d) => monthOf(d) === latestMonth).length;
    const prev = dated.filter((d) => monthOf(d) < latestMonth).pop();
    if (prev && inLatest <= LATEST_DATE_SUSPECT.maxRows && monthDiff(monthOf(prev), latestMonth) - 1 > LATEST_DATE_SUSPECT.gapMonths) {
      fileNotices.push(makeIssue({ severity: 'warn', code: 'latestDateSuspect', column: '單據日期', rawValue: latestOrderDate,
        extra: `最晚月份 ${latestMonth} 只有 ${inLatest} 列，前一個有資料的月份是 ${monthOf(prev)}` }));
    }
  }

  // ---------- 7. 一列都沒辦法算 → 整份檔案層級一則提示（計算規格 v2.3 5-1b） ----------
  // fileLevel：'noDates'＝所有列的單據日期都讀不出來（不逐列洗版，明細放技術檢查面板）
  //            'noCountable'＝有資料但每一列都沒有算進報表（逐列原因照常列在清單）
  let fileLevel = null;
  // 讀得到欄位的列（欄數不符、未預期錯誤的列沒有日期可看）裡，單據日期讀不出來的（空白也算）
  const dateFails = read.rows.filter((r) => !r.rowIssue && !r.values.orderDate);
  if (records.length === 0 && read.rows.length > 0) {
    if (dated.length === 0 && dateFails.length) {
      fileLevel = 'noDates';
      const first = dateFails.find((r) => r.raw.orderDate) || dateFails[0]; // 例子取第一個有寫東西的列
      fileNotices.push(makeIssue({
        severity: 'error', code: 'noDates',
        found: ISSUE_TEXT.noDates.found.replace('{row}', first.excelRow).replace('{raw}', first.raw.orderDate || '（空白）'),
      }));
    } else {
      fileLevel = 'noCountable';
      fileNotices.push(makeIssue({
        severity: 'error', code: 'noCountable',
        found: ISSUE_TEXT.noCountable.found.replace('{n}', read.rows.length),
      }));
    }
  }

  reminders.sort((a, b) => (a.excelRow ?? 0) - (b.excelRow ?? 0));
  pending.sort((a, b) => a.excelRow - b.excelRow);

  return {
    records, pending, reminders, customers, fileNotices,
    latestOrderDate, defaultClosingDate, fileLevel,
    dateFailRows: fileLevel === 'noDates' ? dateFails.map((r) => ({ excelRow: r.excelRow, raw: r.raw.orderDate })) : [],
    stats: { checksumFail, customers: customers.size },
  };
}
