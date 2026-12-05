// v3.0 兩張圖改版規格 第六節要求的單元測試：
// 1-6 結論標題 T1～T18、2-4 四象限標題 Q1～Q8、比上月 0.0／−0.04／−4.95／−5.0、低於期間平均剛好相等、毛利標籤四種擺法，
// 另含毛利少賺排行（排序、同額、前 5 名、逾期）。客戶名稱一律是自己虛構的代號，不用任何驗收資料。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthlyHeadline, monthOverMonth, momText, belowAverage, wanText } from '../src/calc/charts.js';
import { riskOverdue, riskRanking, riskHeadline } from '../src/calc/risk.js';
import { profitLabelSpot, SEG_LABEL_GAP } from '../src/ui/labelPlace.js';

/** 一個月的彙總列（形狀同 companyMonthly）：有交易 */
const mo = (month, revenue, cost) => ({
  month, rows: 3, revenue, cost, profit: revenue - cost,
  margin: revenue === 0 ? null : (revenue - cost) / revenue, negative: revenue < 0,
});
/** 無交易的月 */
const none = (month) => ({ month, rows: 0, revenue: 0, cost: 0, profit: 0, margin: null, negative: false });

const BASE = '2026-11';
/** 圖上三個月：S＝9 月、中間 10 月（不影響標題）、B＝11 月 */
const head = (S, B, mid = mo('2026-10', 1, 1)) => {
  const rows = [S, mid, B];
  return monthlyHeadline(rows, rows, BASE);
};
const S0 = mo('2026-09', 100000, 60000); // S：收入 10.0 萬、毛利 4.0 萬

test('1-6 T1：期間只有 1 個月（或圖上只有基準月有交易）', () => {
  const b = mo('2026-11', 100000, 80000);
  const h = monthlyHeadline([b], [b], BASE);
  assert.equal(h.id, 'T1');
  assert.equal(h.text, '只有 11 月 1 個月的資料：收入 10.0 萬、毛利 2.0 萬（毛利率 20.0%）');
  // 圖上前面的月份都沒有交易 → S＝B，也是 T1
  const rows = [none('2026-09'), none('2026-10'), b];
  assert.equal(monthlyHeadline(rows, rows, BASE).id, 'T1');
  // 收入 = 0：毛利率寫「不適用」；收入為負：寫「僅供參考」
  const z = mo('2026-11', 0, 500);
  assert.equal(monthlyHeadline([z], [z], BASE).text, '只有 11 月 1 個月的資料：收入 0.0 萬、毛利 −0.1 萬（毛利率 不適用）');
  const n = mo('2026-11', -10000, -6000);
  assert.match(monthlyHeadline([n], [n], BASE).text, /（毛利率 40\.0%，僅供參考）$/);
});

test('1-6 T2～T5：基準月無交易、S 收入 0／負、B 收入 0／負', () => {
  assert.deepEqual(
    [head(S0, none('2026-11')).id, head(S0, none('2026-11')).text],
    ['T2', '11 月沒有交易，沒辦法和 9 月比較'],
  );
  const b = mo('2026-11', 100000, 80000);
  assert.equal(head(mo('2026-09', 0, 500), b).text, '9 月收入是 0，沒辦法算變化百分比；11 月收入 10.0 萬、毛利 2.0 萬');
  assert.equal(head(mo('2026-09', -10000, -8000), b).text, '9 月收入是負的，沒辦法算變化百分比；11 月收入 10.0 萬、毛利 2.0 萬');
  const t5a = head(S0, mo('2026-11', 0, 1000));
  assert.equal(t5a.id, 'T5');
  assert.equal(t5a.text, '11 月收入是 0，毛利 −0.1 萬，沒辦法和 9 月比百分比');
  assert.equal(head(S0, mo('2026-11', -20000, -15000)).text, '11 月收入是負的，毛利 −0.5 萬，沒辦法和 9 月比百分比');
});

test('1-6 T6：S 毛利 ≤ 0；B 毛利 < 0 時句尾加「已經是負的」', () => {
  const a = head(mo('2026-09', 100000, 100000), mo('2026-11', 110000, 90000));
  assert.equal(a.id, 'T6');
  assert.equal(a.text, '毛利從 9 月的 0.0 萬變成 11 月的 2.0 萬；收入比 9 月多 10%');
  const b = head(mo('2026-09', 100000, 120000), mo('2026-11', 100000, 110000));
  assert.equal(b.text, '毛利從 9 月的 −2.0 萬變成 11 月的 −1.0 萬；收入和 9 月差不多，11 月毛利已經是負的（−1.0 萬）');
  const c = head(mo('2026-09', 100000, 120000), mo('2026-11', 80000, 70000));
  assert.equal(c.text, '毛利從 9 月的 −2.0 萬變成 11 月的 1.0 萬；收入比 9 月少 20%');
});

test('1-6 T7～T18：依四捨五入後的 rr、gr 選句型，數字和句子對得起來', () => {
  const cases = [
    // [B 收入, B 成本, 句型, 標題]（S＝收入 10 萬、成本 6 萬、毛利 4 萬）
    [65000, 43000, 'T7', '毛利比 9 月少 45%，掉得比收入（−35%）還快'],
    [50000, 20000, 'T8', '毛利比 9 月少 25%，掉得比收入（−50%）慢'],
    [50000, 30000, 'T9', '毛利和收入都比 9 月少 50%'],
    [100000, 70000, 'T10', '收入和 9 月差不多，毛利卻少 25%'],
    [120000, 90000, 'T11', '收入比 9 月多 20%，毛利卻少 25%'],
    [100000, 60000, 'T12', '毛利和收入都和 9 月差不多'],
    [120000, 80000, 'T13', '毛利和 9 月差不多，收入（+20%）'],
    [80000, 30000, 'T14', '收入比 9 月少 20%，毛利卻多 25%'],
    [100000, 50000, 'T15', '收入和 9 月差不多，毛利多 25%'],
    [110000, 50000, 'T16', '毛利比 9 月多 50%，成長得比收入（+10%）還快'],
    [150000, 100000, 'T17', '毛利比 9 月多 25%，但成長得比收入（+50%）慢'],
    [120000, 72000, 'T18', '毛利和收入都比 9 月多 20%'],
  ];
  for (const [r, c, id, text] of cases) {
    const h = head(S0, mo('2026-11', r, c));
    assert.equal(h.id, id, `${id} ${text}`);
    assert.equal(h.text, text);
  }
  // T7～T18 也會接「毛利已經是負的」：S 毛利 > 0、B 毛利 < 0 → gr < 0、rr＝0 → T10 加句尾
  const neg = head(S0, mo('2026-11', 100000, 112000));
  assert.equal(neg.id, 'T10');
  assert.equal(neg.text, '收入和 9 月差不多，毛利卻少 130%，11 月毛利已經是負的（−1.2 萬）');
});

test('1-6 比較用四捨五入後的整數：rr −0.4% 算差不多；gr、rr 都進位成 −35 算相等', () => {
  const a = head(S0, mo('2026-11', 99600, 69600)); // rr −0.4 → 0；gr −25
  assert.deepEqual([a.id, a.rr, a.gr], ['T10', 0, -25]);
  const b = head(S0, mo('2026-11', 64800, 38960)); // rr −35.2、gr −35.4 → 都是 −35
  assert.deepEqual([b.id, b.rr, b.gr], ['T9', -35, -35]);
  assert.equal(b.text, '毛利和收入都比 9 月少 35%');
  const c = head(S0, mo('2026-11', 100500, 60000)); // rr 0.5 往遠離 0 進位成 1
  assert.equal(c.rr, 1);
});

test('1-6 S＝圖上第一個有交易的月份；跨年寫「2025 年 12 月」', () => {
  const rows = [none('2026-08'), S0, mo('2026-10', 1, 1), mo('2026-11', 100000, 70000)];
  assert.equal(monthlyHeadline(rows, rows, BASE).S, '2026-09');
  const y = [mo('2025-12', 100000, 60000), mo('2026-11', 100000, 70000)];
  assert.equal(monthlyHeadline(y, y, BASE).text, '收入和 2025 年 12 月差不多，毛利卻少 25%');
});

test('1-4 比上月：0.0／−0.04（顯示 0.0、不加箭頭、灰字）／−4.95（顯示 −5.0 紅）／−5.0 紅／−4.94 橘', () => {
  const p = 0.3;
  const rows = [
    mo('2026-05', 100, 100 * (1 - p)),
    mo('2026-06', 100, 100 * (1 - p)),                 // 0.0
    mo('2026-07', 100, 100 * (1 - (p - 0.0004))),      // −0.04
    mo('2026-08', 100, 100 * (1 - p)),
    mo('2026-09', 100, 100 * (1 - (p - 0.0495))),      // −4.95
    mo('2026-10', 100, 100 * (1 - p)),
    mo('2026-11', 100, 100 * (1 - (p - 0.05))),        // −5.0
  ];
  const mm = monthOverMonth(rows);
  assert.equal(mm[0].kind, 'first');
  assert.equal(momText(mm[0]), null);
  assert.deepEqual([mm[1].shown, mm[1].tone, momText(mm[1])], [0, null, '比上月 0.0 點']);
  assert.deepEqual([mm[2].shown, mm[2].tone, momText(mm[2]), momText(mm[2], true)], [0, null, '比上月 0.0 點', '0.0']);
  assert.deepEqual([mm[4].shown, mm[4].tone, momText(mm[4]), momText(mm[4], true)], [-5, 'bad', '比上月 ▼ 5.0 點', '▼5.0']);
  assert.deepEqual([mm[6].shown, mm[6].tone, momText(mm[6])], [-5, 'bad', '比上月 ▼ 5.0 點']);
  const warn = monthOverMonth([mo('2026-10', 100, 70), mo('2026-11', 100, 100 * (1 - 0.2506))]);
  assert.deepEqual([warn[1].shown, warn[1].tone, momText(warn[1])], [-4.9, 'warn', '比上月 ▼ 4.9 點']);
  const up = monthOverMonth([mo('2026-10', 100, 70), mo('2026-11', 100, 62)]);
  assert.deepEqual([up[1].tone, momText(up[1]), momText(up[1], true)], [null, '比上月 ▲ 8.0 點', '▲8.0']);
});

test('1-4 比上月的不能比較：上月無交易／收入 0 → 上月不能比較；本月收入為負不寫；上月收入為負加（僅供參考）', () => {
  const mm = monthOverMonth([
    mo('2026-06', 100, 70), none('2026-07'), mo('2026-08', 100, 70), mo('2026-09', 0, 10),
    mo('2026-10', 100, 70), mo('2026-11', -100, -60), mo('2026-12', 100, 70),
  ]);
  assert.deepEqual(mm.map((m) => m.kind), ['first', 'none', 'prevNone', 'na', 'prevNone', 'negSelf', 'ok']);
  assert.equal(momText(mm[2]), '上月不能比較');
  assert.equal(momText(mm[5]), null);
  assert.equal(mm[6].ref, true);
  assert.equal(momText(mm[6]), '比上月 ▼ 10.0 點（僅供參考）');
});

test('1-4 低於期間平均：用小數 1 位的顯示值比，剛好相等不算低於', () => {
  assert.equal(belowAverage(0.193, 0.193), false);
  assert.equal(belowAverage(0.19296, 0.19304), false); // 實際較低，但顯示都是 19.3%
  assert.equal(belowAverage(0.1924, 0.1926), true);    // 19.2% < 19.3%
  assert.equal(belowAverage(0.2, 0.193), false);
  assert.equal(belowAverage(null, 0.2), false);
  assert.equal(belowAverage(0.1, null), false);
});

test('萬元文字：小數 1 位、四捨五入、負號用 −', () => {
  assert.equal(wanText(4299000), '429.9');
  assert.equal(wanText(830000), '83.0');
  assert.equal(wanText(500), '0.1');
  assert.equal(wanText(0), '0.0');
  assert.equal(wanText(-12345), '−1.2');
  assert.equal(wanText(12345678), '1,234.6');
});

test('1-4 毛利標籤四種擺法：段內 → 右邊 → 左邊 → 柱頂下一行', () => {
  const frame = { x0: -100, x1: 200, y0: -50, y1: 80 };
  const tall = { x0: 0, x1: 40, y0: 0, y1: 20 };
  // 1. 段高 ≥ 18、字寬 ≤ 長條寬 − 4 → 段內置中
  const a = profitLabelSpot(tall, 36, { frame });
  assert.equal(a.pos, 'in');
  assert.equal(a.box.x0, 2);
  // 字寬比長條寬 − 4 多 1px → 不放段內
  assert.equal(profitLabelSpot(tall, 37, { frame }).pos, 'right');
  // 2. 段太矮 → 長條右邊，左緣離長條 3px，和段的垂直中線對齊
  const low = { x0: 0, x1: 40, y0: 0, y1: 17 };
  const b = profitLabelSpot(low, 20, { frame, h: 14 });
  assert.equal(b.pos, 'right');
  assert.equal(b.box.x0, 40 + SEG_LABEL_GAP);
  assert.equal((b.box.y0 + b.box.y1) / 2, 8.5);
  // 3. 右邊碰到隔壁長條 → 左邊
  const nextBar = { x0: 50, x1: 90, y0: -40, y1: 60 };
  const c = profitLabelSpot(low, 20, { frame, obstacles: [nextBar] });
  assert.equal(c.pos, 'left');
  assert.equal(c.box.x1, -SEG_LABEL_GAP);
  // 4. 左右都放不下（左邊有長條、或超出圖框）→ 柱頂下一行
  const prevBar = { x0: -50, x1: -10, y0: -40, y1: 60 };
  assert.deepEqual(profitLabelSpot(low, 20, { frame, obstacles: [nextBar, prevBar] }), { pos: 'top', box: null });
  assert.equal(profitLabelSpot(low, 20, { frame: { x0: -10, x1: 55, y0: -50, y1: 80 } }).pos, 'top');
});

// ---------- 第二節：四象限 ----------

/** 手做 customerRisk 的結果（只放標題和排行用得到的欄位） */
const quad = (list, watch = 0) => ({
  baseEmpty: false, ok: true,
  plotted: list.map(([key, quadrant, impact = 0, revenue = 1000]) => ({ key, quadrant, impact, revenue })),
  counts: { priority: list.filter((p) => p[1] === 'priority').length, watch, maintain: 0, monitor: 0 },
});

test('2-4 結論標題 Q1～Q8', () => {
  const od = (...keys) => new Map(keys.map((k) => [k, 1000]));
  const P = (k) => [k, 'priority'];
  const cases = [
    [quad([P('k1'), P('k2'), P('k3')]), od('k2'), 'Q1', '優先處理 3 家，其中 1 家同時有逾期帳款'],
    [quad([P('k1'), P('k2')]), od('k1', 'k2'), 'Q2', '優先處理 2 家，全部同時有逾期帳款'],
    [quad([P('k1'), P('k2')]), od('k9'), 'Q3', '優先處理 2 家，都沒有逾期帳款'],
    [quad([P('k1'), ['k2', 'watch']], 1), od('k1'), 'Q4', '優先處理 1 家，而且同時有逾期帳款'],
    [quad([P('k1')]), od(), 'Q5', '優先處理 1 家，這家沒有逾期帳款'],
    [quad([['k1', 'watch'], ['k2', 'watch']], 2), od('k1'), 'Q6', '這個月沒有優先處理的客戶，觀察改善 2 家'],
    [quad([['k1', 'maintain']]), od('k1'), 'Q7', '這個月沒有客戶的毛利率比前期掉 5 點以上'],
  ];
  for (const [q, o, id, text] of cases) {
    const h = riskHeadline(q, o);
    assert.equal(h.id, id);
    assert.equal(h.text, text);
  }
  // Q8：不畫圖（可比較客戶少於 4 家、基準月無交易）→ 原名稱
  assert.deepEqual(riskHeadline({ ...quad([P('k1')]), ok: false }, od()), { id: 'Q8', text: '客戶獲利風險四象限', N: 0, M: 0, K: 0 });
  assert.equal(riskHeadline({ baseEmpty: true, plotted: [], ok: false }, od()).id, 'Q8');
  // 門檻取設定
  assert.equal(riskHeadline(quad([]), od(), 3).text, '這個月沒有客戶的毛利率比前期掉 3 點以上');
});

test('2-2 逾期：直接用逾期帳款區塊的客戶小計', () => {
  const m = riskOverdue({ overdue: [{ key: 'k1', amount: 2500 }, { key: 'k2', amount: 300 }] });
  assert.deepEqual([...m], [['k1', 2500], ['k2', 300]]);
});

test('2-3 毛利少賺排行：影響金額 > 0、由大到小、同額依收入再依代號、最多 5 名、帶逾期金額', () => {
  const q = quad([
    ['kA', 'priority', 1500, 9000],
    ['kB', 'watch', 900, 1000],
    ['kC', 'maintain', 900, 5000],   // 同額：收入大的先
    ['kD', 'monitor', 900, 5000],    // 同額同收入：代號小的先
    ['kE', 'priority', 2000, 100],
    ['kF', 'maintain', 0, 99999],    // 沒有少賺 → 不進排行
    ['kG', 'monitor', 10, 100],      // 第 6 名 → 不顯示
  ]);
  const codes = { kA: 'C-AAAA', kB: 'C-BBBB', kC: 'C-ZZZZ', kD: 'C-MMMM', kE: 'C-EEEE', kG: 'C-GGGG' };
  const r = riskRanking(q, new Map([['kC', 700]]), (k) => codes[k]);
  assert.deepEqual(r.map((x) => x.key), ['kE', 'kA', 'kD', 'kC', 'kB']);
  assert.deepEqual(r.find((x) => x.key === 'kC'), { key: 'kC', impact: 900, revenue: 5000, quadrant: 'maintain', overdue: 700, hasOverdue: true });
  assert.equal(r.find((x) => x.key === 'kE').hasOverdue, false);
  assert.deepEqual(riskRanking(quad([['kF', 'maintain', 0]]), new Map()), []);
});

// ---------- 12/5 總控驗收後修正 ----------
import { wanOrLess, lossText } from '../src/calc/charts.js';
import { placeLabels, attachLeader, gapToBubble, LEADER_MIN_PX } from '../src/ui/labelPlace.js';

test('12/5 修正 1：比上月的縮短版，上月收入為負時加「（參考）」；完整版照舊「（僅供參考）」', () => {
  const mm = monthOverMonth([mo('2026-10', -100, -70), mo('2026-11', 100, 63)]);
  assert.equal(mm[1].ref, true);
  assert.equal(momText(mm[1]), '比上月 ▲ 7.0 點（僅供參考）');
  assert.equal(momText(mm[1], true), '▲7.0（參考）');
  const plain = monthOverMonth([mo('2026-10', 100, 70), mo('2026-11', 100, 69.3)]);
  assert.equal(momText(plain[1], true), '▲0.7');
});

test('12/5 修正 2：金額先四捨五入到整數元，再判斷有沒有不到 1,000 元', () => {
  const almost = 0.1 * 3 * 10000 / 3 - 1e-10; // 999.99999… 這類浮點誤差
  assert.ok(almost < 1000);
  assert.equal(wanOrLess(almost), '0.1 萬');
  assert.equal(wanOrLess(1000), '0.1 萬');
  assert.equal(wanOrLess(999.5), '0.1 萬');   // 四捨五入是 1,000 元
  assert.equal(wanOrLess(999.4), '不到 0.1 萬');
  assert.equal(wanOrLess(0), '不到 0.1 萬');
  assert.equal(wanOrLess(15000), '1.5 萬');
  // 排行：影響金額 999.99… 和 1,000 寫法一樣；四捨五入到元是 0 的不算少賺
  const q = quad([['kA', 'priority', almost, 10], ['kB', 'priority', 1000, 10], ['kC', 'watch', 1e-9, 10]]);
  const r = riskRanking(q, new Map());
  assert.deepEqual(r.map((x) => x.key), ['kB', 'kA']);
  assert.deepEqual(r.map((x) => wanOrLess(x.impact)), ['0.1 萬', '0.1 萬']);
});

test('12/5 修正 6：虧損不到 1,000 元寫「虧不到 0.1 萬」，不寫「虧 0.0 萬」', () => {
  assert.equal(lossText(200), '虧不到 0.1 萬');
  assert.equal(lossText(999.99999999), '虧 0.1 萬');
  assert.equal(lossText(12345), '虧 1.2 萬');
  assert.equal(lossText(123456789, '-'), '虧 12,345.7 萬');
});

test('12/5 修正 4：擺放框的上下邊可以用實際量到的字框（asc／desc），引線判斷就照實際字框', () => {
  const it = { key: 'k1', text: '虛構甲', cx: 200, cy: 100, r: 6 };
  const frame = { x0: 0, x1: 400, y0: 0, y1: 300 };
  const width = () => 33;
  const est = placeLabels([it], { frame, width }).placed[0];
  const real = placeLabels([it], { frame, width, asc: 11.2, desc: 2.9 }).placed[0];
  assert.ok(Math.abs(est.box.y1 - est.box.y0 - (11.5 + 3.1)) < 1e-9); // 沒量到：估計值
  assert.ok(Math.abs(real.box.y0 - (real.y - 11.2)) < 1e-9);  // 量到：實際字框
  assert.ok(Math.abs(real.box.y1 - (real.y + 2.9)) < 1e-9);
  // 隨機：用實際字框擺好的每個名稱，「離泡泡 ≥ 6 ⇔ 有引線」都是照實際字框算的
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let n = 0; n < 60; n += 1) {
    const items = Array.from({ length: 6 }, (_, i) => ({ key: `k${i}`, text: `虛構${'乙丙丁戊己庚'[i]}`, cx: 40 + rnd() * 320, cy: 30 + rnd() * 240, r: 6 }));
    const res = placeLabels(items, { frame, width, asc: 11.2, desc: 2.9, soft: items.map((x) => ({ cx: x.cx, cy: x.cy, r: x.r })) });
    for (const lb of res.placed) {
      const x = items.find((y) => y.key === lb.key);
      assert.ok(Math.abs(lb.box.y1 - lb.box.y0 - (11.2 + 2.9)) < 1e-9);
      const fit = attachLeader(lb, x, 33);
      assert.equal(!!fit.leader, gapToBubble({ x0: fit.x - (fit.anchor === 'end' ? 33 : fit.anchor === 'middle' ? 16.5 : 0), x1: fit.x + (fit.anchor === 'start' ? 33 : fit.anchor === 'middle' ? 16.5 : 0), y0: lb.box.y0, y1: lb.box.y1 }, x) >= LEADER_MIN_PX - 1e-9);
    }
  }
});

// ---------- 第十八輪補測：圖 1 毛利標籤放長條右邊時，碰到下一個月份改放柱頂下一行的那行字 ----------
import { placeProfitLabels, overlaps } from '../src/ui/labelPlace.js';

test('第十八輪：改放柱頂下一行的小字也算障礙，前一個月的右邊標籤會讓開（虛構 1024 寬重現）', () => {
  // 1024 寬、12 個月：柱寬 32、間隔約 25。A 月毛利段矮（放不進段內）；B 月收入很小、毛利段更矮，
  // B 的右邊被 C 月的長條和數字擋住、左邊被 A 的標籤擋住 → B 改放柱頂下一行「毛利 0.2」（比長條寬，伸進 A、B 之間的空隙）
  const frame = { x0: 0, x1: 728, y0: 0, y1: 230 };
  const bar = (x0, y0, y1) => ({ x0, x1: x0 + 32, y0, y1 });
  const A = { key: 'A', seg: bar(100, 190, 200), w: 17.5, sub: { x0: 100 + 16 - 20, x1: 100 + 16 + 20, y0: 70, y1: 83 } };
  const Bseg = bar(157, 196, 200);
  const B = { key: 'B', seg: Bseg, w: 17.5, sub: { x0: 157 + 16 - 22, x1: 157 + 16 + 22, y0: 181, y1: 194 } };
  const obstacles = [
    bar(100, 80, 190), A.seg,            // A 的成本段、毛利段
    bar(157, 183, 196), Bseg,            // B 的成本段、毛利段（矮）
    bar(214, 60, 200),                   // C 整根長條
    { x0: 192, x1: 214, y0: 186, y1: 200 }, // C 左邊的東西（擋住 B 的右邊）
    { x0: 108, x1: 124, y0: 63, y1: 77 },   // A 柱頂數字
    { x0: 165, x1: 181, y0: 166, y1: 180 }, // B 柱頂數字
  ];
  // 只擺一次（舊做法）：A 先放右邊，B 才改放柱頂下一行，兩個字框疊在一起
  const once = new Map();
  const placed = [];
  for (const it of [A, B]) {
    const s = profitLabelSpot(it.seg, it.w, { h: 14, frame, obstacles: [...obstacles, ...placed] });
    once.set(it.key, s); if (s.box) placed.push(s.box);
  }
  assert.equal(once.get('A').pos, 'right');
  assert.equal(once.get('B').pos, 'top');
  assert.ok(overlaps(once.get('A').box, B.sub), '舊做法會疊字（重現）');
  // 新做法：B 改放柱頂後重擺，A 讓開（改放左邊），所有字框都不重疊
  const res = placeProfitLabels([A, B], { obstacles, frame, h: 14 });
  assert.equal(res.get('B').pos, 'top');
  assert.equal(res.get('A').pos, 'left');
  assert.ok(!overlaps(res.get('A').box, B.sub));
  // 段高 0（毛利＝0）的月份一開始就放柱頂
  const Z = { key: 'Z', seg: null, w: 10, sub: { x0: 0, x1: 10, y0: 0, y1: 10 } };
  assert.equal(placeProfitLabels([Z], { frame }).get('Z').pos, 'top');
});

test('第十八輪：隨機 300 組，擺好的標籤（含柱頂下一行的小字）兩兩不重疊、也不碰長條', () => {
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let n = 0; n < 300; n += 1) {
    const months = 4 + Math.floor(rnd() * 9); const slot = 700 / months; const bw = Math.max(8, Math.min(46, slot * 0.56));
    const frame = { x0: 0, x1: 720, y0: 0, y1: 230 };
    const obstacles = []; const items = [];
    for (let i = 0; i < months; i += 1) {
      const x = 20 + slot * (i + 0.5); const x0 = x - bw / 2;
      const total = 20 + rnd() * 170; const ph = rnd() < 0.15 ? 0 : rnd() * Math.min(total, 30);
      const seg = { x0, x1: x0 + bw, y0: 200 - ph, y1: 200 };
      const cost = { x0, x1: x0 + bw, y0: 200 - total, y1: 200 - ph };
      obstacles.push(seg, cost);
      const tw = 14 + rnd() * 10; const topY = 200 - total;
      obstacles.push({ x0: x - tw / 2, x1: x + tw / 2, y0: topY - 17, y1: topY - 3 });
      const sw = 30 + rnd() * 40;
      items.push({ key: String(i), seg: ph > 0 ? seg : null, w: 14 + rnd() * 12, sub: { x0: x - sw / 2, x1: x + sw / 2, y0: topY - 16, y1: topY - 3 } });
    }
    const res = placeProfitLabels(items, { obstacles, frame, h: 14 });
    const boxes = [...res.values()].filter((r) => r.pos !== 'in' && r.pos !== 'top').map((r) => r.box);
    const subs = [...res.values()].filter((r) => r.pos === 'top').map((r) => r.box);
    for (let a = 0; a < boxes.length; a += 1) {
      for (let b = a + 1; b < boxes.length; b += 1) assert.ok(!overlaps(boxes[a], boxes[b]));
      for (const s of subs) assert.ok(!overlaps(boxes[a], s), `第 ${n} 組：右／左標籤碰到柱頂下一行的小字`);
      for (const o of obstacles) assert.ok(!overlaps(boxes[a], o));
    }
  }
});
