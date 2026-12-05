// ============================================================
// 客戶獲利風險（客戶獲利風險圖規格 v2.9）：主報表「全公司逐月概況」下面的兩個區塊
//   A 客戶獲利風險四象限（泡泡圖）
//   B 各客戶逐月毛利率（熱力圖，取代原本的表格）
// ------------------------------------------------------------
// - 數字全部來自 src/calc/risk.js（customerRisk、heatRow）；這裡只負責畫。
// - 只在本機畫面，不進交接包。
// - 使用者內容（客戶名稱）一律用文字節點；SVG 用 createElementNS。
// ============================================================

import { RISK_LABEL_TOP, RISK_DOT_R, RISK_RANK_TOP } from '../config.js';
import { roundHalfAway, fmtMoney, fmtPct, fmtPoints } from '../calc/util.js';
import { customerRisk, heatRow, RISK_QUADRANTS, riskOverdue, riskRanking, riskHeadline } from '../calc/risk.js';
import { quadAxis } from '../calc/insights.js';
import { el } from './dom.js';
import { svg, monthShort } from './charts.js';
import { wanOrLess } from '../calc/charts.js';
import { tickMoney, medianNote } from './insights.js';
import { placeLabels, attachLeader, LEADER_MIN_PX } from './labelPlace.js';

const r2 = (x) => Math.round(x * 100) / 100;

// 1-2 四個象限：名稱、特徵、你要做什麼（管理策略照參考圖改成白話）
const Q = {
  priority: { name: '優先處理', feat: '收入大，毛利率掉 {d} 點以上', todo: '這個月就找業務問清楚為什麼掉（降價、改買便宜的品項、進貨變貴），從右邊排行少賺最多的開始，有逾期的一起催款' },
  watch: { name: '觀察改善', feat: '收入小，毛利率掉 {d} 點以上', todo: '查報價和品項有沒有變，評估要不要調整報價；下個月再看一次' },
  maintain: { name: '重點維護', feat: '收入大，毛利率沒掉或掉不到 {d} 點', todo: '維持關係和報價，每月看它有沒有往上移' },
  monitor: { name: '一般監控', feat: '收入小，毛利率沒掉或掉不到 {d} 點', todo: '每月例行看月報就好' },
};

/** 萬元小數 1 位（P4：「收入中位數 X 萬」） */
const wan1 = (v) => roundHalfAway(v / 10000, 1).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** 名稱前 6 個字，超過加「…」（以字元算，不切壞中文字） */
const short6 = (name) => { const a = Array.from(name); return a.length > 6 ? `${a.slice(0, 6).join('')}…` : name; };
/** 估計 11px 字的寬度（量不到時的保守值）：全形字與「…」約 11.5px、其他約 6.8px */
const textW = (s) => Array.from(s).reduce((w, ch) => w + (ch.codePointAt(0) >= 0x2000 ? 11.5 : 6.8), 0);
/**
 * 量 11px 介面字型的實際寬度（canvas measureText，不碰網路）；取實量和估計的較大值，寧可多留空間。
 * 第十七輪驗收 #1：原本只用估計值，實際字比估計寬時兩個名稱會疊在一起。
 */
let measureCtx = null;
const labelW = (s) => {
  try {
    if (!measureCtx) {
      measureCtx = document.createElement('canvas').getContext('2d');
      const fam = getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim() || 'sans-serif';
      measureCtx.font = `11px ${fam}`;
    }
    return Math.max(measureCtx.measureText(s).width * 1.05, textW(s));
  } catch { return textW(s); }
};

/**
 * A 客戶獲利風險四象限（v3.0 第二節：點一樣大、顏色＝有沒有逾期帳款、右側「毛利少賺多少」排行、標題一句結論）。
 * @param {any} ctx { r, codes, cust, table, fold, money, custLabel, empty, compLabel, baseMo }
 * @returns {{ title: string, eyebrow: string|null, sub: string, body: any }}
 */
export function riskBlock(ctx) {
  const { r, codes, cust, compLabel, baseMo } = ctx;
  const q = customerRisk(r);
  const od = riskOverdue(r);
  const head = riskHeadline(q, od);
  // Q8（不畫圖）：標題維持「客戶獲利風險四象限」，不寫結論句、沒有眉標
  const title = head.text; const eyebrow = head.id === 'Q8' ? null : '客戶獲利風險四象限';
  // v3.1 收合卡片的重點數字膠囊：「優先處理 N 家」（有的話用警示色）；沒分象限時寫可以比較的家數
  const pill = q.baseEmpty ? '無交易' : q.ok ? `優先處理 ${head.N} 家` : `可比較 ${q.plotted.length} 家`;
  const tone = q.ok && head.N > 0 ? 'warn' : null;
  if (q.baseEmpty) {
    return { title, eyebrow, pill, tone, sub: null, body: ctx.empty(`基準月 ${r.baseMonth} 沒有任何交易，所以無法畫客戶獲利風險（不是每家都正常）。可以把基準日改到有交易的月份再看。`) };
  }
  const D = q.dropPoints;
  const nameOf = (key) => cust(key)?.displayName ?? '（未知客戶）';
  const codeOf = (key) => codes.get(key) ?? '';
  const who = (key) => `${nameOf(key)} ${codeOf(key)}`.trim();
  const dropTxt = (p) => {
    const v = roundHalfAway(p.drop, 1);
    if (v === 0) return '持平';
    return v > 0 ? `下降 ${v.toFixed(1)} 點${p.nearMiss ? `（未滿 ${D} 點）` : ''}` : `上升 ${(-v).toFixed(1)} 點`;
  };
  const impactTxt = (p) => (p.drop > 0 ? `毛利少賺約 ${fmtMoney(p.impact)} 元` : '沒有少賺');
  const odTxt = (key) => (od.has(key) ? `有逾期帳款 ${fmtMoney(od.get(key))} 元` : '沒有逾期帳款');
  const sentence = (p) => `${who(p.key)}：${baseMo}收入 ${fmtMoney(p.revenue)} 元；${compLabel}合併毛利率 ${fmtPct(p.compMargin)}，${baseMo} ${fmtPct(p.baseMargin)}，${dropTxt(p)}；${impactTxt(p)}；${odTxt(p.key)}${p.quadrant ? `；${Q[p.quadrant].name}` : ''}。`;

  // ---------- 沒有畫的客戶（1-1） ----------
  const reasonText = { noBase: `${baseMo}沒有交易`, noComp: `${compLabel}沒有交易`, notPositive: '收入不是正數' };
  const ec = q.excludedCounts;
  const excludedLine = q.excluded.length
    ? `另有 ${q.excluded.length} 家沒有畫：${['noBase', 'noComp', 'notPositive'].filter((k) => ec[k]).map((k) => `${reasonText[k]} ${ec[k]} 家`).join('、')}（名單見數字表格下方）。`
    : null;

  // ---------- 數字表格（預設收合；少於 4 家直接展開） ----------
  const tableNode = ctx.table(['客戶', { text: `${baseMo}收入`, class: 'r' }, { text: `${compLabel}合併毛利率`, class: 'r' }, { text: `${baseMo}毛利率`, class: 'r' }, { text: '下降（點）', class: 'r' }, { text: '毛利少賺（元）', class: 'r' }, { text: '逾期金額（元）', class: 'r' }, '象限'],
    q.plotted.map((p) => el('tr', {},
      el('td', {}, ctx.custLabel(nameOf(p.key), codeOf(p.key), cust(p.key)?.otherNames ?? [])),
      el('td', { class: 'r' }, ctx.money(p.revenue)),
      el('td', { class: 'r num' }, fmtPct(p.compMargin)),
      el('td', { class: 'r num' }, fmtPct(p.baseMargin)),
      el('td', { class: `r ${roundHalfAway(p.drop, 1) > 0 ? (p.up ? 'rk-drop is-up-q' : 'rk-drop') : ''}` }, dropTxt(p)),
      el('td', { class: 'r' }, p.drop > 0 ? ctx.money(p.impact) : el('span', { class: 'na' }, '—')),
      el('td', { class: 'r' }, od.has(p.key) ? ctx.money(od.get(p.key)) : el('span', { class: 'na' }, '—')),
      el('td', {}, p.quadrant ? Q[p.quadrant].name : '少於 4 家，沒有分象限'))), { caption: '客戶獲利風險四象限的數字' });
  const excludedList = q.excluded.length
    ? el('div', { class: 'rk-excluded' },
      el('p', { class: 'tbl-fold-note' }, `沒有畫的客戶（${q.excluded.length} 家）：`),
      el('ul', {}, q.excluded.map((e) => el('li', {}, ctx.custLabel(nameOf(e.key), codeOf(e.key)), el('span', { class: 'rk-why' }, `：${reasonText[e.reason]}`)))))
    : null;
  const narrow = window.matchMedia('(max-width: 767px)').matches; // 手機：不畫泡泡圖、表格直接展開（第四節）
  const foldNode = ctx.fold('tbl-risk', `排序：象限依優先處理、觀察改善、重點維護、一般監控；同象限依毛利少賺由大到小。毛利少賺＝下降點數 ÷ 100 × ${baseMo}收入。逾期金額＝逾期帳款區塊那一家的小計。${q.ok ? medianNote(q.plotted.length) : ''}`, [tableNode, excludedList], !q.ok || narrow);

  const scale = (kind) => (kind === 'decade' ? '橫軸越往右收入越多，每一大格是 10 倍。' : '橫軸越往右收入越多，用對數刻度：同樣的距離代表同樣的倍數。');
  if (!q.ok) {
    return {
      title, eyebrow, pill, tone,
      sub: `越右邊這個月收入越多，越上面毛利率比 ${compLabel}合併掉越多。`,
      body: [el('p', { class: 'chart-note chart-note--lead' }, '可以比較的客戶少於 4 家，分象限沒有意義，請看數字表格。'),
        excludedLine ? el('p', { class: 'chart-note' }, excludedLine) : null, foldNode],
    };
  }

  // ---------- 泡泡圖（1-3） ----------
  const W = 720; const H = 400; const L = 58; const R = 74; const T = 28; const B = 46;
  const PW = W - L - R; const PH = H - T - B;
  const revs = q.plotted.map((p) => p.revenue);
  const axis = quadAxis(Math.min(...revs), Math.max(...revs));
  const xs = (v) => r2(L + ((Math.log10(v) - axis.lo) / (axis.hi - axis.lo)) * PW);
  const CAP = 50; // 高於 +50 或低於 −50 點固定畫在上邊／下邊，加 ▲／▼
  const capped = (d) => Math.max(-CAP, Math.min(CAP, d));
  const ds = q.plotted.map((p) => capped(p.drop));
  let lo = Math.min(0, ...ds); let hi = Math.max(D, ...ds);
  const span = hi - lo; const pad = span * 0.12 || 2;
  hi = Math.max(hi + pad, D + span * 0.25); // 分界線上方留位置給「優先處理／觀察改善」
  lo = Math.min(lo - pad, -span * 0.15);    // 0 線下方留位置給「0 以下＝毛利率比前期好」
  // 0 線下方至少 44px（viewBox 單位）：放得下灰字，又不會碰到底邊的「一般監控／重點維護」（第十七輪複查）
  const BELOW0 = 44;
  if ((-lo / (hi - lo)) * PH < BELOW0) lo = -(BELOW0 * hi) / (PH - BELOW0);
  const ys = (d) => r2(T + PH - ((capped(d) - lo) / (hi - lo)) * PH);
  const medX = xs(q.medianRevenue); const yD = ys(D); const y0 = ys(0);
  const radius = () => RISK_DOT_R; // v3.0 2-1：所有點一樣大（不再依影響金額縮放）

  const c = q.counts;
  const pri = q.plotted.filter((p) => p.quadrant === 'priority');
  const top = [...q.plotted].filter((p) => p.drop > 0).sort((a, b) => b.impact - a.impact)[0];
  const odCount = q.plotted.filter((p) => od.has(p.key)).length;
  const alt = `${title}。${baseMo} ${q.plotted.length} 家客戶${q.excluded.length ? `（另 ${q.excluded.length} 家沒有畫）` : ''}：`
    + `優先處理 ${c.priority} 家${pri.length ? `（${pri.slice(0, 3).map((p) => nameOf(p.key)).join('、')}${pri.length > 3 ? '等' : ''}）` : ''}、觀察改善 ${c.watch} 家、重點維護 ${c.maintain} 家、一般監控 ${c.monitor} 家；有逾期帳款的 ${odCount} 家。`
    + (top ? `毛利少賺最多的是${nameOf(top.key)}，約 ${fmtMoney(top.impact)} 元。` : '這個月沒有客戶的毛利率比前期低。');
  const chart = svg('svg', { class: 'chart chart-risk', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${alt}${medianNote(q.plotted.length)}` });
  const hide = { 'aria-hidden': 'true' };
  chart.append(
    // 象限底色（只當輔助；角落一定寫名稱和家數）
    svg('rect', { class: 'rk-bg rk-bg--priority', x: medX, y: T, width: r2(L + PW - medX), height: r2(yD - T), ...hide }),
    svg('rect', { class: 'rk-bg rk-bg--watch', x: L, y: T, width: r2(medX - L), height: r2(yD - T), ...hide }),
    svg('rect', { class: 'rk-bg rk-bg--maintain', x: medX, y: yD, width: r2(L + PW - medX), height: r2(T + PH - yD), ...hide }),
    svg('rect', { class: 'rk-bg rk-bg--monitor', x: L, y: yD, width: r2(medX - L), height: r2(T + PH - yD), ...hide }),
    svg('rect', { class: 'rk-below0', x: L, y: y0, width: PW, height: r2(T + PH - y0), ...hide }),
    svg('rect', { class: 'qd-frame', x: L, y: T, width: PW, height: PH, ...hide }),
    svg('text', { class: 'axis-unit', x: 4, y: 14, ...hide }, '毛利率下降（點）'),
    svg('text', { class: 'axis-unit', x: L + PW, y: H - 6, 'text-anchor': 'end', ...hide }, `${baseMo}收入`), // 規格疑問 #31 裁定：軸名不帶單位，刻度自己帶「萬／元」
  );
  for (const v of axis.ticks) {
    const x = xs(v);
    chart.append(svg('line', { class: 'qd-grid', x1: x, x2: x, y1: T, y2: T + PH, ...hide }),
      svg('text', { class: 'axis-tick', x, y: T + PH + 16, 'text-anchor': 'middle', ...hide }, tickMoney(v)));
  }
  // 刻度字至少隔 12px：依序放分界 D、0、上下兩端，和已放的太近就不標（0 線本身還在）
  const yTicks = [];
  for (const v of [D, 0, roundHalfAway(Math.min(CAP, hi - pad), 0), roundHalfAway(Math.max(-CAP, lo + pad), 0)]) {
    if (v >= lo && v <= hi && yTicks.every((w) => Math.abs(ys(w) - ys(v)) >= 12)) yTicks.push(v);
  }
  for (const v of yTicks) chart.append(svg('text', { class: 'axis-tick', x: L - 8, y: ys(v) + 4, 'text-anchor': 'end', ...hide }, String(v)));
  chart.append(
    svg('line', { class: 'rk-zero', x1: L, x2: L + PW, y1: y0, y2: y0, ...hide }),
    svg('line', { class: 'rk-split', x1: medX, x2: medX, y1: T, y2: T + PH, ...hide }),
    svg('line', { class: 'rk-split', x1: L, x2: L + PW, y1: yD, y2: yD, ...hide }),
    // 分界線線尾的小字：直線標在框外上緣、橫線標在框外右側（不和角落的象限名稱疊字）
    svg('text', { class: 'qd-split-label', x: medX > L + PW / 2 ? medX - 4 : medX + 4, y: T - 7, 'text-anchor': medX > L + PW / 2 ? 'end' : 'start', ...hide }, `收入中位數 ${wan1(q.medianRevenue)} 萬`),
    svg('text', { class: 'qd-split-label', x: L + PW + 6, y: yD + 4, ...hide }, `下降 ${D} 點`),
    svg('text', { class: 'qd-corner is-bad', x: L + PW - 6, y: T + 16, 'text-anchor': 'end', ...hide }, `${Q.priority.name} · ${c.priority} 家`),
    svg('text', { class: 'qd-corner', x: L + 6, y: T + 16, ...hide }, `${Q.watch.name} · ${c.watch} 家`),
    svg('text', { class: 'qd-corner', x: L + PW - 6, y: T + PH - 8, 'text-anchor': 'end', ...hide }, `${Q.maintain.name} · ${c.maintain} 家`),
    svg('text', { class: 'qd-corner', x: L + 6, y: T + PH - 8, ...hide }, `${Q.monitor.name} · ${c.monitor} 家`),
    // 0 線下方內側的灰字（0 線以下至少留 15% 高度，和底邊的象限名稱不會疊）
    svg('text', { class: 'rk-zero-note', x: L + 6, y: y0 + 14, ...hide }, '0 以下＝毛利率比前期好'),
  );

  // 標名稱：「優先處理」全部＋毛利少賺（影響金額）前 RISK_LABEL_TOP 名
  const labelled = new Set([...pri.map((p) => p.key), ...[...q.plotted].filter((p) => p.drop > 0).sort((a, b) => b.impact - a.impact).slice(0, RISK_LABEL_TOP).map((p) => p.key)]);
  // 名稱標籤：留在泡泡所在的同一區（不跨中位數線、5 點線、0 線）；一定要避開其他名稱、四個角落的象限名稱、0 線下的灰字；不壓泡泡。
  // 擺法見 labelPlace.js：近處不畫引線；近處放不下就在同一區內找離泡泡最近的空位、畫引線；同一區放不下就不標（名稱絕不互疊）
  // 角落象限名稱（12.5px）的字框：getBBox 實測基線上方 12.8、下方 3.45
  const corner = (text, x, y, end) => { const w = labelW(text) * (12.5 / 11); return { x0: end ? x - w : x, x1: end ? x : x + w, y0: y - 13, y1: y + 3.5 }; };
  // 泡泡是 HTML 按鈕，半徑固定是螢幕 px（規格 P7：最大 18px）；名稱和引線畫在 SVG 裡、跟著圖縮放。
  // 所以擺名稱時把泡泡半徑換成圖的座標：k＝720 ÷ 圖實際寬度（px）。圖寬一變就重擺一次，引線才會剛好接到泡泡邊緣。
  const toLabel = [...q.plotted].filter((x) => labelled.has(x.key))
    // 先放「優先處理」的名稱，再依影響金額由大到小（第十七輪補測二：避免優先處理被別人佔位）
    .sort((a, b) => (b.quadrant === 'priority') - (a.quadrant === 'priority') || b.impact - a.impact);
  const hardBoxes = [
    corner(`${Q.priority.name} · ${c.priority} 家`, L + PW - 6, T + 16, true), corner(`${Q.watch.name} · ${c.watch} 家`, L + 6, T + 16, false),
    corner(`${Q.maintain.name} · ${c.maintain} 家`, L + PW - 6, T + PH - 8, true), corner(`${Q.monitor.name} · ${c.monitor} 家`, L + 6, T + PH - 8, false),
    { x0: L + 6, x1: L + 6 + labelW('0 以下＝毛利率比前期好'), y0: y0 + 3, y1: y0 + 18 },
  ];
  const itemsAt = (k) => toLabel.map((p) => ({
    key: p.key, text: `${short6(nameOf(p.key))} ${codeOf(p.key)}`.trim(), cx: xs(p.revenue), cy: ys(p.drop), r: radius(p) * k,
    // 同一區：左右以中位數線分、上下以 5 點線分，5 點線以下再以 0 線分（判斷和象限歸屬同一套：剛好在線上算右邊／上面）
    region: {
      x0: p.revenue >= q.medianRevenue ? medX : L, x1: p.revenue >= q.medianRevenue ? L + PW : medX,
      y0: p.up ? T : p.drop >= 0 ? yD : y0, y1: p.up ? yD : p.drop >= 0 ? y0 : T + PH,
    },
    }));
  const layout = (items, k, width, vert) => placeLabels(items,
    {
      hard: hardBoxes,
      soft: q.plotted.map((p) => ({ cx: xs(p.revenue), cy: ys(p.drop), r: radius(p) * k })), // 泡泡照真正的圓算
      frame: { x0: L + 2, x1: L + PW - 2, y0: T + 2, y1: T + PH - 2 },
      width,
      unit: k, // 每 1 螢幕 px 等於幾個圖座標單位
      ...vert, // 實際字框的上下邊（量得到時）
    });
  const nameLayer = svg('g', { class: 'rk-names', ...hide });
  chart.append(nameLayer);
  const skipNote = el('p', { class: 'chart-note rk-note rk-skip-note', hidden: true });
  let drawnK = null;
  const drawNames = (k) => {
    drawnK = k;
    const items = itemsAt(k);
    // 圖已經在畫面上時，先把每個名稱寫一次、量實際字寬（getComputedTextLength），用實量值擺放：
    // 擺放外框＝實際字框，判斷「引線穿不穿過別的名稱」時用的就是實際畫出來的字和線（補測四）。量不到才用估計值。
    // 上下邊也用實量（getBBox：基線上方／下方），擺放框＝實際字框，「離泡泡 ≥ 6px 才畫引線」就照實際字框判斷（總控 12/5：
    // 原本用估計的上下邊，比實際字高一點點，實際離泡泡 6.4px 的名稱被判成不到 6px、沒畫引線）。
    const measuredW = new Map();
    let vert = {};
    if (chart.isConnected) {
      for (const it of items) {
        const probe = svg('text', { class: 'rk-name', x: 0, y: 0 }, it.text);
        nameLayer.append(probe);
        try {
          const w = probe.getComputedTextLength(); if (w > 0) measuredW.set(it.text, w);
          const bb = probe.getBBox();
          if (bb.height > 0) vert = { asc: Math.max(vert.asc ?? 0, -bb.y), desc: Math.max(vert.desc ?? 0, bb.y + bb.height) }; // 混到備用字型時取最大
        } catch { /* 量不到就用估計值 */ }
        probe.remove();
      }
    }
    const width = (s) => measuredW.get(s) ?? labelW(s);
    const { placed: labels, skipped: unlabeled } = layout(items, k, width, vert);
    const lines = svg('g', {}); const texts = svg('g', {});
    nameLayer.replaceChildren(lines, texts);
    // 先照擺放位置寫字、量實際字寬，再讓字靠泡泡那一邊對齊；實際字框到泡泡邊緣 ≥ 6px 才畫引線（attachLeader）
    for (const lb of labels) {
      const it = items.find((x) => x.key === lb.key);
      const t = svg('text', { class: 'rk-name', x: r2(lb.box.x0 + 1), y: r2(lb.y), 'data-key': lb.key, 'data-lines': String(lb.lines) }, lb.text);
      texts.append(t);
      let tw = 0;
      try { tw = t.getComputedTextLength(); } catch { tw = 0; }
      const fit = attachLeader(lb, it, tw, LEADER_MIN_PX * k);
      t.setAttribute('x', r2(fit.x));
      if (fit.anchor !== 'start') t.setAttribute('text-anchor', fit.anchor);
      if (fit.leader) lines.append(svg('line', { class: 'rk-leader', x1: r2(fit.leader.x1), y1: r2(fit.leader.y1), x2: r2(fit.leader.x2), y2: r2(fit.leader.y2), 'data-key': lb.key }));
    }
    skipNote.textContent = unlabeled.length ? `另有 ${unlabeled.length} 家名稱放不下，請看數字表格。` : '';
    skipNote.hidden = !unlabeled.length;
  };
  drawNames(1); // 還沒放進畫面、量不到寬度時，先當圖寬剛好 720
  if (typeof ResizeObserver !== 'undefined') {
    let pending = false; // 拖拉視窗時一個畫面只重擺一次
    let measured = false;
    new ResizeObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        const w = chart.getBoundingClientRect().width;
        // 第一次放進畫面一定重擺：之前量不到實際字寬
        if (w > 0 && (!measured || Math.abs(W / w - drawnK) > 0.005)) { measured = true; drawNames(W / w); }
      });
    }).observe(chart);
  }

  // 每一點是一個按鈕（滑鼠滑過、Tab 都看得到完整說明；按下捲到熱力圖該家那一列）。
  // v3.0 2-1：沒有逾期的（空心）先畫、有逾期的（實心橘）後畫，實心點不會被空心點蓋住；同類依收入由大到小
  const points = [...q.plotted].sort((a, b) => od.has(a.key) - od.has(b.key) || b.revenue - a.revenue).map((p) => {
    const tip = sentence(p);
    const xPct = xs(p.revenue) / W;
    const side = xPct > 0.6 ? ' tip-left' : xPct < 0.4 ? ' tip-right' : '';
    const clip = p.drop > CAP ? `▲ ${dropTxt(p)}` : p.drop < -CAP ? `▼ ${dropTxt(p)}` : null;
    return el('button', {
      type: 'button', class: `qd-pt rk-pt${od.has(p.key) ? ' is-od' : ''}${side}`, 'data-goto-cust': p.key, 'aria-label': `${tip}按下看逐月毛利率`,
      style: { '--x': `${r2((xs(p.revenue) / W) * 100)}%`, '--y': `${r2((ys(p.drop) / H) * 100)}%`, '--r': `${r2(radius(p))}px` },
    }, clip ? el('span', { class: 'qd-clip rk-clip', 'aria-hidden': 'true' }, clip) : null, el('span', { class: 'qd-tip', 'aria-hidden': 'true' }, `${tip}按下看逐月毛利率`));
  });

  const quadTable = ctx.table(['象限', '特徵', '你要做什麼', { text: '家數', class: 'r' }],
    RISK_QUADRANTS.map((k) => el('tr', {},
      el('th', { scope: 'row', class: `rk-qname rk-qname--${k}` }, Q[k].name),
      el('td', {}, Q[k].feat.replace('{d}', String(D))), el('td', {}, Q[k].todo), el('td', { class: 'r num' }, `${c[k]} 家`))),
    { class: 'tbl--compact rk-quads', caption: '四個象限與你要做什麼' });

  // ---------- v3.0 2-3 右側「毛利少賺多少」排行（窄寬度放到圖的下方；手機在象限小表上面） ----------
  const rank = riskRanking(q, od, codeOf);
  const first = rank[0]?.impact || 1;
  const rankNode = el('div', { class: 'rk-rank' },
    el('p', { class: 'rk-rank-h' }, `毛利少賺多少（前 ${RISK_RANK_TOP} 名）`),
    el('p', { class: 'rk-rank-sub' }, `如果毛利率維持 ${compLabel}合併的水準，這個月會多賺的毛利。`),
    rank.length
      ? el('ol', { class: 'rk-rank-list' }, rank.map((x, i) => el('li', {},
        el('button', {
          type: 'button', class: `rk-rank-row${x.hasOverdue ? ' is-od' : ''}`, 'data-goto-cust': x.key,
          'aria-label': `第 ${i + 1} 名，${who(x.key)}，毛利少賺約 ${fmtMoney(x.impact)} 元${x.quadrant ? `，${Q[x.quadrant].name}` : ''}，${odTxt(x.key)}。按下看逐月毛利率`,
        },
        el('span', { class: 'rk-rank-no num', 'aria-hidden': 'true' }, String(i + 1)),
        el('span', { class: 'rk-rank-who', 'aria-hidden': 'true' }, `${short6(nameOf(x.key))} ${codeOf(x.key)}`.trim(), x.hasOverdue ? el('span', { class: 'rk-rank-od' }, '逾期') : null),
        el('span', { class: 'rk-rank-bar', 'aria-hidden': 'true' }, el('span', { class: 'rk-rank-fill', style: { '--w': `${r2((x.impact / first) * 100)}%` } })),
        el('span', { class: 'rk-rank-amt num', 'aria-hidden': 'true' }, wanOrLess(x.impact))))))
      : el('p', { class: 'rk-rank-none' }, '這個月沒有客戶的毛利率比前期低，沒有少賺的毛利。'));

  return {
    title, eyebrow, pill, tone,
    sub: `越右邊這個月收入越多，越上面毛利率比 ${compLabel}合併掉越多。實心橘點＝到基準日有逾期帳款，空心＝沒有。毛利率掉最多的不一定最該先處理，還要看收入大小；右邊排行是毛利少賺最多的前 ${RISK_RANK_TOP} 家。本月毛利率偏低但沒有掉的客戶，請看下面的毛利異常客戶。${scale(axis.kind)}`,
    body: [
      el('p', { class: 'chart-legend', 'aria-hidden': 'true' },
        el('span', { class: 'lg' }, el('span', { class: 'lg-dot lg-dot--od' }), '到基準日有逾期帳款'),
        el('span', { class: 'lg' }, el('span', { class: 'lg-dot lg-dot--no-od' }), '沒有逾期帳款'),
        el('span', { class: 'lg' }, `單位：下降＝百分點；高於 ${CAP} 或低於 −${CAP} 點的畫在邊上加 ▲／▼`)),
      el('div', { class: 'rk-host' }, el('div', { class: 'rk-layout' },
        el('div', { class: 'rk' }, chart, el('div', { class: 'qd-pts' }, points)),
        rankNode)),
      el('p', { class: 'chart-note' }, `分界：收入中位數 ${wan1(q.medianRevenue)} 萬（畫出來的 ${q.plotted.length} 家）、下降 ${D} 點（同毛利異常的判斷）。`),
      el('p', { class: 'chart-note' }, medianNote(q.plotted.length)),
      excludedLine ? el('p', { class: 'chart-note rk-note' }, excludedLine) : null,
      q.noneDropped ? el('p', { class: 'chart-note rk-note' }, '這個月沒有客戶的毛利率比前期低。') : null,
      skipNote,
      quadTable,
      foldNode,
    ],
  };
}

// ============================================================
// B 各客戶逐月毛利率（熱力圖）：原本的表格加底色（第二節）
// ============================================================
const LEVEL = { up: '改善', stable: '穩定', d1: '輕度下降', d2: '明顯下降', d3: '嚴重下降' };

/**
 * @param {any} ctx { r, codes, table, custLabel, money, pctCell, negNote }
 * @returns {{ sub: string, body: any }}
 */
export function heatBlock(ctx) {
  const { r, codes } = ctx;
  const rows = r.custMonthly.map((c) => {
    const h = heatRow(c.cells);
    const who = `${c.name} ${codes.get(c.key) ?? ''}`.trim();
    const startMo = h.startIndex >= 0 ? monthShort(c.cells[h.startIndex].month) : null;
    return el('tr', { 'data-cust': c.key },
      el('td', { class: 'sticky-col' }, ctx.custLabel(c.name, codes.get(c.key), c.otherNames)),
      el('td', { class: 'r' }, ctx.money(c.periodRevenue)),
      c.cells.map((x, i) => {
        const hv = h.cells[i];
        const mo = monthShort(x.month);
        // 比上月：沿用原本格內小字的數字（6-2），收入為負時照舊加「僅供參考」
        const prevTxt = x.change == null ? '上月不能比較' : `比上月 ${fmtPoints(x.change)} 點${x.changeNegative ? '（僅供參考）' : ''}`;
        let say;
        if (x.state === 'none') say = `${who}，${mo}：無交易。`;
        else if (x.state === 'na') say = `${who}，${mo}：毛利率不適用（收入為 0）。`;
        else if (hv.level === 'na') say = `${who}，${mo}：毛利率 ${fmtPct(x.margin)}，收入為負，僅供參考，不和起點比；${prevTxt}。`;
        // 規格官裁定（07cf56e0）：起點格的上個月可以比較時，接著寫比上月；不能比時維持原句
        else if (hv.isStart) say = `${who}，${mo}：毛利率 ${fmtPct(x.margin)}；這是比較的起點${x.change != null ? `；${prevTxt}` : ''}。`;
        else {
          const v = roundHalfAway(hv.diff, 1);
          const vs = v === 0 ? `和起點 ${startMo}持平` : `比起點 ${startMo}${v > 0 ? '高' : '低'} ${Math.abs(v).toFixed(1)} 點`;
          say = `${who}，${mo}：毛利率 ${fmtPct(x.margin)}；${vs}，${LEVEL[hv.level]}；${prevTxt}。`;
        }
        const shown = x.state === 'none' ? el('span', { class: 'na' }, '無交易')
          : x.state === 'na' ? el('span', { class: 'na' }, '不適用')
            : [hv.level === 'up' ? el('span', { class: 'heat-mark' }, '▲') : null, ctx.pctCell(x.margin)];
        return el('td', { class: `r cell heat heat--${hv.level}${hv.isStart ? ' is-start' : ''}${x.month === r.baseMonth ? ' is-base' : ''}`, title: say },
          el('span', { 'aria-hidden': 'true' }, shown, hv.isStart ? el('span', { class: 'heat-start' }, '起點') : null, ctx.negNote(x.negative)),
          el('span', { class: 'sr-only' }, say));
      }));
  });
  const sw = (cls, mark, text) => el('span', { class: 'lg' }, el('span', { class: `heat-sw ${cls}` }, mark), text);
  return {
    sub: '格子裡是每月毛利率。顏色是和這家客戶第一個有收入的月份（標「起點」）比：越紅掉越多，藍色是變好。順著一列往右看，顏色開始變深的那個月，就是問題開始的月份。滑過格子可以看和上月比。',
    body: [
      el('p', { class: 'chart-legend heat-legend', 'aria-hidden': 'true' },
        sw('heat--up', '▲', '改善（+1 點以上）'), sw('heat--stable', '', '穩定（±1 點內）'),
        sw('heat--d1', '', '輕度下降（−1～−3）'), sw('heat--d2', '', '明顯下降（−3～−7）'), sw('heat--d3', '', '嚴重下降（−7 點以下）'),
        sw('heat--na', '', '灰＝無交易／不適用／收入為負'), el('span', { class: 'lg' }, '單位：點＝百分點')),
      r.months.length < 2 ? el('p', { class: 'chart-note chart-note--lead' }, '只有 1 個月的資料，沒有變化可以比較。') : null,
      ctx.table(['客戶', { text: '期間收入', class: 'r' }, ...r.months.map((m) => ({ text: m, class: `r${m === r.baseMonth ? ' is-base' : ''}` }))], rows,
        { class: 'tbl--matrix tbl--heat', wrapClass: 'scroll-x', caption: '各客戶逐月毛利率（熱力圖）' }),
    ],
  };
}
