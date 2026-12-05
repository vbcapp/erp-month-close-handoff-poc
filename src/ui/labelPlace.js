// ============================================================
// 圖上名稱標籤的擺放（客戶獲利風險四象限 1-3；第十七輪驗收與補測後的總控裁定）
// ------------------------------------------------------------
// 純計算、不碰畫面，單元測試直接測（tests/labelPlace.test.js）。座標都是 SVG viewBox 的單位。
// 規則：
//   0. 標籤一律留在泡泡所在的同一區（item.region：不跨中位數線、5 點線、0 線），名稱之間絕不互疊。
//   1. 近處：右邊、往下 0～3 行 → 左邊、往下 0～3 行 → 右／左往上 1～3 行，名稱不壓任何泡泡。
//      名稱和泡泡左右只隔約 NEAR_GAP_PX（螢幕 px），所以第 0 行是緊貼、不畫引線。
//   2. 近處都放不下（第十七輪補測二的總控裁定）：把同一區內的所有位置（左右每隔 2、上下每隔 1）都列出來
//      （上下左右、斜角、泡泡正上方／正下方置中都包括），取離泡泡最近、不壓任何泡泡的合格位置。
//   3. 還是沒有：近處允許壓到別的泡泡（名稱有白邊）。
//   4. 再不行（第十七輪補測五的總控裁定）：回頭挪動同一區已擺好的「其中一個」名稱（只挪一層），換到它自己的
//      其他合格位置，讓放不下的這家也有位置；全部照樣要符合上面的規則，標出的家數變多才採用，一樣多就維持原本擺法。
//      還是不行就不標（呼叫端在圖下寫「另有 N 家名稱放不下，請看數字表格。」）。
//   引線（12/4 規格官裁定，規格 1-3 #30、P7）：畫不畫只看距離——名稱框到泡泡邊緣的最短距離
//   < LEADER_MIN_PX（6px）不畫（視同緊貼），≥ 6px 一定畫，從泡泡邊緣連到名稱框邊緣，和放在哪一步無關。
//   要畫引線的位置，引線不能穿過其他名稱（也不穿過象限名稱等一定要避開的字），新的名稱也不蓋在已畫的引線上。
//   px 和圖座標的換算：unit＝每 1 螢幕 px 等於幾個圖座標單位（720 ÷ 圖實際寬度），由呼叫端給。
// ============================================================

export const LABEL_LINE = 14;   // 錯開一行的高度
export const NEAR_LINES = 3;    // 近處最多錯開幾行
const ASC = 11.5; const DESC = 3.1; // 11px 字的字框（getBBox 實測：基線上方 11.3～11.4、下方 3.0～3.1，高 14.3～14.5），名稱外框照這個
export const LABEL_H = ASC + DESC;
const PAD = 1;                  // 名稱外框左右各多留 1（字寫在外框靠泡泡那一邊往內 1 的地方）
export const NEAR_GAP_PX = 3;   // 近處：字和泡泡左右隔約 3px（緊貼，不到畫引線的 6px）
export const LEADER_MIN_PX = 6; // 名稱框到泡泡邊緣 ≥ 6px 才畫引線（12/4 規格官裁定）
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

/** 外框是否壓到泡泡：泡泡給 {cx, cy, r} 時照真正的圓算，給外框時照外框算 */
export const hitsSoft = (b, s) => (s.r != null ? gapToBubble(b, s) < 0 : overlaps(b, s));

/** 名稱框到泡泡邊緣的最短距離（框和泡泡重疊時是負的） */
export function gapToBubble(box, it) {
  const nx = Math.min(Math.max(it.cx, box.x0), box.x1); const ny = Math.min(Math.max(it.cy, box.y0), box.y1);
  return Math.hypot(nx - it.cx, ny - it.cy) - it.r;
}

/** 引線：從標籤外框上離泡泡中心最近的點，到泡泡邊緣 */
export function leaderOf(box, it) {
  const ax = Math.min(Math.max(it.cx, box.x0), box.x1);
  const ay = Math.min(Math.max(it.cy, box.y0), box.y1);
  const d = Math.hypot(ax - it.cx, ay - it.cy) || 1;
  return { x1: ax, y1: ay, x2: it.cx + ((ax - it.cx) / d) * it.r, y2: it.cy + ((ay - it.cy) / d) * it.r };
}

/**
 * 畫的時候用名稱的實際字寬決定字的位置和引線（第十七輪補測三、12/4 引線裁定）。
 * 擺放用的外框寬度故意估得比實際字寬（寧可多留空間不互疊），所以字一律「靠泡泡那一邊對齊」：
 *   泡泡在名稱右邊 → 字的右緣貼外框右緣往內 1（text-anchor: end）；泡泡在名稱左邊 → 字的左緣（start）；
 *   泡泡在名稱正上方／正下方（左右有重疊）→ 字在外框裡置中（middle）。
 * 引線畫不畫只看實際字框到泡泡邊緣的最短距離：< minLeader 不畫、≥ minLeader 畫，
 * 從實際字框上離泡泡最近的點連到泡泡邊緣（所以線長＝那段距離 ≥ minLeader）。
 * @param {{ box: any }} lb placeLabels 放好的一個名稱
 * @param {{ cx: number, cy: number, r: number }} it 它的泡泡
 * @param {number} textW 實際字寬（量不到時給 0，就用外框寬度）
 * @param {number} minLeader 6px 換成圖座標（6 × unit）
 * @returns {{ x: number, anchor: 'start'|'middle'|'end', leader: any, gap: number }}
 */
export function attachLeader(lb, it, textW, minLeader = LEADER_MIN_PX) {
  const { box } = lb;
  const w = textW > 0 ? Math.min(textW, box.x1 - box.x0 - PAD * 2) : box.x1 - box.x0 - PAD * 2;
  let x; let anchor; let t0;
  if (it.cx < box.x0) { anchor = 'start'; x = box.x0 + PAD; t0 = x; }
  else if (it.cx > box.x1) { anchor = 'end'; x = box.x1 - PAD; t0 = x - w; }
  else { anchor = 'middle'; x = (box.x0 + box.x1) / 2; t0 = x - w / 2; }
  const real = { x0: t0, x1: t0 + w, y0: box.y0, y1: box.y1 }; // 字本身的左右邊（不含外框留白）
  const gap = gapToBubble(real, it);
  return { x, anchor, gap, leader: gap >= minLeader - 1e-9 ? leaderOf(real, it) : null };
}

/**
 * @param {{ key: string, text: string, cx: number, cy: number, r: number, region?: {x0:number,x1:number,y0:number,y1:number} }[]} items 依優先順序（先放的先搶位置）
 * @param {{ hard?: any[], soft?: any[], frame: {x0:number,x1:number,y0:number,y1:number}, width: (text: string) => number, unit?: number }} o
 *   hard：一定要避開（象限名稱、0 線下灰字）；soft：泡泡（{cx, cy, r} 照圓算，或外框）；
 *   width：名稱的字寬（畫面上量得到時給實量值，擺放外框＝實際字框左右各加 1，引線判斷才和畫出來的一樣）；region：該泡泡所在的區（沒給就是整個 frame）；
 *   unit：每 1 螢幕 px 等於幾個圖座標單位（沒給當 1）；move：放不下時要不要回頭挪動（測試用，預設要）；
 *   asc／desc：字框在基線上方／下方的高度（畫面上量得到時給實量值，擺放框的上下邊＝實際字框；沒給用估計值 ASC／DESC，總控 12/5）
 * @returns {{ placed: { key: string, text: string, x: number, y: number, box: any, lines: number, leader: any }[], skipped: string[] }}
 */
export function placeLabels(items, { hard = [], soft = [], frame, width, unit = 1, move = true, asc = ASC, desc = DESC }) {
  const GAP = Math.max(0, NEAR_GAP_PX * unit - PAD); // 外框和泡泡的間隔；字再往內 PAD，所以字和泡泡隔 NEAR_GAP_PX
  const minLeader = LEADER_MIN_PX * unit;

  // 每個名稱的外框寬度、所在區、近處候選、遠處候選（遠處只和泡泡位置有關，算一次就留著）
  const preps = new Map();
  const prep = (it) => {
    let P = preps.get(it);
    if (P) return P;
    const w = width(it.text) + PAD * 2;
    const reg = it.region
      ? { x0: Math.max(frame.x0, it.region.x0 + 2), x1: Math.min(frame.x1, it.region.x1 - 2), y0: Math.max(frame.y0, it.region.y0 + 2), y1: Math.min(frame.y1, it.region.y1 - 2) }
      : frame;
    const box = (side, k) => {
      const y = it.cy + 4 + k * LABEL_LINE;
      const x0 = side === 'r' ? it.cx + it.r + GAP : it.cx - it.r - GAP - w;
      return { x0, x1: x0 + w, y0: y - asc, y1: y + desc, y, side, k };
    };
    // 1. 近處（規格順序）
    const near = [];
    for (const k of [0, 1, 2, 3]) near.push(box('r', k));
    for (const k of [0, 1, 2, 3]) near.push(box('l', k));
    for (const k of [-1, -2, -3]) near.push(box('r', k), box('l', k));
    // 2. 遠處：同一區內所有位置（上下左右、斜角、泡泡正上方／正下方置中…），離泡泡最近的先試；至少隔 MIN_GAP
    let farList = null;
    const far = () => {
      if (farList) return farList;
      const list = [];
      for (let y0 = reg.y0; y0 + asc + desc <= reg.y1 + 1e-9; y0 += 1) {
        for (let x0 = reg.x0; x0 + w <= reg.x1 + 1e-9; x0 += FAR_STEP) {
          const b = { x0, x1: x0 + w, y0, y1: y0 + asc + desc, y: y0 + asc, k: Math.round((y0 + asc - (it.cy + 4)) / LABEL_LINE) };
          const d = gapToBubble(b, it);
          if (d < MIN_GAP) continue;
          list.push({ b, d, c: Math.hypot((b.x0 + b.x1) / 2 - it.cx, (b.y0 + b.y1) / 2 - it.cy) });
        }
      }
      list.sort((p, q) => p.d - q.d || p.c - q.c);
      farList = list.map((f) => f.b);
      return farList;
    };
    P = { reg, near, far };
    preps.set(it, P);
    return P;
  };

  // 這個位置在「已擺好的名稱 placed」之下合不合格：不合格回 undefined；合格回引線（不要引線時是 null）
  const legal = (it, reg, b, avoidSoft, placed) => {
    if (!inside(b, reg) || placed.some((p) => overlaps(b, p.b)) || hard.some((h) => overlaps(b, h))) return undefined;
    if (placed.some((p) => p.leader && segmentHitsBox({ x: p.leader.x1, y: p.leader.y1 }, { x: p.leader.x2, y: p.leader.y2 }, b))) return undefined;
    if (avoidSoft && soft.some((s) => hitsSoft(b, s))) return undefined;
    // 要不要引線：用「字靠泡泡那一邊」（外框往內 PAD）量到泡泡邊緣的距離；要的話引線不能穿過名稱和一定要避開的字
    const t = { x0: b.x0 + PAD, x1: b.x1 - PAD, y0: b.y0, y1: b.y1 };
    if (gapToBubble(t, it) < minLeader - 1e-9) return null;
    const l = leaderOf(t, it);
    const p1 = { x: l.x1, y: l.y1 }; const p2 = { x: l.x2, y: l.y2 };
    if (placed.some((p) => segmentHitsBox(p1, p2, p.b)) || hard.some((h) => segmentHitsBox(p1, p2, h))) return undefined;
    return l;
  };
  // 依序列出合格位置：近處（不壓泡泡）→ 遠處 → 近處（允許壓到別的泡泡，名稱有白邊）
  function* spots(it, placed) {
    const { reg, near, far } = prep(it);
    for (const b of near) { const l = legal(it, reg, b, true, placed); if (l !== undefined) yield { it, b, leader: l }; }
    for (const b of far()) { const l = legal(it, reg, b, true, placed); if (l !== undefined) yield { it, b, leader: l }; }
    for (const b of near) { const l = legal(it, reg, b, false, placed); if (l !== undefined) yield { it, b, leader: l }; }
  }
  const first = (g) => { for (const s of g) return s; return null; };
  // 兩個名稱擺在一起合不合：外框不重疊、各自的引線不穿過對方的名稱
  const seg = (l) => [{ x: l.x1, y: l.y1 }, { x: l.x2, y: l.y2 }];
  const compatible = (s, t) => !overlaps(s.b, t.b)
    && !(s.leader && segmentHitsBox(...seg(s.leader), t.b)) && !(t.leader && segmentHitsBox(...seg(t.leader), s.b));
  const sameRegion = (a, b) => (!a.region && !b.region)
    || (a.region && b.region && a.region.x0 === b.region.x0 && a.region.x1 === b.region.x1 && a.region.y0 === b.region.y0 && a.region.y1 === b.region.y1);
  const greedyCount = (from, placed) => {
    const arr = placed.slice(); let n = 0;
    for (let i = from; i < items.length; i += 1) { const g = first(spots(items[i], arr)); if (g) { arr.push(g); n += 1; } }
    return n;
  };

  // 回頭挪動一層（第十七輪補測五的總控裁定）：it 放不下時，試著把同一區已擺好的「其中一個」名稱換到它自己的其他合格位置
  // （照它自己的順序由近到遠試），讓 it 也有合格位置；挪了之後後面的名稱照舊一路擺，標出的家數要變多才採用。
  const tryMove = (i, placed) => {
    const it = items[i];
    const base = greedyCount(i + 1, placed);
    for (let j = 0; j < placed.length; j += 1) {
      const cur = placed[j];
      if (!sameRegion(cur.it, it)) continue;
      const others = placed.filter((_, x) => x !== j);
      const forIt = [...spots(it, others)]; // 拿掉 j 以後 it 的合格位置（照 it 自己的順序）
      if (!forIt.length) continue;
      for (const s of spots(cur.it, others)) {
        if (s.b.x0 === cur.b.x0 && s.b.y0 === cur.b.y0) continue; // 原位置就是擋住的那個
        const t = forIt.find((c) => compatible(s, c));
        if (!t) continue;
        const next = placed.slice(); next[j] = s; next.push(t);
        if (1 + greedyCount(i + 1, next) > base) return next;
        break; // 這一個名稱挪了反而讓後面的放不下：換下一個名稱試
      }
    }
    return null;
  };

  const run = (allowMove) => {
    let placed = []; const skipped = [];
    for (let i = 0; i < items.length; i += 1) {
      const got = first(spots(items[i], placed));
      if (got) { placed.push(got); continue; }
      const moved = allowMove ? tryMove(i, placed) : null;
      if (moved) { placed = moved; continue; }
      skipped.push(items[i].key); // 3. 同一區內放不下：不標
    }
    return { placed, skipped };
  };

  let res = run(false);
  if (move && res.skipped.length) {
    const moved = run(true);
    if (moved.placed.length > res.placed.length) res = moved; // 標出的家數一樣時，維持原本的擺法
  }
  return {
    placed: res.placed.map(({ it, b, leader }) => ({ key: it.key, text: it.text, x: b.x0 + PAD, y: b.y, lines: Math.abs(b.k), box: { x0: b.x0, x1: b.x1, y0: b.y0, y1: b.y1 }, leader })),
    skipped: res.skipped,
  };
}

// ============================================================
// v3.0 兩張圖改版規格 1-4：全公司逐月堆疊長條，毛利段（或虧損段）數字擺哪裡
// 座標用螢幕 px（逐月圖的 viewBox 寬度＝圖的實際寬度，1 單位＝1px）。規格官判斷的擺放順序：
//   1. 段內置中白字：段高 ≥ 18px，而且字寬 ≤ 長條寬 − 4px
//   2. 長條右邊（左緣離長條 3px、和段的垂直中線對齊）：字不碰到其他長條、其他標籤、圖框
//   3. 長條左邊：同樣的條件
//   4. 都不行：柱頂收入數字的下一行（呼叫端寫小一級字「毛利 83.0」）
// ============================================================
export const SEG_LABEL_MIN_H = 18;
export const SEG_LABEL_PAD = 4;
export const SEG_LABEL_GAP = 3;

/**
 * @param {{x0:number,x1:number,y0:number,y1:number}} seg 毛利段（毛利 < 0 時是虧損段）
 * @param {number} w 字寬（px）
 * @param {{ h?: number, obstacles?: any[], frame: {x0:number,x1:number,y0:number,y1:number} }} o
 *   obstacles：其他長條（含自己的成本段）、柱頂數字、已經放好的其他毛利標籤
 * @returns {{ pos: 'in'|'right'|'left'|'top', box: any }}
 */
export function profitLabelSpot(seg, w, { h = 14, obstacles = [], frame }) {
  const cy = (seg.y0 + seg.y1) / 2;
  const row = (x0) => ({ x0, x1: x0 + w, y0: cy - h / 2, y1: cy + h / 2 });
  if (seg.y1 - seg.y0 >= SEG_LABEL_MIN_H - 1e-9 && w <= seg.x1 - seg.x0 - SEG_LABEL_PAD + 1e-9) {
    return { pos: 'in', box: row((seg.x0 + seg.x1) / 2 - w / 2) };
  }
  const ok = (b) => inside(b, frame) && !obstacles.some((o) => overlaps(b, o));
  const right = row(seg.x1 + SEG_LABEL_GAP);
  if (ok(right)) return { pos: 'right', box: right };
  const left = row(seg.x0 - SEG_LABEL_GAP - w);
  if (ok(left)) return { pos: 'left', box: left };
  return { pos: 'top', box: null };
}

/**
 * 1-4 全公司逐月圖：整張圖的毛利（虧損）標籤一起擺。每個月照 profitLabelSpot 的順序（段內 → 右 → 左 → 柱頂下一行）。
 * 改放「柱頂下一行」的月份，那行小字（例如「毛利 0.2」「虧不到 0.1 萬」）常比長條寬、會伸進左右的空隙，
 * 所以它的字框也算障礙：有月份改放柱頂時，把它的字框加進障礙、從頭重擺一次，直到沒有新的月份改放柱頂
 * （改放柱頂的月份只增不減，最多重擺月份數那麼多次）。相鄰月份已擺好的標籤框也一律算進去（第十八輪補測）。
 * @param {{ key: string, seg: any|null, w: number, sub: {x0:number,x1:number,y0:number,y1:number} }[]} items 由左到右；
 *   seg＝毛利段（或虧損段）外框，null 或高 0＝一定放柱頂；w＝段標籤字寬；sub＝放柱頂下一行時那行字的字框
 * @param {{ obstacles?: any[], frame: any, h?: number }} o obstacles：所有長條、柱頂數字
 * @returns {Map<string, { pos: 'in'|'right'|'left'|'top', box: any }>}
 */
export function placeProfitLabels(items, { obstacles = [], frame, h = 14 }) {
  const top = new Set(items.filter((it) => !it.seg || it.seg.y1 - it.seg.y0 <= 0).map((it) => it.key));
  for (let pass = 0; pass <= items.length; pass += 1) {
    const subs = items.filter((it) => top.has(it.key)).map((it) => it.sub);
    const placed = [];
    const out = new Map();
    let grew = false;
    for (const it of items) {
      if (top.has(it.key)) { out.set(it.key, { pos: 'top', box: it.sub }); continue; }
      const spot = profitLabelSpot(it.seg, it.w, { h, frame, obstacles: [...obstacles, ...subs, ...placed] });
      if (spot.pos === 'top') { top.add(it.key); grew = true; out.set(it.key, { pos: 'top', box: it.sub }); continue; }
      placed.push(spot.box);
      out.set(it.key, spot);
    }
    if (!grew) return out;
  }
  return new Map(items.map((it) => [it.key, { pos: 'top', box: it.sub }]));
}
