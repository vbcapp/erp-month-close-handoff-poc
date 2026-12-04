// 月結報表圖表改版規格 v2.7 第二節：趨勢線、對比文字、帳齡分段金額、虧損排行。資料全部是明顯虛構的測試值。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readErpCsv } from '../src/csv/readCsv.js';
import { cleanRows } from '../src/calc/clean.js';
import { buildReport } from '../src/calc/report.js';
import {
  trendMonths, buildTrends, buildCompare, overdueAt, overdueAging, lossRanking, monthsLabel, ageBucket, monthlyChartRows,
} from '../src/calc/charts.js';
import { COLUMNS, TREND_MONTHS, LOSS_RANK_TOP, OVERDUE_BUCKETS } from '../src/config.js';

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
const sale = (date, rev, cost, o = {}) => row({ orderDate: date, qty: '1', unitPrice: String(rev), amount: String(rev), unitCost: String(cost), ...o });
const TAX_B = '22099131';
const TAX_C = '04595257';

test('2-1 趨勢月份：基準月往前共 6 個日曆月，不早於資料最早月份', () => {
  assert.equal(TREND_MONTHS, 6);
  assert.deepEqual(trendMonths('2025-01', '2026-03'), ['2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03']);
  assert.deepEqual(trendMonths('2026-02', '2026-03'), ['2026-02', '2026-03']);
  assert.deepEqual(trendMonths('2026-03', '2026-03'), ['2026-03']);
});

test('2-2 趨勢線最後一點＝卡片大數字（收入、毛利率、毛利異常家數、逾期金額）；無交易的月斷開', () => {
  const { c, r } = run([
    sale('2026/02/10', 1000, 700, { dueDate: '2026/03/10', paidDate: '' }),          // 2 月 30%，一直沒收
    sale('2026/03/10', 1000, 700, { dueDate: '2026/04/10', paidDate: '2026/05/20' }), // 3 月 30%，5/20 才收
    // 4 月沒有交易
    sale('2026/05/10', 1000, 800, { dueDate: '2026/05/31', paidDate: '' }),
    sale('2026/06/05', 1000, 900, { dueDate: '2026/06/20', paidDate: '' }),          // 6 月 10%（A：掉幅）
    sale('2026/06/06', 500, 480, { taxId: TAX_B, dueDate: '2026/07/31' }),            // B：4%
  ], '2026-06-30');
  const t = buildTrends(c, r);
  assert.deepEqual(t.months, ['2026-02', '2026-03', '2026-04', '2026-05', '2026-06']);
  const last = t.points.at(-1);
  const base = r.overview.base;
  assert.equal(last.revenue, base.revenue);
  assert.equal(last.margin, base.margin);
  assert.equal(last.alerts, r.marginAlerts.length);
  assert.equal(last.overdue, r.overdueTotal);
  const apr = t.points[2];
  assert.equal(apr.traded, false);
  assert.equal(apr.revenue, null);
  assert.equal(apr.margin, null);
  assert.equal(apr.alerts, null);
  // 4/30 那一刻：2 月那筆（到期 3/10）與 3 月那筆（到期 4/10、5/20 才收）都逾期
  assert.equal(apr.overdue, 2000);
  assert.equal(t.points[3].overdue, 1000 + 0); // 5/31：3 月那筆已收；5 月那筆到期日 5/31 不早於 5/31 → 不算
});

test('2-3 某一天的逾期金額：條件同 6-4，只把基準日換成那一天', () => {
  const { c } = run([
    sale('2026/05/01', 100, 50, { dueDate: '2026/05/20', paidDate: '' }),
    sale('2026/05/01', 200, 50, { dueDate: '2026/05/20', paidDate: '2026/06/10', taxId: TAX_B }),
    sale('2026/05/01', 400, 50, { dueDate: '2026/05/31', paidDate: '' , taxId: TAX_C }),
    sale('2026/06/05', 800, 50, { dueDate: '2026/06/06', paidDate: '' }),
  ]);
  assert.equal(overdueAt(c.records, '2026-05-31'), 300);  // 第 3 筆到期日＝d，不算；第 4 筆單據日期晚於 d
  assert.equal(overdueAt(c.records, '2026-06-10'), 1300); // 6/10 收款＝d → 已收
  assert.equal(overdueAt(c.records, '2026-06-09'), 1500);
});

test('2-3 只不納入逾期的列，趨勢線的逾期金額也不算；最後一點仍＝卡片逾期金額', () => {
  const { c, r } = run([
    sale('2026/05/01', 100, 50, { dueDate: '2026/05/20', paidDate: '' }),
    sale('2026/05/02', 300, 50, { dueDate: '', paidDate: '', taxId: TAX_B }), // 到期日空白 → 只不納入逾期
  ], '2026-06-30');
  assert.ok(c.records.some((x) => x.overdueExcluded));
  const t = buildTrends(c, r);
  assert.equal(t.points.at(-1).overdue, r.overdueTotal);
  assert.equal(r.overdueTotal, 100);
});

test('2-2 逐月重算毛利異常家數：每個月都和把那個月當基準月時的報表一致', () => {
  const rows = [
    sale('2026/01/10', 1000, 600), sale('2026/02/10', 1000, 600), sale('2026/03/10', 1000, 800),
    sale('2026/04/10', 1000, 950), sale('2026/05/10', 1000, 600), sale('2026/06/10', 1000, 700),
    sale('2026/02/11', 500, 480, { taxId: TAX_B }), sale('2026/04/11', 500, 300, { taxId: TAX_B }), sale('2026/06/11', -200, 50, { taxId: TAX_B }),
    sale('2026/03/12', 800, 700, { taxId: TAX_C }), sale('2026/05/12', 800, 760, { taxId: TAX_C }),
  ];
  const { c, r } = run(rows, '2026-06-30');
  const t = buildTrends(c, r);
  for (const p of t.points) {
    if (!p.traded) continue;
    const other = buildReport(c, p.cutoff);
    assert.equal(p.alerts, other.marginAlerts.length, p.month);
    assert.equal(p.overdue, other.overdueTotal, p.month);
  }
});

test('2-2 毛利率趨勢：收入為 0（不適用）或收入為負的月份斷開，並記下原因', () => {
  const { c, r } = run([
    sale('2026/04/10', 1000, 700),
    sale('2026/05/10', 100, 50), sale('2026/05/11', -100, 0, { taxId: TAX_B }),
    sale('2026/06/10', -300, 50),
  ], '2026-06-30');
  const t = buildTrends(c, r);
  assert.deepEqual(t.points.map((p) => p.marginNote), [null, 'na', 'negative']);
  assert.deepEqual(t.points.map((p) => p.margin == null), [false, true, true]);
  assert.equal(t.points.at(-1).revenue, -300); // 收入為負照畫
});

test('2-4 對比文字：收入比上月 %、毛利率比比較期合併的點數與顏色', () => {
  const { r } = run([
    sale('2026/04/10', 1000, 600), sale('2026/05/10', 1000, 600), sale('2026/06/10', 900, 600),
  ], '2026-06-30');
  const cmp = buildCompare(r);
  assert.equal(cmp.revenue.kind, 'ok');
  assert.ok(Math.abs(cmp.revenue.value - (-10)) < 1e-9);
  assert.equal(cmp.revenue.tone, 'warn');
  assert.equal(cmp.compLabel, '4～5 月');
  assert.equal(cmp.margin.kind, 'ok');
  // 6 月 33.3%；4～5 月合併 40% → −6.7 點 → 紅
  assert.ok(Math.abs(cmp.margin.value - ((300 / 900 - 0.4) * 100)) < 1e-9);
  assert.equal(cmp.margin.tone, 'bad');

  const mild = buildCompare(run([sale('2026/04/10', 1000, 600), sale('2026/05/10', 1000, 600), sale('2026/06/10', 1000, 620)], '2026-06-30').r);
  assert.equal(mild.margin.tone, 'warn'); // −2.0 點
  const up = buildCompare(run([sale('2026/05/10', 1000, 600), sale('2026/06/10', 1100, 600)], '2026-06-30').r);
  assert.equal(up.margin.tone, null);
  assert.equal(up.revenue.tone, null);
  const exact = buildCompare(run([sale('2026/05/10', 1000, 600), sale('2026/06/10', 1000, 650)], '2026-06-30').r);
  assert.equal(exact.margin.tone, 'bad'); // 剛好掉 5.0 點 → 紅（和 6-3 的「含」一致）
  // 1-4 小修：顏色看四捨五入後的顯示值
  const shown5 = buildCompare(run([sale('2026/05/10', 1000, 600), sale('2026/06/10', 10000, 6496)], '2026-06-30').r);
  assert.ok(shown5.margin.value > -5 && shown5.margin.value < -4.95); // 實際 −4.96，顯示「−5.0 點」
  assert.equal(shown5.margin.tone, 'bad');
  const zero = buildCompare(run([sale('2026/05/10', 10000, 6000), sale('2026/06/10', 9996, 5998)], '2026-06-30').r);
  assert.ok(zero.margin.value < 0 && zero.margin.value > -0.05); // 顯示「0.0 點」
  assert.equal(zero.margin.tone, null);
  assert.ok(zero.revenue.value < 0 && zero.revenue.value > -0.05); // −0.04%，顯示「0.0%」
  assert.equal(zero.revenue.tone, null);
});

test('2-4 對比文字的邊界：上月無交易、上月收入不是正數、本月無交易、比較期無交易', () => {
  const prevNone = buildCompare(run([sale('2026/04/10', 1000, 600), sale('2026/06/10', 900, 600)], '2026-06-30').r);
  assert.equal(prevNone.revenue.kind, 'prevNone');
  const first = buildCompare(run([sale('2026/06/10', 900, 600)], '2026-06-30').r);
  assert.equal(first.revenue.kind, 'prevNone');
  assert.equal(first.margin.kind, 'compNone');
  const prevNeg = buildCompare(run([sale('2026/05/10', -100, 0), sale('2026/06/10', 900, 600)], '2026-06-30').r);
  assert.equal(prevNeg.revenue.kind, 'prevNotPositive');
  assert.equal(prevNeg.margin.kind, 'compNone'); // 比較期收入 ≤ 0
  const baseNone = buildCompare(run([sale('2026/05/10', 1000, 600), sale('2026/06/10', 900, 600)], '2026-07-31').r);
  assert.equal(baseNone.revenue.kind, 'baseNone');
  assert.equal(baseNone.margin.kind, 'baseNone');
  for (const x of [prevNone, first, prevNeg, baseNone]) {
    for (const v of [x.revenue.value, x.margin.value]) assert.ok(v == null || Number.isFinite(v));
  }
});

test('2-4 逾期卡：逾期家數與「最長逾期超過 60 天」的家數（60 取設定）', () => {
  const { r } = run([
    sale('2026/03/01', 100, 50, { dueDate: '2026/04/29', paidDate: '' }),                 // 62 天
    sale('2026/03/01', 100, 50, { dueDate: '2026/05/01', paidDate: '', taxId: TAX_B }),   // 60 天
    sale('2026/03/01', 100, 50, { dueDate: '2026/06/01', paidDate: '', taxId: TAX_C }),
  ], '2026-06-30');
  const cmp = buildCompare(r);
  assert.equal(cmp.overdue.customers, 3);
  assert.equal(cmp.overdue.longDays, OVERDUE_BUCKETS[1]);
  assert.equal(cmp.overdue.longCount, 1);
});

test('2-5 帳齡分段金額：依每一列自己的天數歸段，30／31、60／61、90／91 分界正確；四段合計＝小計', () => {
  const due = (d, amt) => sale('2026/03/01', amt, 1, { dueDate: d, paidDate: '' });
  const { r } = run([
    due('2026/05/31', 1),   // 30 天
    due('2026/05/30', 10),  // 31 天
    due('2026/05/01', 100), // 60 天
    due('2026/04/30', 1000), // 61 天
    due('2026/04/01', 10000), // 90 天
    due('2026/03/31', 100000), // 91 天
  ], '2026-06-30');
  assert.deepEqual([30, 31, 60, 61, 90, 91].map(ageBucket), [0, 1, 1, 2, 2, 3]);
  const g = r.overdue[0];
  const a = overdueAging(r).get(g.key);
  assert.deepEqual(a.amounts, [1, 110, 11000, 100000]);
  assert.deepEqual(a.counts, g.buckets); // 筆數和現有分段一致
  assert.equal(a.amounts.reduce((s, x) => s + x, 0), g.amount);
});

test('2-6 虧損排行：虧損＝明細該列毛利取負號；由大到小、同額依單號再依列號；最多 10 筆', () => {
  const rows = [];
  for (let i = 0; i < 12; i += 1) rows.push(row({ orderDate: '2026/06/01', orderNo: `SO${String(20 - i).padStart(3, '0')}`, qty: '10', unitPrice: '5', amount: '50', unitCost: String(6 + (i % 3)) }));
  // 回推單價（單價空白）
  rows.push(row({ orderDate: '2026/06/02', orderNo: 'SO900', qty: '10', unitPrice: '', amount: '40', unitCost: '9' }));
  // 金額不符：單價低於成本，但未稅金額比成本高 → 虧損 ≤ 0，不進排行
  rows.push(row({ orderDate: '2026/06/03', orderNo: 'SO901', qty: '10', unitPrice: '5', amount: '200', unitCost: '6' }));
  const { r } = run(rows, '2026-06-30');
  const k = lossRanking(r);
  assert.equal(LOSS_RANK_TOP, 10);
  assert.equal(k.rows.length, 10);
  assert.equal(k.noLoss, 1);
  assert.equal(k.rows.length + k.more + k.noLoss, r.belowLines);
  const flat = r.belowCost.flatMap((o) => o.lines);
  for (const x of k.rows) {
    const src = flat.find((l) => l.excelRow === x.excelRow);
    assert.equal(x.loss, -src.profit);
  }
  assert.equal(k.rows[0].orderNo, 'SO900'); // 90−40＝50 最大
  for (let i = 1; i < k.rows.length; i += 1) {
    const a = k.rows[i - 1]; const b = k.rows[i];
    assert.ok(a.loss > b.loss || (a.loss === b.loss && String(a.orderKey) <= String(b.orderKey)));
  }
});

test('月份文字與逐月圖的月數上限', () => {
  assert.equal(monthsLabel(['2026-09', '2026-10']), '9～10 月');
  assert.equal(monthsLabel(['2026-10']), '10 月');
  assert.equal(monthsLabel(['2025-12', '2026-01']), '2025 年 12 月～2026 年 1 月');
  // 小修 #14：整段在前一年寫一次年份；跨年不變；同一年不寫年
  assert.equal(monthsLabel(['2025-11', '2025-12'], '2026-01'), '2025 年 11～12 月');
  assert.equal(monthsLabel(['2025-12'], '2026-01'), '2025 年 12 月');
  assert.equal(monthsLabel(['2025-12', '2026-01'], '2026-02'), '2025 年 12 月～2026 年 1 月');
  assert.equal(monthsLabel(['2026-09', '2026-10'], '2026-11'), '9～10 月');
  const rows = [];
  for (let m = 1; m <= 12; m += 1) rows.push(sale(`2025/${String(m).padStart(2, '0')}/05`, 100, 50));
  rows.push(sale('2026/01/05', 100, 50), sale('2026/02/05', 100, 50));
  const { r } = run(rows, '2026-02-28');
  const m = monthlyChartRows(r);
  assert.equal(m.rows.length, 12);
  assert.equal(m.clipped, true);
  assert.equal(m.rows.at(-1).month, '2026-02');
});
