// 客戶獲利風險四象限的名稱標籤（規格 1-3、P7；第十七輪驗收與補測後的總控裁定）：
// 名稱之間不互疊、留在泡泡所在的同一區、錯開超過 3 行一定有引線、引線不穿過其他名稱、放不下就不標。名稱全部是自製的虛構名稱。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeLabels, overlaps, segmentHitsBox, NEAR_LINES } from '../src/ui/labelPlace.js';

const frame = { x0: 60, x1: 644, y0: 30, y1: 352 };
const width = (s) => Array.from(s).length * 11.5;
const bubble = (p) => ({ x0: p.cx - p.r, x1: p.cx + p.r, y0: p.cy - p.r, y1: p.cy + p.r });
// 四象限：中位數線 x＝350、5 點線 y＝150、0 線 y＝260
const MX = 350; const YD = 150; const Y0 = 260;
const regionOf = (cx, cy) => ({ x0: cx >= MX ? MX : frame.x0, x1: cx >= MX ? frame.x1 : MX, y0: cy <= YD ? frame.y0 : cy <= Y0 ? YD : Y0, y1: cy <= YD ? YD : cy <= Y0 ? Y0 : frame.y1 });
const within = (b, r) => b.x0 >= r.x0 && b.x1 <= r.x1 && b.y0 >= r.y0 && b.y1 <= r.y1;

/** 共用檢查：互不重疊、同一區、超過 3 行有引線、引線不穿過別的名稱 */
function check(items, res) {
  const ls = res.placed;
  for (let i = 0; i < ls.length; i += 1) for (let j = i + 1; j < ls.length; j += 1) assert.equal(overlaps(ls[i].box, ls[j].box), false, `${ls[i].key} × ${ls[j].key} 重疊`);
  for (const l of ls) {
    const it = items.find((x) => x.key === l.key);
    assert.ok(within(l.box, it.region ?? frame), `${l.key} 跑出自己那一區`);
    if (l.lines > NEAR_LINES) assert.ok(l.leader, `${l.key} 錯開 ${l.lines} 行卻沒有引線`);
    if (l.leader) for (const o of ls) if (o !== l) assert.equal(segmentHitsBox({ x: l.leader.x1, y: l.leader.y1 }, { x: l.leader.x2, y: l.leader.y2 }, o.box), false, `${l.key} 的引線穿過 ${o.key}`);
  }
  assert.equal(ls.length + res.skipped.length, items.length);
}

test('兩個泡泡上下只差 3px（第十七輪的狀況）：照規格放在近處、不互疊、不畫引線', () => {
  const items = [
    { key: 'a', text: '測試甲五金有限… C-AAAA', cx: 400, cy: 80, r: 18 },
    { key: 'b', text: '測試乙機械股份… C-BBBB', cx: 410, cy: 83, r: 12 },
  ].map((p) => ({ ...p, region: regionOf(p.cx, p.cy) }));
  const res = placeLabels(items, { frame, width, soft: items.map(bubble) });
  check(items, res);
  assert.equal(res.placed.length, 2);
  assert.ok(res.placed.every((l) => l.lines <= NEAR_LINES && !l.leader));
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
    check(items, placeLabels(items, { frame, width, soft: items.map(bubble) }));
  }
});
