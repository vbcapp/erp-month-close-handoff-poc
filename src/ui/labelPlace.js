// ============================================================
// 圖上名稱標籤的擺放（客戶獲利風險四象限 1-3；第十七輪驗收 #30／P7：名稱之間任何情況都不能互疊）
// ------------------------------------------------------------
// 純計算、不碰畫面，單元測試直接測（tests/labelPlace.test.js）。座標都是 SVG viewBox 的單位。
// 擺放順序：
//   1. 規格寫的：泡泡右邊，往下錯開最多 3 次；再左邊，往下錯開最多 3 次
//   2. 往上錯開 1～3 行（右、左）
//   3. 再往上下各多錯開幾行（右、左），直到碰到圖框
//   4. 1～3 都放不下時，不再避開別的泡泡（只避開其他名稱、象限名稱、0 線下灰字），再照 1～3 試一次
//   5. 還是放不下就不標名稱（這一點照樣可以滑過、Tab 看完整說明）——絕不讓兩個名稱疊在一起
// ============================================================

export const LABEL_LINE = 14;   // 錯開一行的高度
const ASC = 11; const DESC = 4; // 11px 字：基線上方 11、下方 4（含一點留白）
const GAP = 4;                  // 標籤和泡泡之間的距離
const PAD = 1;                  // 名稱外框左右各多留 1

/** 兩個外框是否重疊（相接不算） */
export const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/**
 * @param {{ key: string, text: string, cx: number, cy: number, r: number }[]} items 依優先順序（先放的先搶位置）
 * @param {{ hard: {x0:number,x1:number,y0:number,y1:number}[], soft: {x0:number,x1:number,y0:number,y1:number}[],
 *           frame: {x0:number,x1:number,y0:number,y1:number}, width: (text: string) => number }} o
 *   hard：一定要避開（象限名稱、0 線下灰字）；soft：盡量避開（泡泡）
 * @returns {{ key: string, text: string, x: number, y: number, box: {x0:number,x1:number,y0:number,y1:number} }[]} 放得下的標籤（放不下的不在裡面）
 */
export function placeLabels(items, { hard = [], soft = [], frame, width }) {
  const placed = [];
  const maxK = Math.ceil((frame.y1 - frame.y0) / LABEL_LINE);
  const extra = [];
  for (let k = 4; k <= maxK; k += 1) extra.push(k, -k);
  const tiers = [[[0, 1, 2, 3], ['r', 'l']], [[-1, -2, -3], ['r', 'l']], [extra, ['r', 'l']]];
  for (const it of items) {
    const w = width(it.text) + PAD * 2;
    const box = (side, k) => {
      const y = it.cy + 4 + k * LABEL_LINE;
      const x0 = side === 'r' ? it.cx + it.r + GAP : it.cx - it.r - GAP - w;
      return { x0, x1: x0 + w, y0: y - ASC, y1: y + DESC, y };
    };
    const inFrame = (b) => b.x0 >= frame.x0 && b.x1 <= frame.x1 && b.y0 >= frame.y0 && b.y1 <= frame.y1;
    const free = (b, avoidSoft) => !placed.some((p) => overlaps(b, p.box)) && !hard.some((h) => overlaps(b, h)) && (!avoidSoft || !soft.some((s) => overlaps(b, s)));
    let hit = null;
    for (const avoidSoft of [true, false]) {
      for (const [ks, sides] of tiers) {
        if (ks === tiers[0][0]) { // 規格順序：右邊 0～3，再左邊 0～3
          for (const side of sides) for (const k of ks) { const b = box(side, k); if (!hit && inFrame(b) && free(b, avoidSoft)) hit = b; }
        } else {
          for (const k of ks) for (const side of sides) { const b = box(side, k); if (!hit && inFrame(b) && free(b, avoidSoft)) hit = b; }
        }
        if (hit) break;
      }
      if (hit) break;
    }
    if (hit) placed.push({ key: it.key, text: it.text, x: hit.x0 + PAD, y: hit.y, box: { x0: hit.x0, x1: hit.x1, y0: hit.y0, y1: hit.y1 } });
  }
  return placed;
}
