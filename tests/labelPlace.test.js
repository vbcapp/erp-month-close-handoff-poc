// 客戶獲利風險四象限的名稱標籤（規格 1-3、P7；第十七輪驗收與補測後的總控裁定）：
// 名稱之間不互疊、留在泡泡所在的同一區、錯開超過 3 行一定有引線、引線不穿過其他名稱、放不下就不標。名稱全部是自製的虛構名稱。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeLabels, attachLeader, overlaps, segmentHitsBox, leaderOf, gapToBubble, hitsSoft, NEAR_LINES, FAR_STEP, MIN_GAP, LABEL_H, LEADER_MIN_PX } from '../src/ui/labelPlace.js';

// 字靠泡泡那一邊時的字框（外框左右各往內 1）
const textBox = (b) => ({ x0: b.x0 + 1, x1: b.x1 - 1, y0: b.y0, y1: b.y1 });

const frame = { x0: 60, x1: 644, y0: 30, y1: 352 };
const width = (s) => Array.from(s).length * 11.5;
const bubble = (p) => ({ x0: p.cx - p.r, x1: p.cx + p.r, y0: p.cy - p.r, y1: p.cy + p.r });
// 四象限：中位數線 x＝350、5 點線 y＝150、0 線 y＝260
const MX = 350; const YD = 150; const Y0 = 260;
const regionOf = (cx, cy) => ({ x0: cx >= MX ? MX : frame.x0, x1: cx >= MX ? frame.x1 : MX, y0: cy <= YD ? frame.y0 : cy <= Y0 ? YD : Y0, y1: cy <= YD ? YD : cy <= Y0 ? Y0 : frame.y1 });
const within = (b, r) => b.x0 >= r.x0 && b.x1 <= r.x1 && b.y0 >= r.y0 && b.y1 <= r.y1;

/** 共用檢查：互不重疊、同一區、超過 3 行有引線、引線不穿過別的名稱 */
function check(items, res, unit = 1) {
  const ls = res.placed;
  for (let i = 0; i < ls.length; i += 1) for (let j = i + 1; j < ls.length; j += 1) assert.equal(overlaps(ls[i].box, ls[j].box), false, `${ls[i].key} × ${ls[j].key} 重疊`);
  for (const l of ls) {
    const it = items.find((x) => x.key === l.key);
    assert.ok(within(l.box, it.region ?? frame), `${l.key} 跑出自己那一區`);
    if (l.lines > NEAR_LINES) assert.ok(l.leader, `${l.key} 錯開 ${l.lines} 行卻沒有引線`);
    // 12/4 裁定：引線畫不畫只看距離（字框到泡泡邊緣 ≥ 6px 才畫）
    const g = gapToBubble(textBox(l.box), it) / unit;
    assert.equal(Boolean(l.leader), g >= LEADER_MIN_PX - 1e-9, `${l.key} 距離 ${g.toFixed(2)}px，引線${l.leader ? '有' : '沒有'}`);
    if (l.leader) assert.ok(Math.hypot(l.leader.x2 - l.leader.x1, l.leader.y2 - l.leader.y1) / unit >= LEADER_MIN_PX - 1e-9, `${l.key} 引線太短`);
    if (l.leader) for (const o of ls) if (o !== l) assert.equal(segmentHitsBox({ x: l.leader.x1, y: l.leader.y1 }, { x: l.leader.x2, y: l.leader.y2 }, o.box), false, `${l.key} 的引線穿過 ${o.key}`);
  }
  assert.equal(ls.length + res.skipped.length, items.length);
}

/**
 * 「同一區有空位時一定要標」：沒標的那一家，逐格（左右每隔 2×FAR_STEP、上下每隔 2）找它那一區裡還有沒有合格的空位——
 * 不出框、不跨線、不壓任何名稱／一定要避開的字／泡泡、不蓋在引線上、離自己的泡泡至少 MIN_GAP、引線不穿過名稱和一定要避開的字。
 * 找到就是漏標。（逐格的點都在擺放時會試的格子上，所以不會誤判。）
 */
function assertNoMissedSpot(items, res, { hard = [], soft = [], frame: fr = frame, unit = 1 }) {
  const leaders = res.placed.filter((l) => l.leader).map((l) => [{ x: l.leader.x1, y: l.leader.y1 }, { x: l.leader.x2, y: l.leader.y2 }]);
  for (const key of res.skipped) {
    const it = items.find((x) => x.key === key);
    const g = it.region ?? fr;
    const reg = { x0: Math.max(fr.x0, g.x0 + 2), x1: Math.min(fr.x1, g.x1 - 2), y0: Math.max(fr.y0, g.y0 + 2), y1: Math.min(fr.y1, g.y1 - 2) };
    const w = width(it.text) + 2;
    for (let y0 = reg.y0; y0 + LABEL_H <= reg.y1; y0 += 2) {
      for (let x0 = reg.x0; x0 + w <= reg.x1; x0 += FAR_STEP * 2) {
        const b = { x0, x1: x0 + w, y0, y1: y0 + LABEL_H };
        const nx = Math.min(Math.max(it.cx, b.x0), b.x1); const ny = Math.min(Math.max(it.cy, b.y0), b.y1);
        if (Math.hypot(nx - it.cx, ny - it.cy) - it.r < MIN_GAP) continue;
        if (res.placed.some((l) => overlaps(b, l.box)) || hard.some((h) => overlaps(b, h)) || soft.some((s) => hitsSoft(b, s))) continue;
        if (leaders.some(([p, q]) => segmentHitsBox(p, q, b))) continue;
        if (gapToBubble(textBox(b), it) >= LEADER_MIN_PX * unit) { // 要畫引線的位置，引線不能穿過名稱和一定要避開的字
          const l = leaderOf(textBox(b), it); const p = { x: l.x1, y: l.y1 }; const q = { x: l.x2, y: l.y2 };
          if (res.placed.some((o) => segmentHitsBox(p, q, o.box)) || hard.some((h) => segmentHitsBox(p, q, h))) continue;
        }
        assert.fail(`${key} 沒標，但同一區 (${x0}, ${y0}) 有空位`);
      }
    }
  }
}

test('兩個泡泡上下只差 3px（第十七輪的狀況）：照規格放在近處、不互疊、不畫引線', () => {
  const items = [
    { key: 'a', text: '測試甲五金有限… C-AAAA', cx: 400, cy: 80, r: 18 },
    { key: 'b', text: '測試乙機械股份… C-BBBB', cx: 410, cy: 83, r: 12 },
  ].map((p) => ({ ...p, region: regionOf(p.cx, p.cy) }));
  const res = placeLabels(items, { frame, width, soft: items.map(bubble) });
  check(items, res);
  assert.equal(res.placed.length, 2);
  assert.ok(res.placed.every((l) => l.lines <= NEAR_LINES));
  assert.ok(res.placed[0].box.x0 > 400); // 第一個照規格放右邊
});

test('同一區擠了 14 個泡泡：名稱都留在同一區、互不重疊；同一區放不下的不標', () => {
  // 0 線以下、中位數線右邊那一區（x 350～644、y 260～352）
  const items = Array.from({ length: 14 }, (_, i) => ({ key: `k${i}`, text: `測試丙${i} C-00${i}`, cx: 420 + i, cy: 300 + (i % 3), r: 5 + (i % 5) }))
    .map((p) => ({ ...p, region: regionOf(p.cx, p.cy) }));
  const hard = [{ x0: 500, x1: 644, y0: 334, y1: 352 }];
  const res = placeLabels(items, { frame, width, hard, soft: items.map(bubble) });
  check(items, res);
  res.placed.forEach((l) => hard.forEach((h) => assert.equal(overlaps(l.box, h), false)));
  assert.ok(res.skipped.length > 0, '這一區只有 92 高，14 個名稱放不下');
  assertNoMissedSpot(items, res, { hard, soft: items.map(bubble) });
});

test('近處 1～3 行都被擋住：放到同一區的遠處、錯開超過 3 行、畫引線，引線不穿過象限名稱', () => {
  // 泡泡貼著中位數線（左邊放不下），右邊近處被一塊象限名稱擋住，只剩上面第 4 行有空位
  const items = [{ key: 'a', text: '測試丁貿易行', cx: 365, cy: 110, r: 5 }].map((p) => ({ ...p, region: regionOf(p.cx, p.cy) }));
  const hard = [{ x0: 380, x1: 470, y0: 62, y1: 145 }];
  const res = placeLabels(items, { frame, width, hard, soft: items.map(bubble) });
  check(items, res);
  assert.equal(res.placed.length, 1);
  const [l] = res.placed;
  assert.ok(l.lines > NEAR_LINES, `錯開 ${l.lines} 行`);
  assert.ok(l.leader, '放到遠處要有引線');
  assert.equal(segmentHitsBox({ x: l.leader.x1, y: l.leader.y1 }, { x: l.leader.x2, y: l.leader.y2 }, hard[0]), false, '引線穿過象限名稱');
  assert.ok(Math.abs(Math.hypot(l.leader.x2 - 365, l.leader.y2 - 110) - 5) < 1e-6, '引線要接到泡泡邊緣');
  assert.ok(l.box.y1 <= YD, '留在 5 點線上面那一區');
});

test('泡泡在「重點維護」：名稱不會跨過 5 點線跑進「優先處理」', () => {
  const items = Array.from({ length: 6 }, (_, i) => ({ key: `m${i}`, text: `測試丁貿易行${i}… C-10${i}`, cx: 600, cy: 160 + i * 2, r: 8 }))
    .map((p) => ({ ...p, region: regionOf(p.cx, p.cy) }));
  const res = placeLabels(items, { frame, width, soft: items.map(bubble) });
  check(items, res);
  res.placed.forEach((l) => assert.ok(l.box.y0 >= YD, `${l.key} 跑到 5 點線上面`));
});

test('真的放不下時不標名稱，也不疊上去', () => {
  const tiny = { x0: 0, x1: 200, y0: 0, y1: 20 };
  const items = [{ key: 'a', text: '一二三四五', cx: 20, cy: 6, r: 4 }, { key: 'b', text: '六七八九十', cx: 22, cy: 7, r: 4 }, { key: 'c', text: '甲乙丙丁戊', cx: 24, cy: 8, r: 4 }]
    .map((p) => ({ ...p, region: tiny }));
  const res = placeLabels(items, { frame: tiny, width });
  assert.ok(res.placed.length < 3);
  check(items, res);
});

test('隨機 200 組：名稱不互疊、留在同一區、超過 3 行有引線、引線不穿過別的名稱', () => {
  let seed = 17; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let t = 0; t < 200; t += 1) {
    const n = 2 + Math.floor(rnd() * 12);
    const items = Array.from({ length: n }, (_, i) => {
      const cx = 70 + rnd() * 560; const cy = 40 + rnd() * 300 * (t % 2 ? 0.3 : 1);
      return { key: `p${i}`, text: `${'測試戊虛構公司'.slice(0, 2 + Math.floor(rnd() * 5))}… C-${i}`, cx, cy, r: 4 + rnd() * 14, region: regionOf(cx, cy) };
    });
    const soft = items.map(bubble);
    const res = placeLabels(items, { frame, width, soft });
    check(items, res);
    assertNoMissedSpot(items, res, { soft });
  }
});

test('同一區只有一顆泡泡、緊貼 5 點線（上方），左右近處都跨線或出框：要標出來（放在正上方之類的空位）', () => {
  // 一區只有 140 寬（中位數線在 x＝200），泡泡在正中間、緊貼 5 點線上方；名稱約 128 寬，左右兩邊都放不下，往下會跨 5 點線
  const reg = { x0: 60, x1: 200, y0: 30, y1: 150 };
  const items = [{ key: 'a', text: '測試己五金… C-AB', cx: 130, cy: 146, r: 8, region: reg }];
  const soft = items.map(bubble);
  const res = placeLabels(items, { frame, width, soft });
  check(items, res);
  assert.equal(res.placed.length, 1, '同一區有空位，一定要標');
  const [l] = res.placed;
  assert.ok(l.box.y1 <= 148 && l.box.x0 >= 62 && l.box.x1 <= 198, '名稱留在同一區');
  assert.ok(l.box.y1 <= 146 - 8, '放在泡泡上面（下面是 5 點線）');
});

test('同一區只有一顆泡泡、緊貼 5 點線（下方）和中位數線：要標出來（放在正下方之類的空位）', () => {
  // 「重點維護」：中位數線 x＝470、5 點線 y＝150；泡泡貼著 5 點線下方、靠右邊框，右邊出框、左邊跨中位數線、往上跨 5 點線
  const reg = { x0: 470, x1: 644, y0: 150, y1: 260 };
  const items = [{ key: 'a', text: '測試庚機械股份… C-CD', cx: 600, cy: 154, r: 8, region: reg }];
  const soft = items.map(bubble);
  const res = placeLabels(items, { frame, width, soft });
  check(items, res);
  assert.equal(res.placed.length, 1, '同一區有空位，一定要標');
  const [l] = res.placed;
  assert.ok(l.box.y0 >= 154 + 8 + MIN_GAP - 1e-9, '放在泡泡正下方');
  assert.ok(l.box.y0 - (154 + 8) <= 3, '離泡泡很近（正下方 1～3）');
  assert.ok(l.box.x0 <= 600 && l.box.x1 >= 600, '和泡泡左右重疊（正下方，不是左右兩邊）');
  assertNoMissedSpot(items, res, { soft });
});

test('「優先處理」唯一一顆、貼著中位數線和 5 點線，上面還有象限名稱：泡泡正上方只差 1～2 的空位也要用上', () => {
  // 照 1024 寬實測的虛構檔重現：優先處理那一區 x 504.7～646、y 28～89.6；泡泡半徑約 13.9，往下跨 5 點線；
  // 左邊是中位數線、右邊放不下，上面右側是「優先處理 · 1 家」
  const reg = { x0: 504.7, x1: 646, y0: 28, y1: 89.63 };
  const items = [{ key: 'a', text: '測試甲… C-43WU', cx: 513, cy: 78, r: 13.9, region: reg }];
  const hard = [{ x0: 557, x1: 640, y0: 31, y1: 48 }];
  const soft = items.map(bubble);
  const res = placeLabels(items, { frame, width, hard, soft });
  check(items, res);
  assert.equal(res.placed.length, 1, '同一區有空位，一定要標');
  assert.ok(res.placed[0].box.y1 <= 78 - 13.9, '在泡泡上面');
  assertNoMissedSpot(items, res, { hard, soft });
});

test('先放的先搶位置：呼叫端把「優先處理」排在最前面，它就一定標得出來', () => {
  // 兩顆泡泡搶同一塊空位，排在前面的那顆拿到
  const reg = { x0: 60, x1: 200, y0: 30, y1: 150 };
  const a = { key: 'pri', text: '測試辛電機… C-EF', cx: 130, cy: 80, r: 6, region: reg };
  const b = { key: 'oth', text: '測試壬貿易… C-GH', cx: 131, cy: 82, r: 6, region: reg };
  const soft = [a, b].map(bubble);
  const res1 = placeLabels([a, b], { frame, width, soft });
  assert.ok(res1.placed.some((l) => l.key === 'pri'));
  check([a, b], res1);
  assertNoMissedSpot([a, b], res1, { soft });
});

// ── 第十七輪補測三：引線要接到「實際的字」，不是擺放用的外框 ──────────────────────────
// 擺放外框故意比實際字寬（這裡模擬實際字比外框窄 15）。畫的時候 attachLeader 讓字靠泡泡那一邊對齊，
// 引線起點和實際字框的距離 ≤ 2，終點在泡泡邊緣。
const distToBox = (x, y, b) => Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1));
function realTextBox(fit, w, box) {
  const t0 = fit.anchor === 'end' ? fit.x - w : fit.anchor === 'middle' ? fit.x - w / 2 : fit.x;
  return { x0: t0, x1: t0 + w, y0: box.y0, y1: box.y1 };
}
function checkAttach(label, box, it) {
  const lb = { box, leader: leaderOf(box, it) };
  const w = box.x1 - box.x0 - 2 - 15; // 實際字寬比外框少 15（驗收官量到差 11～16）
  const fit = attachLeader(lb, it, w);
  const real = realTextBox(fit, w, box);
  assert.ok(real.x0 >= box.x0 - 1e-9 && real.x1 <= box.x1 + 1e-9, `${label}：實際的字要在擺放外框裡`);
  assert.ok(distToBox(fit.leader.x1, fit.leader.y1, real) <= 0.5, `${label}：引線起點離實際的字 ${distToBox(fit.leader.x1, fit.leader.y1, real).toFixed(1)}`);
  assert.ok(Math.abs(Math.hypot(fit.leader.x2 - it.cx, fit.leader.y2 - it.cy) - it.r) < 1e-6, `${label}：引線終點要在泡泡邊緣`);
  return fit;
}
const boxAt = (x0, baseline, w = 130) => ({ x0, x1: x0 + w, y0: baseline - 11.5, y1: baseline + 3.1 });

test('名稱在泡泡左邊、隔 70～90、上下錯開 0～2 行：引線接到名稱（字靠右對齊）', () => {
  const it = { cx: 500, cy: 200, r: 10 };
  for (const gap of [70, 75, 80, 87, 90]) {
    for (const lines of [0, 0.4, 1, 1.9, 2, -1, -2]) {
      const box = boxAt(it.cx - it.r - gap - 130, it.cy + 4 + lines * 14);
      const fit = checkAttach(`左 ${gap}、${lines} 行`, box, it);
      assert.equal(fit.anchor, 'end');
    }
  }
});

test('名稱在泡泡右邊、正上方、正下方、四個斜角：引線都接到名稱', () => {
  const it = { cx: 300, cy: 200, r: 12 };
  checkAttach('右', boxAt(it.cx + it.r + 80, it.cy + 4 + 14), it);
  checkAttach('正上方', boxAt(it.cx - 65, it.cy - it.r - 30), it);
  checkAttach('正下方', boxAt(it.cx - 65, it.cy + it.r + 40), it);
  checkAttach('正上方、泡泡靠外框右端', boxAt(it.cx - 125, it.cy - it.r - 30), it);
  checkAttach('左上', boxAt(it.cx - it.r - 60 - 130, it.cy - 50), it);
  checkAttach('左下', boxAt(it.cx - it.r - 60 - 130, it.cy + 70), it);
  checkAttach('右上', boxAt(it.cx + it.r + 60, it.cy - 50), it);
  checkAttach('右下', boxAt(it.cx + it.r + 60, it.cy + 70), it);
});

test('放好之後接引線：placeLabels 放在泡泡左邊遠處的名稱，用實際字寬接上引線', () => {
  // 泡泡靠右邊框（右邊放不下），左邊整片是別的泡泡（名稱不能壓、引線可以穿過），只能往左邊更遠放
  const items = [{ key: 'a', text: '測試癸… C-XY', cx: 630, cy: 200, r: 6, region: { x0: 350, x1: 644, y0: 150, y1: 260 } }];
  const hard = [{ x0: 360, x1: 470, y0: 240, y1: 256 }]; // 一塊象限名稱
  const soft = [...items.map(bubble), { x0: 470, x1: 622, y0: 152, y1: 258 }];
  const res = placeLabels(items, { frame, width, hard, soft });
  check(items, res);
  assert.equal(res.placed.length, 1);
  const [lb] = res.placed;
  assert.ok(lb.leader && lb.box.x1 < 470, '放在左邊遠處、有引線');
  const w = lb.box.x1 - lb.box.x0 - 2 - 15;
  const fit = attachLeader(lb, items[0], w);
  assert.equal(fit.anchor, 'end');
  const real = realTextBox(fit, w, lb.box);
  assert.ok(distToBox(fit.leader.x1, fit.leader.y1, real) <= 2);
  assert.equal(segmentHitsBox({ x: fit.leader.x1, y: fit.leader.y1 }, { x: fit.leader.x2, y: fit.leader.y2 }, hard[0]), false);
});

// ── 12/4 規格官裁定：引線畫不畫只看距離（< 6px 不畫、≥ 6px 一定畫） ─────────────────────
test('字框到泡泡邊緣 5px：不畫引線（視同緊貼），字照舊從外框左緣寫起', () => {
  const box = boxAt(200, 100);
  const fit = attachLeader({ box }, { cx: 190, cy: 96, r: 6 }, 100); // 字從 201 開始，泡泡右緣 196 → 隔 5
  assert.deepEqual([fit.anchor, fit.x, fit.leader], ['start', 201, null]);
  assert.ok(Math.abs(fit.gap - 5) < 1e-9);
  // 泡泡在右邊、隔 5：字靠右對齊，也不畫
  const fit3 = attachLeader({ box: boxAt(100, 100) }, { cx: 240, cy: 96, r: 6 }, 90); // 字右緣 229，泡泡左緣 234 → 隔 5
  assert.equal(fit3.anchor, 'end');
  assert.equal(fit3.leader, null);
  assert.ok(Math.abs(fit3.gap - 5) < 1e-9);
});

test('字框到泡泡邊緣 6px 以上：一定畫引線，線長 ≥ 6px，兩端接在泡泡邊緣和字框', () => {
  for (const unit of [1, 720 / 1070, 720 / 918]) { // 圖寬 720、1070（1440 寬）、918（1280 寬）
    for (const gapPx of [6, 6.5, 10, 40]) {
      for (const where of ['左', '右', '上', '下', '左上', '右下']) {
        const it = { cx: 300, cy: 200, r: 12 * unit };
        const g = gapPx * unit; const W = 120;
        const baseline = where.includes('上') ? it.cy - it.r - g - 3.1 : where.includes('下') ? it.cy + it.r + g + 11.5 : it.cy + 4;
        let x0;
        if (where === '上' || where === '下') x0 = it.cx - W / 2 - 1;
        else if (where.includes('左')) x0 = it.cx - it.r - g - W - 1;
        else x0 = it.cx + it.r + g - 1;
        if (where === '左上' || where === '右下') { // 斜角：再往外錯開，距離一定大於 gapPx
          x0 += where === '左上' ? -g : g;
        }
        const box = boxAt(x0, baseline, W + 2);
        const fit = attachLeader({ box }, it, W, LEADER_MIN_PX * unit);
        const real = realTextBox(fit, W, box);
        const gap = gapToBubble(real, it) / unit;
        const tag = `${where}、隔 ${gapPx}px、unit ${unit.toFixed(3)}`;
        assert.ok(gap >= gapPx - 1e-6, `${tag}：距離 ${gap}`);
        assert.ok(fit.leader, `${tag}：要有引線`);
        const len = Math.hypot(fit.leader.x2 - fit.leader.x1, fit.leader.y2 - fit.leader.y1) / unit;
        assert.ok(len >= LEADER_MIN_PX - 1e-6, `${tag}：線長 ${len}`);
        assert.ok(Math.abs(len - gap) < 1e-6, `${tag}：線長要等於字框到泡泡邊緣的距離`);
        assert.ok(distToBox(fit.leader.x1, fit.leader.y1, real) < 1e-6, `${tag}：一端在字框上`);
        assert.ok(Math.abs(Math.hypot(fit.leader.x2 - it.cx, fit.leader.y2 - it.cy) - it.r) < 1e-6, `${tag}：一端在泡泡邊緣`);
      }
    }
  }
});

test('換算成螢幕 px：同樣隔 5 個圖座標單位，圖寬 720 時不畫、1440 寬（約 7.4px）時要畫', () => {
  const box = boxAt(200, 100);
  const it = { cx: 190, cy: 96, r: 6 };
  assert.equal(attachLeader({ box }, it, 100, LEADER_MIN_PX * 1).leader, null);
  assert.ok(attachLeader({ box }, it, 100, LEADER_MIN_PX * (720 / 1070)).leader);
});

test('placeLabels：近處第 0 行緊貼（約 3px）不畫引線；錯開幾行、距離 ≥ 6px 的有引線；1440 寬的換算也一樣', () => {
  for (const unit of [1, 720 / 1070, 720 / 730]) {
    const mk = (key, cx, cy) => ({ key, text: `測試子${key}… C-${key}`, cx, cy, r: 10 * unit, region: regionOf(cx, cy) });
    // 三顆泡泡上下很近：第一顆放右邊第 0 行，後兩顆的右邊第 0 行被佔，錯開 1～2 行
    const items = [mk('A', 400, 200), mk('B', 396, 203), mk('C', 392, 206)];
    const soft = items.map(bubble);
    const res = placeLabels(items, { frame, width, soft, unit });
    check(items, res, unit);
    const a = res.placed.find((l) => l.key === 'A');
    assert.equal(a.lines, 0); assert.equal(a.leader, null);
    assert.ok(Math.abs(gapToBubble(textBox(a.box), items[0]) / unit - 3) < 1e-6, '緊貼約 3px');
    assert.ok(res.placed.some((l) => l.leader), '錯開的有引線');
  }
});

test('隨機 200 組（1440 寬的換算）：引線只看距離、不互疊、留在同一區', () => {
  const unit = 720 / 1070;
  let seed = 42; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let t = 0; t < 200; t += 1) {
    const n = 2 + Math.floor(rnd() * 10);
    const items = Array.from({ length: n }, (_, i) => {
      const cx = 70 + rnd() * 560; const cy = 40 + rnd() * 300 * (t % 2 ? 0.3 : 1);
      return { key: `q${i}`, text: `${'測試丑虛構公司'.slice(0, 2 + Math.floor(rnd() * 5))}… C-${i}`, cx, cy, r: (4 + rnd() * 14) * unit, region: regionOf(cx, cy) };
    });
    const res = placeLabels(items, { frame, width, soft: items.map(bubble), unit });
    check(items, res, unit);
  }
});

// ── 補測四：泡泡壓在 5 點線上、正上方有空位、旁邊有別的名稱 ─────────────────────────────
test('「優先處理」泡泡剛好壓在 5 點線上，近處都不行：放到上面空位、畫引線，引線從旁邊名稱左邊經過不碰到', () => {
  const unit = 720 / 1070; // 1440 寬
  const reg = { x0: 350, x1: 644, y0: 30, y1: 150 }; // 優先處理：中位數線 x＝350、5 點線 y＝150
  const A = { key: 'A', text: '測試巳精密… C-AA', cx: 420, cy: 150, r: 10, region: reg }; // 剛好下降 5.0 點：壓在 5 點線上
  // 旁邊那家先放：泡泡在右邊、名稱放在它左邊（字靠右），字的左緣在 A 泡泡中心右邊 2.5
  const wB = width('測試午貿易… C-BB');
  const B = { key: 'B', text: '測試午貿易… C-BB', cx: 422.5 + wB + 1 + (3 * unit - 1) + 6, cy: 125, r: 6, region: reg };
  // A 左邊近處、B 名稱和 5 點線之間都被別的字擋住（只剩 B 名稱上面的空位，引線要從兩塊字中間垂直往上）
  const hard = [{ x0: 352, x1: 418, y0: 100, y1: 148 }, { x0: 424, x1: 644, y0: 132.5, y1: 148 }];
  const soft = [A, B].map((p) => ({ cx: p.cx, cy: p.cy, r: p.r })); // 泡泡照圓算
  const res = placeLabels([B, A], { frame, width, hard, soft, unit });
  check([B, A], res, unit);
  const lb = res.placed.find((l) => l.key === 'B');
  assert.ok(Math.abs(lb.box.x0 + 1 - 422.5) < 1e-6, 'B 的字左緣在 A 中心右邊 2.5');
  const la = res.placed.find((l) => l.key === 'A');
  assert.ok(la, 'A 同一區有空位，一定要標（不能多算進「放不下」）');
  assert.ok(la.leader, '離泡泡超過 6px，要有引線');
  assert.ok(la.box.y1 <= 148 && la.box.x0 >= 352, '留在優先處理那一區');
  const seg = [{ x: la.leader.x1, y: la.leader.y1 }, { x: la.leader.x2, y: la.leader.y2 }];
  assert.equal(segmentHitsBox(...seg, lb.box), false, '引線不穿過旁邊的名稱');
  hard.forEach((h) => assert.equal(segmentHitsBox(...seg, h), false));
  assert.ok(la.box.y1 <= lb.box.y0, '放在 B 名稱上面');
  // 畫的時候（實量字寬＝擺放字寬）接出來的引線，和擺放時檢查過的是同一條
  const fit = attachLeader(la, A, la.box.x1 - la.box.x0 - 2, LEADER_MIN_PX * unit);
  assert.deepEqual(fit.leader, la.leader);
  assertNoMissedSpot([B, A], res, { hard, soft, unit });
});

test('擺放時檢查的引線＝畫出來的引線（字寬照實量時，左、右、上、下都一樣）', () => {
  const unit = 720 / 918; // 1280 寬
  let seed = 7; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let n = 0;
  for (let t = 0; t < 120; t += 1) {
    const items = Array.from({ length: 2 + Math.floor(rnd() * 8) }, (_, i) => {
      const cx = 70 + rnd() * 560; const cy = 40 + rnd() * 300 * (t % 2 ? 0.3 : 1);
      return { key: `z${i}`, text: `${'測試未虛構公司'.slice(0, 2 + Math.floor(rnd() * 5))}… C-${i}`, cx, cy, r: (4 + rnd() * 14) * unit, region: regionOf(cx, cy) };
    });
    const soft = items.map((p) => ({ cx: p.cx, cy: p.cy, r: p.r }));
    const res = placeLabels(items, { frame, width, soft, unit });
    check(items, res, unit);
    for (const l of res.placed) {
      const it = items.find((x) => x.key === l.key);
      const fit = attachLeader(l, it, l.box.x1 - l.box.x0 - 2, LEADER_MIN_PX * unit);
      assert.deepEqual(fit.leader, l.leader, `${l.key} 畫出來的引線和擺放時不同`);
      if (l.leader) n += 1;
    }
  }
  assert.ok(n > 20, '有足夠多帶引線的名稱');
});

test('泡泡照真正的圓算：名稱框只碰到泡泡外接正方形的角、沒碰到圓，不算壓到', () => {
  const s = { cx: 100, cy: 100, r: 10 };
  const corner = { x0: 108, x1: 200, y0: 108, y1: 122 }; // 角落 (108,108) 離圓心約 11.3 > 10
  assert.equal(hitsSoft(corner, s), false);
  assert.equal(hitsSoft(corner, { x0: 90, x1: 110, y0: 90, y1: 110 }), true);
  assert.equal(hitsSoft({ x0: 105, x1: 200, y0: 95, y1: 110 }, s), true);
});

// ── 第十七輪補測五：同一區有名稱放不下時，回頭挪動一個已擺好的名稱（只挪一層）──────────────────────────
// 「優先處理」：中位數線 x＝350、5 點線 y＝150。兩家泡泡都壓在 5 點線上；上面一大塊、A 正上方、A 右邊都被別的字擋住。
const moveCase = (bText = '測試寅卯精密… C-BB') => {
  const unit = 720 / 1070; // 1440 寬
  const region = { x0: 350, x1: 644, y0: 30, y1: 150 };
  const A = { key: 'A', text: '測試子丑電機… C-AA', cx: 520, cy: 150, r: 8, region }; // 影響金額較大，先擺
  const B = { key: 'B', text: bText, cx: 372, cy: 150, r: 8, region }; // 左邊是中位數線、下面是別的象限，只能往上
  const hard = [{ x0: 352, x1: 642, y0: 32, y1: 100 }, { x0: 530, x1: 642, y0: 100, y1: 148 }, { x0: 510, x1: 530, y0: 100, y1: 138 }];
  const soft = [A, B].map((p) => ({ cx: p.cx, cy: p.cy, r: p.r }));
  return { unit, items: [A, B], hard, soft };
};

test('兩家都壓在 5 點線上：先擺的名稱蓋住後擺那家，回頭挪動先擺的，兩家都標得出來', () => {
  const { unit, items, hard, soft } = moveCase();
  // 不挪動（原本一路往下排）：A 放在自己泡泡左上方、帶約 8.7px 引線，名稱框剛好在 B 泡泡正上方；B 往上的引線一定穿過 A，所以不標
  const greedy = placeLabels(items, { frame, width, hard, soft, unit, move: false });
  assert.deepEqual(greedy.skipped, ['B']);
  const a0 = greedy.placed[0];
  assert.ok(a0.box.x0 <= 372 && a0.box.x1 >= 372 && a0.box.y1 <= 150 - 8, 'A 的名稱蓋在 B 泡泡正上方');
  assert.ok(a0.leader && Math.hypot(a0.leader.x2 - a0.leader.x1, a0.leader.y2 - a0.leader.y1) / unit < 10, 'A 帶一條短引線');
  // 挪動一層：A 換到自己的其他合格位置，B 也標得出來
  const res = placeLabels(items, { frame, width, hard, soft, unit });
  assert.deepEqual(res.skipped, []);
  assert.deepEqual(res.placed.map((l) => l.key), ['A', 'B'], '順序不變（A 先）');
  check(items, res, unit);
  const [la, lb] = res.placed;
  assert.ok(la.leader, 'A 挪遠了，要有引線');
  assert.ok(lb.box.x0 <= 372 && lb.box.x1 >= 372 && lb.box.y1 <= 150 - 8, 'B 放在自己泡泡正上方');
  assert.equal(segmentHitsBox({ x: la.leader.x1, y: la.leader.y1 }, { x: la.leader.x2, y: la.leader.y2 }, lb.box), false, 'A 的引線不穿過 B');
  res.placed.filter((l) => l.leader).forEach((l) => hard.forEach((h) => assert.equal(segmentHitsBox({ x: l.leader.x1, y: l.leader.y1 }, { x: l.leader.x2, y: l.leader.y2 }, h), false)));
  for (const l of res.placed) { // 畫出來的引線和擺放時檢查的同一條
    const it = items.find((x) => x.key === l.key);
    assert.deepEqual(attachLeader(l, it, l.box.x1 - l.box.x0 - 2, LEADER_MIN_PX * unit).leader, l.leader);
  }
  assertNoMissedSpot(items, res, { hard, soft, unit });
});

test('挪了也放不下（標出家數一樣）：維持原本的擺法', () => {
  const { unit, items, hard, soft } = moveCase('測試寅卯精密機械工業股份有限公司測試寅卯精密… C-BB'); // B 的名稱比整區還寬
  const greedy = placeLabels(items, { frame, width, hard, soft, unit, move: false });
  const res = placeLabels(items, { frame, width, hard, soft, unit });
  assert.deepEqual(res, greedy);
  assert.deepEqual(res.skipped, ['B']);
});

test('隨機 300 組（三種圖寬）：沒卡住時和原本擺法完全一樣；卡住時只有標得更多才換，前面已標的不會被拿掉', () => {
  let seed = 31; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let gained = 0;
  for (let t = 0; t < 300; t += 1) {
    const unit = [720 / 1070, 720 / 918, 720 / 730][t % 3];
    const items = Array.from({ length: 2 + Math.floor(rnd() * 10) }, (_, i) => {
      const cx = 70 + rnd() * 560; const cy = 40 + rnd() * 300 * (t % 3 ? 0.35 : 1);
      return { key: `m${i}`, text: `${'測試申酉虛構公司'.slice(0, 2 + Math.floor(rnd() * 6))}… C-${i}`, cx, cy, r: (4 + rnd() * 14) * unit, region: regionOf(cx, cy) };
    });
    const soft = items.map((p) => ({ cx: p.cx, cy: p.cy, r: p.r }));
    const greedy = placeLabels(items, { frame, width, soft, unit, move: false });
    const res = placeLabels(items, { frame, width, soft, unit });
    check(items, res, unit);
    assertNoMissedSpot(items, res, { soft, unit });
    if (!greedy.skipped.length) { assert.deepEqual(res, greedy, `第 ${t} 組沒卡住卻換了擺法`); continue; }
    if (JSON.stringify(res) === JSON.stringify(greedy)) continue;
    gained += 1;
    assert.ok(res.placed.length > greedy.placed.length, `第 ${t} 組換了擺法卻沒有多標`);
    const firstSkip = items.findIndex((x) => greedy.skipped.includes(x.key));
    items.slice(0, firstSkip).forEach((x) => assert.ok(res.placed.some((l) => l.key === x.key), `第 ${t} 組 ${x.key} 被拿掉`));
  }
  assert.ok(gained > 5, `挪動有用上（${gained} 組）`);
});
