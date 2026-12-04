// ============================================================
// 圖上名稱標籤的擺放（客戶獲利風險四象限 1-3；第十七輪驗收與補測後的總控裁定）
// ------------------------------------------------------------
// 純計算、不碰畫面，單元測試直接測（tests/labelPlace.test.js）。座標都是 SVG viewBox 的單位。
// 規則：
//   0. 標籤一律留在泡泡所在的同一區（item.region：不跨中位數線、5 點線、0 線），名稱之間絕不互疊。
//   1. 近處（不畫引線）：右邊、往下 0～3 行 → 左邊、往下 0～3 行 → 右／左往上 1～3 行，名稱不壓任何泡泡。
//   2. 近處都放不下（第十七輪補測二的總控裁定）：把同一區內的所有位置（左右每隔 2、上下每隔 1）都列出來
//      （上下左右、斜角、泡泡正上方／正下方置中都包括），取離泡泡最近、不壓任何泡泡的合格位置；
//      從名稱畫一條細引線到泡泡邊緣，引線不穿過其他名稱（也不穿過象限名稱等一定要避開的字），
//      新的名稱也不蓋在已畫的引線上。
//   3. 還是沒有：近處允許壓到別的泡泡（名稱有白邊）。再不行就不標
//      （呼叫端在圖下寫「另有 N 家名稱放不下，請看數字表格。」）。
// ============================================================

export const LABEL_LINE = 14;   // 錯開一行的高度
export const NEAR_LINES = 3;    // 近處最多錯開幾行
const ASC = 11.5; const DESC = 3.1; // 11px 字的字框（getBBox 實測：基線上方 11.3～11.4、下方 3.0～3.1，高 14.3～14.5），名稱外框照這個
export const LABEL_H = ASC + DESC;
const GAP = 4;                  // 標籤和泡泡之間的距離
const PAD = 1;                  // 名稱外框左右各多留 1
export const FAR_STEP = 2;            // 遠處：候選位置左右每隔幾單位一個（上下每隔 1）
export const MIN_GAP = 1;             // 遠處：名稱框和自己的泡泡至少隔多少（驗收官找到的空位有只隔 1～3 的）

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
export function leaderOf(box, it) {
  const ax = Math.min(Math.max(it.cx, box.x0), box.x1);
  const ay = Math.min(Math.max(it.cy, box.y0), box.y1);
  const d = Math.hypot(ax - it.cx, ay - it.cy) || 1;
  return { x1: ax, y1: ay, x2: it.cx + ((ax - it.cx) / d) * it.r, y2: it.cy + ((ay - it.cy) / d) * it.r };
}

/**
 * 畫的時候用名稱的實際字寬把引線接好（第十七輪補測三）。
 * 擺放用的外框寬度故意估得比實際字寬（寧可多留空間不互疊），所以有引線的名稱改成「靠泡泡那一邊對齊」：
 *   泡泡在名稱右邊 → 字的右緣貼外框右緣（text-anchor: end）；泡泡在名稱左邊 → 字的左緣貼外框左緣（start）；
 *   泡泡在名稱正上方／正下方（左右有重疊）→ 字在外框裡置中（middle）。
 * 引線起點改成實際的字（左右以字寬為準、上下以字框為準）上離泡泡最近的點，終點在泡泡邊緣。實際字框一定在擺放外框裡面；
 * 萬一新的引線會穿過別的名稱或一定要避開的字，就保留擺放時的引線（那條已經檢查過）。
 * @param {{ box: any, leader: any }} lb placeLabels 放好的一個名稱
 * @param {{ cx: number, cy: number, r: number }} it 它的泡泡
 * @param {number} textW 實際字寬（量不到時給 0，就用外框寬度）
 * @param {any[]} others 其他名稱的外框和一定要避開的字
 * @returns {{ x: number, anchor: 'start'|'middle'|'end', leader: any }}
 */
export function attachLeader(lb, it, textW, others = []) {
  const { box } = lb;
  const w = textW > 0 ? Math.min(textW, box.x1 - box.x0 - PAD * 2) : box.x1 - box.x0 - PAD * 2;
  let x; let anchor; let t0;
  if (!lb.leader || it.cx < box.x0) { anchor = 'start'; x = box.x0 + PAD; t0 = x; }
  else if (it.cx > box.x1) { anchor = 'end'; x = box.x1 - PAD; t0 = x - w; }
  else { anchor = 'middle'; x = (box.x0 + box.x1) / 2; t0 = x - w / 2; }
  if (!lb.leader) return { x, anchor, leader: null };
  const real = { x0: t0, x1: t0 + w, y0: box.y0, y1: box.y1 }; // 字本身的左右邊（不含外框留白），引線直接接在字邊
  const l = leaderOf(real, it);
  const seg = [{ x: l.x1, y: l.y1 }, { x: l.x2, y: l.y2 }];
  return { x, anchor, leader: others.some((o) => segmentHitsBox(...seg, o)) ? lb.leader : l };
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

    // 1. 近處（規格順序；先不壓到任何泡泡）
    const near = [];
    for (const k of [0, 1, 2, 3]) near.push(box('r', k));
    for (const k of [0, 1, 2, 3]) near.push(box('l', k));
    for (const k of [-1, -2, -3]) near.push(box('r', k), box('l', k));
    let hit = near.find((b) => free(b, true)) || null;
    let leader = null;

    // 2. 遠處：在同一區內把所有位置（上下左右、斜角、泡泡正上方／正下方置中…）都列出來，
    //    離泡泡最近的先試；名稱框不壓任何泡泡（自己的也不壓，至少隔 MIN_GAP），從名稱畫引線到泡泡邊緣，引線不穿過其他名稱與一定要避開的字
    if (!hit) {
      const far = [];
      for (let y0 = reg.y0; y0 + ASC + DESC <= reg.y1 + 1e-9; y0 += 1) {
        for (let x0 = reg.x0; x0 + w <= reg.x1 + 1e-9; x0 += FAR_STEP) {
          const b = { x0, x1: x0 + w, y0, y1: y0 + ASC + DESC, y: y0 + ASC, k: Math.round((y0 + ASC - (it.cy + 4)) / LABEL_LINE) };
          const nx = Math.min(Math.max(it.cx, b.x0), b.x1); const ny = Math.min(Math.max(it.cy, b.y0), b.y1);
          const d = Math.hypot(nx - it.cx, ny - it.cy) - it.r;
          if (d < MIN_GAP) continue;
          far.push({ b, d, c: Math.hypot((b.x0 + b.x1) / 2 - it.cx, (b.y0 + b.y1) / 2 - it.cy) });
        }
      }
      far.sort((p, q) => p.d - q.d || p.c - q.c);
      for (const { b } of far) {
        if (!free(b, true)) continue;
        const l = leaderOf(b, it);
        const seg = [{ x: l.x1, y: l.y1 }, { x: l.x2, y: l.y2 }];
        if (placed.some((p) => segmentHitsBox(...seg, p.box)) || hard.some((h) => segmentHitsBox(...seg, h))) continue;
        hit = b; leader = l; break;
      }
    }

    // 近處、遠處都找不到不壓泡泡的位置：近處允許壓到別的泡泡（名稱有白邊，看得清楚；自己的泡泡不會壓到）
    if (!hit) hit = near.find((b) => free(b, false)) || null;

    // 3. 同一區內放不下：不標
    if (!hit) { skipped.push(it.key); continue; }
    placed.push({ key: it.key, text: it.text, x: hit.x0 + PAD, y: hit.y, lines: Math.abs(hit.k), box: { x0: hit.x0, x1: hit.x1, y0: hit.y0, y1: hit.y1 }, leader });
  }
  return { placed, skipped };
}
