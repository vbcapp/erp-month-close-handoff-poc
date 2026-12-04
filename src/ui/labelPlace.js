// ============================================================
// 圖上名稱標籤的擺放（客戶獲利風險四象限 1-3；第十七輪驗收與補測後的總控裁定）
// ------------------------------------------------------------
// 純計算、不碰畫面，單元測試直接測（tests/labelPlace.test.js）。座標都是 SVG viewBox 的單位。
// 規則：
//   0. 標籤一律留在泡泡所在的同一區（item.region：不跨中位數線、5 點線、0 線），名稱之間絕不互疊。
//   1. 近處（不畫引線）：右邊、往下 1～3 行 → 左邊、往下 1～3 行 → 右／左往上 1～3 行。
//      先試不壓到別的泡泡，不行再允許壓到泡泡（名稱有白邊，看得清楚）。
//   2. 近處都放不下：在同一區內往更遠找，離泡泡越近越先；從標籤畫一條細引線到泡泡邊緣，
//      引線不穿過其他名稱（也不穿過象限名稱等一定要避開的字），新的名稱也不蓋在已畫的引線上。
//   3. 同一區內還是放不下：不標（呼叫端在圖下寫「另有 N 家名稱放不下，請看數字表格。」）。
// ============================================================

export const LABEL_LINE = 14;   // 錯開一行的高度
export const NEAR_LINES = 3;    // 近處最多錯開幾行
const ASC = 10; const DESC = 4; // 11px 字：基線上方 10、下方 4（字高約 11，上下各留一點），一行 14 剛好疊滿不互壓
const GAP = 4;                  // 標籤和泡泡之間的距離
const PAD = 1;                  // 名稱外框左右各多留 1
const FAR_DX = 24;              // 遠處：左右每次多移幾單位

/** 兩個外框是否重疊（相接不算） */
export const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
const inside = (b, r) => b.x0 >= r.x0 && b.x1 <= r.x1 && b.y0 >= r.y0 && b.y1 <= r.y1;

/** 線段（p→q）是否穿過外框（Liang–Barsky 裁切） */
export function segmentHitsBox(p, q, b) {
  let t0 = 0; let t1 = 1;
  const dx = q.x - p.x; const dy = q.y - p.y;
  const edges = [[-dx, p.x - b.x0], [dx, b.x1 - p.x], [-dy, p.y - b.y0], [dy, b.y1 - p.y]];
  for (const [pp, qq] of edges) {
    if (pp === 0) { if (qq < 0) return false; continue; }
    const t = qq / pp;
    if (pp < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return t1 - t0 > 1e-9;
}

/** 引線：從標籤外框上離泡泡中心最近的點，到泡泡邊緣 */
function leaderOf(box, it) {
  const ax = Math.min(Math.max(it.cx, box.x0), box.x1);
  const ay = Math.min(Math.max(it.cy, box.y0), box.y1);
  const d = Math.hypot(ax - it.cx, ay - it.cy) || 1;
  return { x1: ax, y1: ay, x2: it.cx + ((ax - it.cx) / d) * it.r, y2: it.cy + ((ay - it.cy) / d) * it.r };
}

/**
 * @param {{ key: string, text: string, cx: number, cy: number, r: number, region?: {x0:number,x1:number,y0:number,y1:number} }[]} items 依優先順序（先放的先搶位置）
 * @param {{ hard?: any[], soft?: any[], frame: {x0:number,x1:number,y0:number,y1:number}, width: (text: string) => number }} o
 *   hard：一定要避開（象限名稱、0 線下灰字）；soft：盡量避開（泡泡）；region：該泡泡所在的區（沒給就是整個 frame）
 * @returns {{ placed: { key: string, text: string, x: number, y: number, box: any, lines: number, leader: any }[], skipped: string[] }}
 */
export function placeLabels(items, { hard = [], soft = [], frame, width }) {
  const placed = [];
  const skipped = [];
  for (const it of items) {
    const w = width(it.text) + PAD * 2;
    const reg = it.region
      ? { x0: Math.max(frame.x0, it.region.x0 + 2), x1: Math.min(frame.x1, it.region.x1 - 2), y0: Math.max(frame.y0, it.region.y0 + 2), y1: Math.min(frame.y1, it.region.y1 - 2) }
      : frame;
    const box = (side, k, dx = 0) => {
      const y = it.cy + 4 + k * LABEL_LINE;
      const x0 = side === 'r' ? it.cx + it.r + GAP + dx : it.cx - it.r - GAP - w - dx;
      return { x0, x1: x0 + w, y0: y - ASC, y1: y + DESC, y, side, k, dx };
    };
    const leaders = placed.filter((p) => p.leader).map((p) => p.leader);
    const free = (b, avoidSoft) => inside(b, reg)
      && !placed.some((p) => overlaps(b, p.box)) && !hard.some((h) => overlaps(b, h))
      && !leaders.some((l) => segmentHitsBox({ x: l.x1, y: l.y1 }, { x: l.x2, y: l.y2 }, b))
      && (!avoidSoft || !soft.some((s) => overlaps(b, s)));

    // 1. 近處（規格順序）
    const near = [];
    for (const k of [0, 1, 2, 3]) near.push(box('r', k));
    for (const k of [0, 1, 2, 3]) near.push(box('l', k));
    for (const k of [-1, -2, -3]) near.push(box('r', k), box('l', k));
    let hit = null;
    for (const avoidSoft of [true, false]) { hit = near.find((b) => free(b, avoidSoft)) || null; if (hit) break; }

    // 2. 遠處（同一區內、離泡泡越近越先、要畫引線；引線不穿過其他名稱）
    let leader = null;
    if (!hit) {
      const far = [];
      const maxK = Math.ceil((reg.y1 - reg.y0) / LABEL_LINE) + Math.ceil(Math.abs(it.cy - (reg.y0 + reg.y1) / 2) / LABEL_LINE) + 1;
      const maxDx = Math.max(0, reg.x1 - reg.x0);
      for (const side of ['r', 'l']) {
        for (let k = -maxK; k <= maxK; k += 1) {
          for (let dx = 0; dx <= maxDx; dx += FAR_DX) {
            if (dx === 0 && Math.abs(k) <= NEAR_LINES) continue; // 近處已經試過
            const b = box(side, k, dx);
            if (b.y0 < reg.y0 || b.y1 > reg.y1 || b.x0 < reg.x0 || b.x1 > reg.x1) continue;
            const cx = Math.min(Math.max(it.cx, b.x0), b.x1); const cy = Math.min(Math.max(it.cy, b.y0), b.y1);
            far.push({ b, d: Math.hypot(cx - it.cx, cy - it.cy) });
          }
        }
      }
      far.sort((a, z) => a.d - z.d);
      for (const avoidSoft of [true, false]) {
        for (const { b } of far) {
          if (!free(b, avoidSoft)) continue;
          const l = leaderOf(b, it);
          const seg = [{ x: l.x1, y: l.y1 }, { x: l.x2, y: l.y2 }];
          if (placed.some((p) => segmentHitsBox(...seg, p.box)) || hard.some((h) => segmentHitsBox(...seg, h))) continue;
          hit = b; leader = l; break;
        }
        if (hit) break;
      }
    }

    // 3. 同一區內放不下：不標
    if (!hit) { skipped.push(it.key); continue; }
    placed.push({ key: it.key, text: it.text, x: hit.x0 + PAD, y: hit.y, lines: Math.abs(hit.k), box: { x0: hit.x0, x1: hit.x1, y0: hit.y0, y1: hit.y1 }, leader });
  }
  return { placed, skipped };
}
