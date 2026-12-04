// 客戶獲利風險四象限的名稱標籤（規格 1-3、P7；第十七輪驗收 #1）：任何情況名稱之間都不能互疊、不超出圖框。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeLabels, overlaps } from '../src/ui/labelPlace.js';

const frame = { x0: 60, x1: 644, y0: 30, y1: 352 };
const width = (s) => Array.from(s).length * 11.5;
const noOverlap = (ls) => { for (let i = 0; i < ls.length; i += 1) for (let j = i + 1; j < ls.length; j += 1) assert.equal(overlaps(ls[i].box, ls[j].box), false, `${ls[i].key} × ${ls[j].key}`); };
const inside = (ls) => ls.forEach((l) => assert.ok(l.box.x0 >= frame.x0 && l.box.x1 <= frame.x1 && l.box.y0 >= frame.y0 && l.box.y1 <= frame.y1, l.key));

test('名稱之間不互疊：兩個泡泡上下只差 3px（第十七輪實際狀況）', () => {
  const items = [
    { key: 'a', text: '穎順電機有限… C-AAAA', cx: 400, cy: 200, r: 18 },
    { key: 'b', text: '茂嘉精密機械… C-BBBB', cx: 410, cy: 203, r: 12 },
  ];
  const ls = placeLabels(items, { frame, width, soft: items.map((p) => ({ x0: p.cx - p.r, x1: p.cx + p.r, y0: p.cy - p.r, y1: p.cy + p.r })) });
  assert.equal(ls.length, 2);
  noOverlap(ls); inside(ls);
  assert.equal(ls[0].box.x0 > 400, true); // 第一個照規格放右邊
});

test('名稱之間不互疊：10 個泡泡擠在同一點、旁邊還有一定要避開的字', () => {
  const items = Array.from({ length: 10 }, (_, i) => ({ key: `k${i}`, text: `測試客戶名稱${i}… C-00${i}`, cx: 350 + i, cy: 180 + (i % 3), r: 5 + i }));
  const hard = [{ x0: 500, x1: 644, y0: 30, y1: 50 }, { x0: 60, x1: 200, y0: 334, y1: 352 }];
  const ls = placeLabels(items, { frame, width, hard, soft: items.map((p) => ({ x0: p.cx - p.r, x1: p.cx + p.r, y0: p.cy - p.r, y1: p.cy + p.r })) });
  assert.equal(ls.length, 10);
  noOverlap(ls); inside(ls);
  ls.forEach((l) => hard.forEach((h) => assert.equal(overlaps(l.box, h), false)));
});

test('真的放不下時不標名稱，也不疊上去', () => {
  const tiny = { x0: 0, x1: 200, y0: 0, y1: 20 };
  const items = [{ key: 'a', text: '一二三四五', cx: 20, cy: 6, r: 4 }, { key: 'b', text: '六七八九十', cx: 22, cy: 7, r: 4 }, { key: 'c', text: '甲乙丙丁戊', cx: 24, cy: 8, r: 4 }];
  const ls = placeLabels(items, { frame: tiny, width });
  assert.ok(ls.length < 3);
  for (let i = 0; i < ls.length; i += 1) for (let j = i + 1; j < ls.length; j += 1) assert.equal(overlaps(ls[i].box, ls[j].box), false);
});

test('隨機 200 組擠在一起的點：名稱一律不互疊、不超出圖框', () => {
  let seed = 17; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let t = 0; t < 200; t += 1) {
    const n = 2 + Math.floor(rnd() * 12);
    const items = Array.from({ length: n }, (_, i) => ({ key: `p${i}`, text: `${'測試名稱公司'.slice(0, 2 + Math.floor(rnd() * 5))}… C-${i}`, cx: 70 + rnd() * 560, cy: 40 + rnd() * 300 * (t % 2 ? 0.1 : 1), r: 4 + rnd() * 14 }));
    const ls = placeLabels(items, { frame, width, soft: items.map((p) => ({ x0: p.cx - p.r, x1: p.cx + p.r, y0: p.cy - p.r, y1: p.cy + p.r })) });
    noOverlap(ls); inside(ls);
  }
});
