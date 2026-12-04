// 客戶獲利風險圖規格 v2.9：A 四象限（每家數字、分界、象限、沒畫原因）與 B 熱力圖（起點月、五級）。資料全部是明顯虛構的測試值。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readErpCsv } from '../src/csv/readCsv.js';
import { cleanRows } from '../src/calc/clean.js';
import { buildReport } from '../src/calc/report.js';
import { customerRisk, heatRow, heatLevel } from '../src/calc/risk.js';
import { COLUMNS, HEAT_STEPS, RISK_LABEL_TOP, MARGIN_ALERT } from '../src/config.js';

const HEADER = COLUMNS.map((c) => c.label).join(',');
const BASE = {
  orderDate: '2026/03/03', orderNo: 'SO0001', custCode: 'C001', custName: '測試甲（虛構）',
  taxId: '10000001', contact: '測試員', phone: '0212345678', email: 'a@a.example',
  address: '虛構市1號', salesRep: '業務測試', itemNo: 'M6', itemName: '測試螺栓',
  qty: '1', unit: 'PCS', unitPrice: '10', unitCost: '8', amount: '10',
  dueDate: '2026/04/30', paidDate: '2026/04/15', note: '',
};
const row = (o = {}) => COLUMNS.map((c) => (c.key in o ? o[c.key] : BASE[c.key])).join(',');
const sale = (who, date, rev, cost) => row({ taxId: who, custName: `測試${who}（虛構）`, orderDate: date, unitPrice: String(rev), amount: String(rev), unitCost: String(cost) });
const run = (rows, closing = '2026-03-31') => buildReport(cleanRows(readErpCsv([HEADER, ...rows].join('\n'))), closing);
const comp = (who) => sale(who, '2026/01/10', 1000, 700); // 比較期（1～2 月合併）毛利率 30%

const R = run([
  comp('10000001'), sale('10000001', '2026/03/10', 1000, 750),      // 甲：剛好掉 5.00 點，收入最小 → 觀察改善
  comp('10000002'), sale('10000002', '2026/03/10', 2000, 1499.78),  // 乙：掉 4.989 點（顯示 5.0，未滿 5 點）→ 一般監控
  comp('10000003'), sale('10000003', '2026/03/10', 3000, 2400),     // 丙：掉 10 點，收入剛好＝中位數 → 優先處理
  comp('10000004'), sale('10000004', '2026/03/10', 4000, 2600),     // 丁：變好 5 點 → 重點維護
  comp('10000005'), sale('10000005', '2026/03/10', 5000, 3900),     // 戊：掉 8 點 → 優先處理
  comp('10000006'),                                                  // 己：3 月沒有交易
  sale('10000007', '2026/03/10', 1000, 500),                         // 庚：1～2 月沒有交易
  sale('10000008', '2026/02/10', 500, 300), sale('10000008', '2026/02/11', -500, -300), sale('10000008', '2026/03/10', 1000, 500), // 辛：比較期合併收入 0
]);

test('A 1-1／1-2：每家 R、m₀、m₁、d、I；中位數、剛好 5.00 點算上面、剛好等於中位數算右邊', () => {
  assert.equal(RISK_LABEL_TOP, 5);
  const q = customerRisk(R);
  assert.equal(q.ok, true);
  assert.equal(q.medianRevenue, 3000);
  const by = Object.fromEntries(q.plotted.map((p) => [p.key, p]));
  assert.equal(by['10000001'].quadrant, 'watch');
  assert.ok(Math.abs(by['10000001'].drop - 5) < 1e-9);
  assert.equal(by['10000003'].quadrant, 'priority');
  assert.ok(Math.abs(by['10000003'].impact - 300) < 1e-6);
  assert.equal(by['10000004'].quadrant, 'maintain');
  assert.equal(by['10000004'].impact, 0);
  assert.equal(by['10000005'].quadrant, 'priority');
  assert.ok(Math.abs(by['10000005'].compMargin - 0.3) < 1e-9 && Math.abs(by['10000005'].baseMargin - 0.22) < 1e-9);
  assert.deepEqual(q.counts, { priority: 2, watch: 1, maintain: 1, monitor: 1 });
  // 排序：象限順序，同象限影響金額大的先
  assert.deepEqual(q.plotted.map((p) => p.key), ['10000005', '10000003', '10000001', '10000004', '10000002']);
});

test('A 1-3 門檻邊界：顯示 5.0 但未滿 5 點 → nearMiss、在下半部；剛好 5.00 點不算 nearMiss', () => {
  const q = customerRisk(R);
  const by = Object.fromEntries(q.plotted.map((p) => [p.key, p]));
  assert.equal(by['10000002'].up, false);
  assert.equal(by['10000002'].nearMiss, true);
  assert.equal(by['10000002'].quadrant, 'monitor');
  assert.equal(by['10000001'].nearMiss, false);
});

test('A 1-2：上半部的客戶＝毛利異常規則 A 的客戶扣掉沒有畫的', () => {
  const q = customerRisk(R);
  const up = q.plotted.filter((p) => p.up).map((p) => p.key).sort();
  const drawn = new Set(q.plotted.map((p) => p.key));
  const ruleA = R.marginAlerts.filter((a) => a.ruleA && drawn.has(a.key)).map((a) => a.key).sort();
  assert.deepEqual(up, ruleA);
  assert.equal(MARGIN_ALERT.dropPoints, 5);
});

test('A 1-1 沒有畫的原因：基準月沒有交易、比較期沒有交易、收入不是正數（每家只算一種）', () => {
  const q = customerRisk(R);
  assert.deepEqual(q.excluded.map((e) => [e.key, e.reason]).sort(), [['10000006', 'noBase'], ['10000007', 'noComp'], ['10000008', 'notPositive']]);
  assert.deepEqual(q.excludedCounts, { noBase: 1, noComp: 1, notPositive: 1 });
  assert.equal(q.plotted.length + q.excluded.length, R.custMonthly.length);
  assert.equal(q.noneDropped, false);
});

test('A 1-4：可比較的客戶少於 4 家不分象限；基準月沒有任何交易；沒有人掉', () => {
  const few = customerRisk(run([comp('10000001'), sale('10000001', '2026/03/10', 1000, 900), comp('10000002'), sale('10000002', '2026/03/10', 1000, 600)]));
  assert.equal(few.ok, false);
  assert.equal(few.plotted.length, 2);
  assert.ok(few.plotted.every((p) => p.quadrant === null));
  const none = customerRisk(run([comp('10000001')], '2026-03-31'));
  assert.equal(none.baseEmpty, true);
  const better = customerRisk(run([comp('10000001'), sale('10000001', '2026/03/10', 1000, 600)]));
  assert.equal(better.noneDropped, true);
});

test('B 2-2 五級依顯示值：+1.0 改善、±0.9 穩定、−1.0／−2.9 輕度、−3.0／−6.9 明顯、−7.0 嚴重；−0.95 顯示 −1.0 算輕度', () => {
  assert.deepEqual(HEAT_STEPS, [1, 3, 7]);
  const cases = [[1, 'up'], [0.96, 'up'], [0.9, 'stable'], [0, 'stable'], [-0.9, 'stable'], [-0.95, 'd1'], [-1, 'd1'], [-2.9, 'd1'],
    [-3, 'd2'], [-6.9, 'd2'], [-6.95, 'd3'], [-7, 'd3'], [-30, 'd3'], [12, 'up']];
  for (const [v, lv] of cases) assert.equal(heatLevel(v), lv, String(v));
});

test('B 2-2／2-3 起點月跳過無交易、收入為 0、收入為負；起點以後的灰格不分級', () => {
  const cell = (state, revenue, margin) => ({ state, revenue, margin, rows: state === 'none' ? 0 : 1 });
  const h = heatRow([
    cell('none', 0, null), cell('na', 0, null), cell('ok', -100, 0.5), // 起點以前
    cell('ok', 1000, 0.3),                                             // 起點 30%
    cell('ok', 1000, 0.2),                                             // −10 點 嚴重
    cell('none', 0, null), cell('ok', -50, 0.1),                       // 起點以後的灰格
    cell('ok', 1000, 0.315),                                           // +1.5 改善
  ]);
  assert.equal(h.startIndex, 3);
  assert.deepEqual(h.cells.map((x) => x.level), ['na', 'na', 'na', 'stable', 'd3', 'na', 'na', 'up']);
  assert.equal(h.cells[3].isStart, true);
  assert.equal(h.cells[3].diff, 0);
  const all = heatRow([cell('none', 0, null), cell('ok', -10, 0.2)]);
  assert.equal(all.startIndex, -1);
  assert.ok(all.cells.every((x) => x.level === 'na'));
});

test('B 用主報表算出來的格子：起點與分級，不改格內數字', () => {
  const c = R.custMonthly.find((x) => x.key === '10000003');
  const h = heatRow(c.cells);
  assert.equal(h.startIndex, R.months.indexOf('2026-01'));
  assert.equal(h.cells[R.months.indexOf('2026-02')].level, 'na'); // 2 月沒有交易
  assert.equal(h.cells[R.months.indexOf('2026-03')].level, 'd3'); // 30% → 20%
});

test('中位數的白話說明句（4 號與客戶獲利風險共用；N＝畫進圖的家數）', async () => {
  const { medianNote } = await import('../src/ui/insights.js');
  assert.equal(medianNote(30), '中位數＝把這 30 家客戶依收入由小到大排好，排在正中間那一家的收入（家數是偶數時，取中間兩家的平均）。一半客戶收入比它高、一半比它低。');
});
