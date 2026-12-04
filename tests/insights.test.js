// 進階洞察補充規格 v2.8：毛利拆解、同品項價差、流失與晚付、客戶四象限、業務員視角。資料全部是明顯虛構的測試值。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { readErpCsv } from '../src/csv/readCsv.js';
import { cleanRows } from '../src/calc/clean.js';
import { buildReport } from '../src/calc/report.js';
import { buildCompare } from '../src/calc/charts.js';
import {
  marginBridge, priceSpread, churnAndLate, customerQuadrants, salesReps, lateDays, lateTrend, median, repOf, NO_REP, isSale, quadAxis,
} from '../src/calc/insights.js';
import { COLUMNS, PRICE_GAP_ALERT, PRICE_GAP_TOP, LATE_TREND_MONTHS, LATE_TREND_MIN_DAYS, INSIGHT_TOP_DRIVERS } from '../src/config.js';

const HEADER = COLUMNS.map((c) => c.label).join(',');
const BASE = {
  orderDate: '2026/06/03', orderNo: 'SO0001', custCode: 'C001', custName: '測試甲（虛構）',
  taxId: '01234567', contact: '測試員甲', phone: '0212345678', email: 'a@a.example',
  address: '虛構市1號', salesRep: '業務甲', itemNo: 'M6', itemName: '測試螺栓',
  qty: '100', unit: 'PCS', unitPrice: '10', unitCost: '6', amount: '1000',
  dueDate: '2026/08/31', paidDate: '2026/08/15', note: '',
};
const row = (o = {}) => COLUMNS.map((c) => (c.key in o ? o[c.key] : BASE[c.key])).join(',');
const run = (rows, closing = '2026-06-30') => {
  const c = cleanRows(readErpCsv([HEADER, ...rows].join('\n')));
  return { c, r: buildReport(c, closing) };
};
/** 一列：日期、數量、單價、單位成本（未稅金額＝數量×單價，可另外指定） */
const line = (date, qty, price, cost, o = {}) => row({ orderDate: date, qty: String(qty), unitPrice: price === '' ? '' : String(price), unitCost: String(cost), amount: String(o.amount ?? qty * price), ...o });
const TAX_B = '22099131';
const TAX_C = '04595257';
const TAX_D = '12345675';
const TAX_E = '86753091';
const close6 = (a, b) => Math.abs(a - b) < 1e-6;

test('設定預設值（第一節）', () => {
  assert.equal(PRICE_GAP_ALERT, 0.2);
  assert.equal(PRICE_GAP_TOP, 10);
  assert.equal(LATE_TREND_MONTHS, 3);
  assert.equal(LATE_TREND_MIN_DAYS, 10);
  assert.equal(INSIGHT_TOP_DRIVERS, 3);
});

test('銷貨列與業務員：數量 > 0 且金額 > 0 才是銷貨列；業務員去頭尾空白，空白歸「（未填業務員）」', () => {
  assert.equal(isSale({ qty: 1, amount: 1 }), true);
  assert.equal(isSale({ qty: -1, amount: -10 }), false);
  assert.equal(isSale({ qty: 0, amount: 10 }), false);
  assert.equal(isSale({ qty: 5, amount: 0 }), false);
  assert.equal(repOf({ raw: { salesRep: '　業務乙 ' } }), '業務乙');
  assert.equal(repOf({ raw: { salesRep: '' } }), NO_REP);
  assert.equal(repOf({ raw: {} }), NO_REP);
});

test('1 號：只有降價時，降價那段＝總變化，客戶組合與進貨變貴都是 0；總變化＝毛利率卡的「比前期」', () => {
  const { c, r } = run([
    line('2026/04/10', 100, 10, 6),            // 前期：同客戶同品號 10 元
    line('2026/06/10', 100, 9, 6),             // 本月：降到 9 元，成本不變
  ]);
  const b = marginBridge(c, r);
  assert.equal(b.ok, true);
  assert.ok(close6(b.mP, 0.4));
  assert.ok(close6(b.mB, 300 / 900));
  assert.ok(close6(b.mix, 0));
  assert.ok(close6(b.cost, 0));
  assert.ok(close6(b.price, b.total));
  assert.ok(Math.abs(b.mix + b.price + b.cost - b.total) < 1e-6);
  assert.ok(close6(b.total, buildCompare(r).margin.value));
  assert.equal(b.priceDrivers.length, 1);
  assert.ok(close6(b.priceDrivers[0].effect, -100)); // 本月少收 100 元＝100 ×（9 − 10）
  assert.equal(b.costDrivers.length, 0);
});

test('1 號：新客戶、前期沒賣過的品項、品號空白、退貨都歸客戶組合；三段相加＝總變化', () => {
  const { c, r } = run([
    line('2026/04/10', 100, 10, 6),                                      // A × M6 前期
    line('2026/05/10', 50, 20, 15, { taxId: TAX_B, itemNo: 'M8' }),      // B × M8 只有前期 → 不可比較
    line('2026/06/10', 100, 9, 7),                                       // A × M6 本月：降價又變貴
    line('2026/06/11', 10, 10, 6, { taxId: TAX_C }),                     // 新客戶
    line('2026/06/12', -5, 9, 7),                                        // 退貨列（A × M6，但不是銷貨列）
    line('2026/06/13', 1, 100, 50, { itemNo: '' }),                      // 品號空白
    line('2026/06/14', 20, 30, 10, { itemNo: 'NEW' }),                   // A 前期沒買過的品項
  ]);
  const b = marginBridge(c, r);
  assert.equal(b.ok, true);
  assert.equal(b.comparable, 1);
  assert.ok(close6(b.RO, 100 - 45 + 100 + 600));  // 其他部分照實際
  assert.ok(close6(b.CO, 60 - 35 + 50 + 200));
  assert.ok(Math.abs(b.mix + b.price + b.cost - b.total) < 1e-6);
  assert.ok(close6(b.total, buildCompare(r).margin.value));
  // m1：本月組合、前期價格與成本
  const Rp = 100 * 10 + b.RO;
  const Cp = 100 * 6 + b.CO;
  assert.ok(close6(b.m1, (Rp - Cp) / Rp));
  assert.ok(close6(b.m2, (b.RB - Cp) / b.RB));
  assert.ok(close6(b.priceDrivers[0].effect, 900 - 1000));
  assert.ok(close6(b.costDrivers[0].effect, 700 - 600));
  assert.ok(close6(b.comparableShare, 900 / b.RB));
});

test('1 號：沒有可比較的組合時，降價與進貨變貴都是 0，整段都在客戶組合', () => {
  const { c, r } = run([
    line('2026/04/10', 100, 10, 6),
    line('2026/06/10', 100, 10, 8, { itemNo: 'M9' }),
  ]);
  const b = marginBridge(c, r);
  assert.equal(b.comparable, 0);
  assert.ok(close6(b.price, 0));
  assert.ok(close6(b.cost, 0));
  assert.ok(close6(b.mix, b.total));
});

test('1 號算不出來：前期沒有交易、本月沒有交易、R′ ≤ 0（3-4）', () => {
  assert.equal(marginBridge(...Object.values(run([line('2026/06/10', 1, 10, 6)]))).reason, 'compNone');
  // 小修 #17：前期與本月都算不出來 → 只回一個原因
  assert.equal(marginBridge(...Object.values(run([line('2026/01/10', 1, 10, 6), line('2026/06/10', -1, 10, 6)]))).reason, 'bothNone');
  assert.equal(marginBridge(...Object.values(run([line('2026/04/10', 1, 10, 6), line('2026/06/10', -1, 10, 6)]))).reason, 'baseNone');
  const { c, r } = run([
    line('2026/04/10', 100, 10, 6),
    line('2026/06/10', 1, 1000, 6),            // 本月單價暴漲：q × p̄ 只有 10
    line('2026/06/11', -50, 10, 6, { itemNo: 'R1' }), // 退貨 −500
  ]);
  const b = marginBridge(c, r);
  assert.equal(b.ok, false);
  assert.equal(b.reason, 'mixNegative');
  assert.ok(Number.isFinite(b.total)); // 數字表格仍有兩端與總變化，沒有 NaN
});

test('2 號：依數量加權的平均實收單價；退貨不算、回推單價照算；單位不一致不比價；排序與標出', () => {
  const { c, r } = run([
    line('2026/04/10', 100, 10, 6, { itemNo: 'P1' }),                         // A：1000 / 100
    line('2026/05/10', 100, '', 6, { itemNo: 'P1', amount: 800 }),            // A：單價空白 → 回推 8；A 平均 1800/200＝9
    line('2026/06/10', 50, 12, 6, { itemNo: 'P1', taxId: TAX_B }),            // B：12
    line('2026/06/11', -10, 5, 6, { itemNo: 'P1', taxId: TAX_C }),            // C 退貨，不算
    line('2026/06/12', 10, 10, 6, { itemNo: 'P2' }),
    line('2026/06/13', 10, 11, 6, { itemNo: 'P2', taxId: TAX_B }),            // 差 10%
    line('2026/06/14', 10, 10, 6, { itemNo: 'P3' }),
    line('2026/06/15', 1, 100, 60, { itemNo: 'P3', taxId: TAX_B, unit: 'BOX' }), // 兩種單位
    line('2026/06/16', 10, 10, 6, { itemNo: 'P4' }),                          // 只有 1 家
    line('2026/03/16', 10, 1, 6, { itemNo: 'P2', taxId: TAX_C }),             // 3 月不在近 3 個月
  ]);
  const p = priceSpread(c, r);
  assert.deepEqual(p.compared.map((x) => x.itemNo), ['P1', 'P2']);
  const p1 = p.compared[0];
  assert.equal(p1.custs.length, 2);
  assert.ok(close6(p1.min.avg, 9));
  assert.ok(close6(p1.max.avg, 12));
  assert.ok(close6(p1.gap, 12 / 9 - 1));
  assert.equal(p1.flagged, true);
  assert.equal(p.compared[1].flagged, false);
  assert.deepEqual(p.mixedUnits.map((x) => x.itemNo), ['P3']);
  assert.equal(p.flagged, 1);
  const tight = priceSpread(c, r, { alert: 0.05, top: 1 });
  assert.equal(tight.shown.length, 1);
  assert.equal(tight.moreFlagged, 1);
});

test('2 號：同價差依近 3 個月該品號收入由大到小', () => {
  const { c, r } = run([
    line('2026/06/10', 10, 10, 6, { itemNo: 'S' }), line('2026/06/10', 10, 12, 6, { itemNo: 'S', taxId: TAX_B }),
    line('2026/06/11', 100, 10, 6, { itemNo: 'L' }), line('2026/06/11', 100, 12, 6, { itemNo: 'L', taxId: TAX_B }),
  ]);
  assert.deepEqual(priceSpread(c, r).compared.map((x) => x.itemNo), ['L', 'S']);
});

test('3a 沒再下單：前期有銷貨列、本月沒有銷貨列（只有退貨也算）；前期收入、訂單數、最後下單日、逾期', () => {
  const { c, r } = run([
    line('2026/04/10', 10, 10, 6, { orderNo: 'A1' }),
    line('2026/05/10', 10, 20, 6, { orderNo: 'A2', dueDate: '2026/05/31', paidDate: '' }), // 逾期 200
    line('2026/06/10', -1, 10, 6, { orderNo: 'A3' }),                                       // 本月只有退貨
    line('2026/05/10', 10, 10, 6, { taxId: TAX_B }), line('2026/06/10', 10, 10, 6, { taxId: TAX_B }), // B 有再下單
    line('2026/02/10', 10, 10, 6, { taxId: TAX_C }),                                        // C 前期沒買
  ], '2026-06-15');
  const x = churnAndLate(c, r);
  assert.deepEqual(x.churned.map((k) => k.key), ['01234567']);
  const a = x.churned[0];
  assert.equal(a.prevRevenue, 300);
  assert.equal(a.prevOrders, 2);
  assert.equal(a.lastOrderDate, '2026-05-10');
  assert.equal(a.overdue, 200);
  assert.equal(x.partialMonth, true);
});

test('3b 每一列的晚付天數：已收照收款日、未收算到基準日、還沒到期不算；只不納入逾期的列不算', () => {
  const cd = '2026-06-30';
  assert.deepEqual(lateDays({ amount: 10, dueDate: '2026-06-01', paidDate: '2026-06-05' }, cd), { days: 4, unpaid: false });
  assert.deepEqual(lateDays({ amount: 10, dueDate: '2026-06-10', paidDate: '2026-06-05' }, cd), { days: -5, unpaid: false });
  assert.deepEqual(lateDays({ amount: 10, dueDate: '2026-06-01', paidDate: '2026-07-05' }, cd), { days: 29, unpaid: true });
  assert.deepEqual(lateDays({ amount: 10, dueDate: '2026-06-01', paidDate: null }, cd), { days: 29, unpaid: true });
  assert.equal(lateDays({ amount: 10, dueDate: '2026-06-30', paidDate: null }, cd), null);
  assert.equal(lateDays({ amount: 10, dueDate: '2026-06-01', paidDate: null, overdueExcluded: true }, cd), null);
  assert.equal(lateDays({ amount: -10, dueDate: '2026-06-01', paidDate: null }, cd), null);
});

test('3b 依到期月、依金額加權；越付越晚＝最近 3 個有資料的到期月逐月增加且多 ≥ 10 天', () => {
  const { c, r } = run([
    // D：4 月晚 10、5 月晚 15、6 月未收 20 → 標出
    line('2026/03/01', 1, 100, 1, { taxId: TAX_D, dueDate: '2026/04/10', paidDate: '2026/04/20' }),
    line('2026/04/01', 1, 100, 1, { taxId: TAX_D, dueDate: '2026/05/10', paidDate: '2026/05/25' }),
    line('2026/05/01', 1, 100, 1, { taxId: TAX_D, dueDate: '2026/06/10', paidDate: '' }),
    // E：5 月兩筆，1000 元晚 10 天、3000 元晚 2 天 → 加權 4 天
    line('2026/04/01', 1, 1000, 1, { taxId: TAX_E, dueDate: '2026/05/01', paidDate: '2026/05/11' }),
    line('2026/04/02', 1, 3000, 1, { taxId: TAX_E, dueDate: '2026/05/15', paidDate: '2026/05/17' }),
    line('2026/06/02', 1, 3000, 1, { taxId: TAX_E, dueDate: '2026/07/15', paidDate: '' }), // 還沒到期，不算
  ]);
  const x = churnAndLate(c, r);
  const d = x.late.customers.find((k) => k.key === TAX_D);
  assert.deepEqual(d.series.map((p) => [p.month, p.avg, p.unpaid]), [['2026-04', 10, false], ['2026-05', 15, false], ['2026-06', 20, true]]);
  assert.equal(d.flagged, true);
  assert.equal(d.diff, 10);
  const e = x.late.customers.find((k) => k.key === TAX_E);
  assert.deepEqual(e.series.map((p) => [p.month, p.avg]), [['2026-05', 4]]);
  assert.equal(e.judged, false);
  assert.deepEqual(x.late.flagged.map((k) => k.key), [TAX_D]);
  assert.equal(x.late.others, 1);
  assert.deepEqual(x.late.chartMonths, ['2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06']);
  // 判斷規則本身：持平不算增加、差不到 10 天不標
  const s = (...v) => v.map((avg, i) => ({ month: `2026-0${i + 1}`, avg }));
  assert.equal(lateTrend(s(1, 5, 5, 20)).flagged, false);
  assert.equal(lateTrend(s(1, 5, 10)).flagged, false);
  assert.equal(lateTrend(s(0, 5, 10.5)).flagged, true);
  assert.equal(lateTrend(s(5, 30)).judged, false);
});

test('4 號：中位數、全公司近 3 個月毛利率當分界；落在線上算右邊／上面；收入 ≤ 0 不畫；少於 4 家不分象限', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  const { c, r } = run([
    line('2026/06/01', 1, 100, 95),                       // A：收入 100、5%
    line('2026/06/02', 1, 200, 100, { taxId: TAX_B }),    // B：200、50%
    line('2026/05/03', 1, 300, 290, { taxId: TAX_C }),    // C：300（＝中位數）、3.3%
    line('2026/04/04', 1, 400, 100, { taxId: TAX_D }),    // D：400、75%
    line('2026/06/05', 1, 500, 450, { taxId: TAX_E, dueDate: '2026/06/10', paidDate: '' }), // E：500、10%、逾期 500
    line('2026/06/06', -1, 50, 30, { taxId: '11111111' }), // 收入為負
    line('2026/03/01', 1, 9999, 1, { taxId: TAX_B }),     // 3 月不在近 3 個月
  ]);
  const q = customerQuadrants(c, r);
  assert.equal(q.ok, true);
  assert.equal(q.medianRevenue, 300);
  const R = 100 + 200 + 300 + 400 + 500 - 50;
  const C = 95 + 100 + 290 + 100 + 450 - 30;
  assert.ok(close6(q.companyMargin, (R - C) / R));
  const at = (k) => q.plotted.find((x) => x.key === k).quadrant;
  assert.equal(at('01234567'), 'BL');
  assert.equal(at(TAX_B), 'TL');
  assert.equal(at(TAX_C), 'BR');   // 剛好在中位數 → 右邊
  assert.equal(at(TAX_D), 'TR');
  assert.equal(at(TAX_E), 'BR');
  assert.deepEqual(q.counts, { TR: 1, BR: 2, TL: 1, BL: 1 });
  assert.deepEqual(q.bigLoss.map((x) => x.key), [TAX_E, TAX_C]);
  assert.equal(q.plotted.find((x) => x.key === TAX_E).overdue, 500);
  assert.deepEqual(q.excluded.map((x) => x.key), ['11111111']);

  const few = customerQuadrants(...Object.values(run([line('2026/06/01', 1, 100, 1), line('2026/06/01', 1, 100, 1, { taxId: TAX_B })])));
  assert.equal(few.ok, false);
  assert.equal(few.reason, 'tooFew');
});

test('5 號：依每一列的業務員加總；各業務員相加＝全公司本月收入、低於成本明細列數、逾期合計', () => {
  const { c, r } = run([
    line('2026/04/10', 10, 10, 6, { salesRep: '業務甲' }),
    line('2026/06/10', 10, 10, 6, { salesRep: '業務甲' }),
    line('2026/06/11', 10, 5, 6, { salesRep: ' 業務乙 ', taxId: TAX_B, dueDate: '2026/06/20', paidDate: '' }), // 低於成本＋逾期 50
    line('2026/06/12', 10, 10, 9.5, { salesRep: ' 業務乙 ' }),
    line('2026/06/13', 1, 90, 50, { salesRep: '', taxId: TAX_C }),
    line('2026/05/13', 1, 100, 200, { salesRep: '業務丙', dueDate: '2026/05/20', paidDate: '' }),           // 只有前期：低於成本＋逾期 100
  ]);
  const s = salesReps(c, r);
  assert.deepEqual(s.rows.map((x) => x.name), ['業務乙', '業務甲', NO_REP, '業務丙']);
  const yi = s.rows[0];
  assert.equal(yi.customers, 2);
  assert.equal(yi.revenue, 150);
  assert.ok(close6(yi.margin, (150 - 155) / 150));
  assert.equal(yi.prevMargin, null);
  assert.equal(yi.change, null);
  assert.equal(yi.below, 1);
  assert.equal(yi.overdue, 50);
  const jia = s.rows[1];
  assert.ok(close6(jia.change, 0));
  const bing = s.rows[3];
  assert.equal(bing.revenue, 0);
  assert.equal(bing.margin, null);
  assert.equal(bing.below, 1);
  assert.equal(bing.overdue, 100);
  assert.equal(s.check.revenue, s.check.companyRevenue);
  assert.equal(s.check.below, s.check.belowLines);
  assert.equal(s.check.overdue, s.check.overdueTotal);
  assert.equal(s.single, false);
  // 小修 #22：毛利率低於 10% 一律寫；低於成本最多只有 1 筆 → 不寫
  assert.deepEqual(s.attention, ['業務乙']);
  // 2 位以上業務員、最多那位 ≥ 2 筆 → 寫；並列全列；低毛利又最多的人只寫一次
  const two = salesReps(...Object.values(run([
    line('2026/06/10', 10, 10, 6, { salesRep: '業務甲' }),
    line('2026/06/11', 10, 10, 6, { salesRep: '業務乙' }),
    line('2026/06/12', 1, 5, 6, { salesRep: '業務乙', itemNo: 'L1' }),
    line('2026/06/13', 1, 5, 6, { salesRep: '業務乙', itemNo: 'L2' }),
    line('2026/06/14', 1, 5, 6, { salesRep: '業務丙', itemNo: 'L3' }),
    line('2026/06/15', 1, 5, 6, { salesRep: '業務丙', itemNo: 'L4' }),
    line('2026/06/16', 100, 10, 6, { salesRep: '業務丙' }),
  ])));
  assert.deepEqual(two.attention, ['業務丙', '業務乙']);
  // 只有 1 位業務員：就算有 2 筆低於成本也不寫「最多」那句
  const solo = salesReps(...Object.values(run([
    line('2026/06/10', 100, 10, 6, { salesRep: '業務甲' }),
    line('2026/06/12', 1, 5, 6, { salesRep: '業務甲', itemNo: 'L1' }),
    line('2026/06/13', 1, 5, 6, { salesRep: '業務甲', itemNo: 'L2' }),
  ])));
  assert.equal(solo.rows[0].below, 2);
  assert.deepEqual(solo.attention, []);
  const one = salesReps(...Object.values(run([line('2026/06/10', 10, 10, 6, { salesRep: '' })])));
  assert.equal(one.single, true);
  assert.deepEqual(one.rows.map((x) => x.name), [NO_REP]);
});

test('交接包程式不引用進階洞察的計算（第零節：只在本機畫面）', () => {
  const dir = new URL('../src/handoff/', import.meta.url);
  for (const f of readdirSync(dir)) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    assert.ok(!/insights/.test(src), `${f} 不可引用 insights`);
  }
});

test('4 號橫軸（小修 #23）：依實際收入範圍兩端各留 0.1；刻度 10 的次方 → 1-2-5 → 實際金額', () => {
  const wide = quadAxis(3000, 2_500_000);
  assert.ok(close6(wide.lo, Math.log10(3000) - 0.1));
  assert.ok(close6(wide.hi, Math.log10(2_500_000) + 0.1));
  assert.equal(wide.kind, 'decade');
  assert.deepEqual(wide.ticks, [10_000, 100_000, 1_000_000]);
  const mid = quadAxis(4600, 8850); // 範圍約 3,654～11,142：10 的次方只有 1 萬 → 1-2-5 有 5,000、1 萬
  assert.equal(mid.kind, 'step');
  assert.deepEqual(mid.ticks, [5000, 10_000]);
  const narrow = quadAxis(5200, 7400); // 範圍約 4,130～9,316：1-2-5 只有 5,000 → 標實際金額
  assert.equal(narrow.kind, 'actual');
  assert.deepEqual(narrow.ticks, [5200, 7400]);
  const step = quadAxis(8000, 60_000); // 只有 1 萬一個 10 的次方 → 1 萬、2 萬、5 萬
  assert.equal(step.kind, 'step');
  assert.deepEqual(step.ticks, [10_000, 20_000, 50_000]);
});

test('2 號單位不一致的品號帶客戶數（表格照列用）', () => {
  const { c, r } = run([
    line('2026/06/10', 10, 10, 6, { itemNo: 'U1', unit: 'PCS' }),
    line('2026/06/11', 1, 100, 60, { itemNo: 'U1', unit: 'BOX', taxId: TAX_B }),
  ]);
  const p = priceSpread(c, r);
  assert.equal(p.compared.length, 0);
  assert.deepEqual(p.mixedUnits.map((x) => [x.itemNo, x.customers, x.units.length]), [['U1', 2, 2]]);
});
