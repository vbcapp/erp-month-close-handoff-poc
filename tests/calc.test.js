// 清洗與月結報表的計算口徑（計算規格第四～七節）。資料全部是明顯虛構的測試值。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readErpCsv } from '../src/csv/readCsv.js';
import { cleanRows, taxIdChecksumOk } from '../src/calc/clean.js';
import { buildReport } from '../src/calc/report.js';
import { roundHalfAway, fmtPct, fmtPoints, daysBetween, lastDayOfMonth } from '../src/calc/util.js';
import { COLUMNS } from '../src/config.js';

const HEADER = COLUMNS.map((c) => c.label).join(',');
const BASE = {
  orderDate: '2026/07/03', orderNo: 'SO0001', custCode: 'C001', custName: '測試甲（虛構）',
  taxId: '01234567', contact: '測試員甲', phone: '0212345678', email: 'a@a.example',
  address: '虛構市1號', salesRep: '業務測試', itemNo: 'M6', itemName: '測試螺栓',
  qty: '100', unit: 'PCS', unitPrice: '10', unitCost: '8', amount: '1000',
  dueDate: '2026/08/31', paidDate: '2026/08/15', note: '',
};
const row = (o = {}) => COLUMNS.map((c) => (c.key in o ? o[c.key] : BASE[c.key])).join(',');
const run = (rows, closing) => {
  const c = cleanRows(readErpCsv([HEADER, ...rows].join('\n')));
  return { c, r: buildReport(c, closing || c.defaultClosingDate) };
};
/** 一列：收入 rev、成本 cost（數量 1） */
const sale = (date, rev, cost, o = {}) => row({ orderDate: date, qty: '1', unitPrice: String(rev), amount: String(rev), unitCost: String(cost), ...o });

test('小工具：四捨五入 0.5 進位、負數對稱；日期差用日曆日', () => {
  assert.equal(roundHalfAway(2.5), 3);
  assert.equal(roundHalfAway(-2.5), -3);
  assert.equal(roundHalfAway(-0.4), 0);
  assert.ok(!Object.is(roundHalfAway(-0.4), -0));
  assert.equal(fmtPct(0.12345), '12.3%');
  assert.equal(fmtPct(null), null);
  assert.equal(fmtPoints(-9.46), '−9.5');
  assert.equal(daysBetween('2026-06-30', '2026-09-30'), 92);
  assert.equal(lastDayOfMonth('2028-02-10'), '2028-02-29');
});

test('預設基準日＝最晚單據日期所在月份的最後一天', () => {
  const { c } = run([sale('2026/05/02', 100, 50), sale('2026/06/17', 100, 50)]);
  assert.equal(c.latestOrderDate, '2026-06-17');
  assert.equal(c.defaultClosingDate, '2026-06-30');
});

test('收入＝Σ未稅金額；成本＝Σ數量×單位成本；毛利率＝(收入−成本)÷收入', () => {
  const { r } = run([
    row({ orderDate: '2026/06/01', qty: '100', unitPrice: '10', amount: '1000', unitCost: '8' }),
    row({ orderDate: '2026/06/02', qty: '50', unitPrice: '12', amount: '590', unitCost: '9' }), // 金額≠數量×單價：收入照用未稅金額
  ]);
  const m = r.companyMonthly.at(-1);
  assert.equal(m.revenue, 1590);
  assert.equal(m.cost, 1250);
  assert.ok(Math.abs(m.margin - 340 / 1590) < 1e-12);
});

test('逐月毛利率：沒有交易→無交易；收入為零→不適用；變化只和前一個日曆月比', () => {
  const { r } = run([
    sale('2026/04/10', 1000, 800),            // 4 月 20%
    sale('2026/06/10', 1000, 700),            // 5 月無交易；6 月 30%
    sale('2026/06/11', 100, 90, { taxId: '22099131' }),
    sale('2026/06/12', -100, 0, { taxId: '22099131' }), // 6 月收入 0 → 不適用
  ]);
  const a = r.custMonthly.find((x) => x.key === '01234567');
  assert.deepEqual(a.cells.map((x) => x.state), ['ok', 'none', 'ok']);
  assert.equal(a.cells[2].change, null); // 前一月無交易 → —
  const b = r.custMonthly.find((x) => x.key === '22099131');
  assert.equal(b.cells[2].state, 'na');
  assert.equal(r.months.join(','), '2026-04,2026-05,2026-06');
});

test('毛利異常 A：比較期 18.04%、基準月 13.04% → 掉 5.00 個百分點 → 列入（判斷用未四捨五入值）', () => {
  const { r } = run([
    sale('2026/04/10', 10000, 8196), // 比較期 18.04%
    sale('2026/06/10', 10000, 8696), // 基準月 13.04%
  ], '2026-06-30');
  assert.equal(r.marginAlerts.length, 1);
  const a = r.marginAlerts[0];
  assert.equal(a.ruleA, true);
  assert.equal(a.ruleB, false);
  assert.equal(roundHalfAway(a.change, 2), -5);
});

test('毛利異常 A：掉 4.99 個百分點不列入；比較期沒有交易 → A 不適用', () => {
  const { r } = run([sale('2026/04/10', 10000, 8196), sale('2026/06/10', 10000, 8695)], '2026-06-30');
  assert.equal(r.marginAlerts.length, 0);
  const { r: r2 } = run([sale('2026/03/10', 10000, 5000), sale('2026/06/10', 10000, 8900)], '2026-06-30');
  assert.equal(r2.marginAlerts.length, 0); // 比較期 4～5 月沒有交易；基準月 11% 不低於 10%
});

test('毛利異常 B：基準月低於 10%（含負數）；基準月收入為零或無交易不列入；排序 A 在前', () => {
  const { r } = run([
    sale('2026/06/10', 1000, 950, { taxId: '11111111' }),                 // B：5%
    sale('2026/06/10', 1000, 1100, { taxId: '22222222' }),                // B：-10%
    sale('2026/05/10', 1000, 600, { taxId: '33333333' }),
    sale('2026/06/10', 1000, 700, { taxId: '33333333' }),                 // A：40%→30%
    sale('2026/05/10', 1000, 950, { taxId: '44444444' }),                 // 基準月無交易
  ], '2026-06-30');
  assert.deepEqual(r.marginAlerts.map((a) => a.key), ['33333333', '22222222', '11111111']);
});

test('逾期照題目字面：金額>0、收款空白或晚於基準日、到期日早於基準日', () => {
  const D = '2026-06-30';
  const { r } = run([
    row({ orderDate: '2026/05/01', orderNo: 'A1', dueDate: '2026/05/31', paidDate: '' }),           // 逾期 30 天
    row({ orderDate: '2026/05/01', orderNo: 'A2', dueDate: '2026/03/31', paidDate: '2026/07/05' }), // 基準日後才收 → 逾期 91 天
    row({ orderDate: '2026/05/01', orderNo: 'A3', dueDate: '2026/05/31', paidDate: '2026/06/30' }), // 基準日當天收 → 不算
    row({ orderDate: '2026/05/01', orderNo: 'A4', dueDate: '2026/06/30', paidDate: '' }),           // 到期日＝基準日 → 不算
    row({ orderDate: '2026/05/01', orderNo: 'A5', dueDate: '2026/05/01', paidDate: '', qty: '-1', amount: '-10' }), // 金額≤0 → 不算
    row({ orderDate: '2026/05/01', orderNo: 'A6', dueDate: '', paidDate: '' }),                     // 到期日空白 → 只不算逾期
  ], D);
  assert.equal(r.overdue.length, 1);
  const g = r.overdue[0];
  assert.equal(g.lines, 2);
  assert.equal(g.maxDays, 91);
  assert.deepEqual(g.buckets, [1, 0, 0, 1]);
  assert.deepEqual(g.orders.map((o) => o.orderNo), ['A2', 'A1']);
  assert.equal(r.overview.pendingOverdueRows, 1);
  assert.equal(r.overview.includedRows, 6); // A6 照算收入
});

test('低於成本：數量>0 且（回推）單價嚴格小於單位成本；依虧損由大到小', () => {
  const { c, r } = run([
    row({ orderNo: 'B1', qty: '10', unitPrice: '7.9', amount: '79', unitCost: '8' }),
    row({ orderNo: 'B2', qty: '10', unitPrice: '8', amount: '80', unitCost: '8' }),      // 等於成本不算
    row({ orderNo: 'B3', qty: '10', unitPrice: '', amount: '50', unitCost: '8' }),       // 回推單價 5
    row({ orderNo: 'B4', qty: '-10', unitPrice: '5', amount: '-50', unitCost: '8' }),    // 退貨不算
  ]);
  assert.deepEqual(r.belowCost.map((o) => o.orderNo), ['B3', 'B1']);
  assert.equal(r.belowCost[0].lines[0].profit, -30);
  assert.ok(c.reminders.some((x) => x.code === 'priceBackfilled' && x.excelRow === 4));
});

test('沒有算進報表：統編空白、日期讀不懂、金額空白 → 不補零；金額讀得懂的才加總', () => {
  const { c, r } = run([
    row(),
    row({ taxId: '', amount: '500' }),
    row({ orderDate: '下週', amount: '300' }),
    row({ amount: '' }),
  ]);
  assert.equal(c.records.length, 1);
  assert.equal(r.overview.pendingAllRows, 3);
  assert.equal(r.overview.pendingAmount, 800);
  assert.equal(r.overview.pendingAmountUnknown, 1);
});

test('客戶以統編歸戶；顯示名稱取最常出現的寫法；同名不同統編不合併', () => {
  const { c } = run([
    row({ custName: '測試甲（虛構）' }),
    row({ custName: '測試甲（虛構）' }),
    row({ custName: '測試甲股份有限公司（虛構）', custCode: 'C009' }),
    row({ taxId: '22099131', custName: '測試甲（虛構）' }),
  ]);
  assert.equal(c.customers.size, 2);
  const a = c.customers.get('01234567');
  assert.equal(a.displayName, '測試甲（虛構）');
  assert.deepEqual(a.otherNames, ['測試甲股份有限公司（虛構）']);
  assert.ok(c.reminders.some((x) => x.code === 'sameTaxIdDiffName'));
  assert.ok(c.reminders.some((x) => x.code === 'sameNameDiffTaxId'));
});

test('統編少了開頭的 0：當成另一家、不補、不合併，並提醒', () => {
  const { c } = run([row({ taxId: '01234567' }), row({ taxId: '1234567' })]);
  assert.equal(c.customers.size, 2);
  const w = c.reminders.find((x) => x.code === 'taxIdLostZero');
  assert.ok(w);
  assert.match(w.found, /01234567/);
});

test('重複列照算不刪；基準日之後的列不算、也不屬於待處理', () => {
  const { c, r } = run([row(), row(), sale('2026/08/01', 500, 100)], '2026-07-31');
  assert.equal(c.records.length, 3);
  assert.ok(c.reminders.some((x) => x.code === 'duplicateRow' && x.excelRow === 3));
  assert.equal(r.overview.afterBase, 1);
  assert.equal(r.overview.includedRows, 2);
  assert.equal(r.overview.pendingRows, 0);
});

test('基準日之前沒有任何資料 → 報表標示 empty', () => {
  const { c } = run([row()]);
  const r = buildReport(c, '2026-05-31');
  assert.equal(r.empty, true);
});

test('最晚月份資料特別少且隔太久 → 提醒基準日可能抓錯', () => {
  const { c } = run([sale('2026/03/01', 1, 1), sale('2026/03/02', 1, 1), sale('2026/09/01', 1, 1)]);
  assert.ok(c.fileNotices.some((x) => x.code === 'latestDateSuspect'));
});

test('統編檢查碼只拿來計數，不影響計算', () => {
  assert.equal(taxIdChecksumOk('04595257'), true);
  assert.equal(taxIdChecksumOk('04595258'), false);
});
