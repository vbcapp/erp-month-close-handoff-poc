// ============================================================
// 進階洞察（進階洞察補充規格 v2.8）：月結報表最後 5 張預設收起的圖
// ------------------------------------------------------------
// - 點開標題列才計算、才畫；同一筆紀錄、同一個基準日再打開直接用上次的結果。
// - 改基準日：清掉結果，正開著的那張馬上重算重畫；打開別筆紀錄或重新整理：全部收起。
// - 只在本機畫面，不進交接包（計算在 src/calc/insights.js，交接包程式不引用）。
// - 使用者內容（客戶名稱、品名、業務員）一律用文字節點；SVG 用 createElementNS。
// ============================================================

import { MARGIN_ALERT, LATE_TREND_MONTHS, LATE_TREND_MIN_DAYS } from '../config.js';
import { roundHalfAway, fmtMoney, fmtInt, fmtPct, fmtPoints } from '../calc/util.js';
import { monthsLabel } from '../calc/charts.js';
import { marginBridge, priceSpread, churnAndLate, customerQuadrants, salesReps, quadAxis, NO_REP } from '../calc/insights.js';
import { el, fill } from './dom.js';
import { svg, monthShort } from './charts.js';

const r2 = (x) => Math.round(x * 100) / 100;
const LOW = () => MARGIN_ALERT.lowMarginPct;

const TITLES = [
  '毛利為什麼掉？把前期到本月的毛利率變化，拆成降價、進貨變貴、客戶組合三段',
  '同一個品項，賣給不同客戶的價格差多少？',
  '哪些客戶沒再下單、哪些越付越晚？',
  '哪些客戶量大但不賺錢？客戶健康四象限',
  '各業務員的毛利、賣虧筆數和逾期金額',
];
const COMPUTE = [marginBridge, priceSpread, churnAndLate, customerQuadrants, salesReps];
const DRAW = [drawBridge, drawPrice, drawChurnLate, drawQuadrants, drawReps];
export const INSIGHT_ERROR = '這張圖算不出來。其他報表不受影響；請重新整理後再試一次。';

// 開關與結果只放記憶體：重新整理或換一筆紀錄就全部收起（第二節）
const state = { owner: null, report: null, ctx: null, open: new Set(), cache: new Map(), errors: [] };

/** 技術檢查資訊要列的計算錯誤 */
export const insightErrors = () => state.errors;

// ---------- 共用小工具 ----------
const pts = (p) => `${fmtPoints(p)} 點`;
const price = (v) => `${roundHalfAway(v, 2).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} 元`;
const days = (v) => { const x = roundHalfAway(v, 1); return Number.isInteger(x) ? String(Math.abs(x)) : Math.abs(x).toFixed(1); };
const lateText = (v) => (roundHalfAway(v, 1) < 0 ? `提早 ${days(v)} 天` : `晚 ${days(v)} 天`);
const how = (text) => el('p', { class: 'ins-how' }, el('strong', {}, '怎麼看：'), text);
const todo = (text) => el('p', { class: 'ins-todo' }, el('strong', {}, '你要做什麼：'), text);
const note = (text, cls = '') => el('p', { class: `ins-note${cls ? ` ${cls}` : ''}` }, text);
const unitNote = (text) => el('p', { class: 'ins-unit' }, text);
const legend = (items) => el('p', { class: 'chart-legend', 'aria-hidden': 'true' },
  items.map(([cls, text]) => el('span', { class: 'lg' }, el('span', { class: cls }), text)));

/**
 * 「進階洞察」區塊的內容（5 個標題列＋面板）。
 * @param {any} ctx { s, r, codes, cust, table, fold, money, custLabel, empty, onError }
 */
export function insightList(ctx) {
  if (ctx.s !== state.owner) { state.owner = ctx.s; state.open.clear(); state.cache.clear(); }
  if (ctx.r !== state.report) { state.report = ctx.r; state.cache.clear(); }
  state.ctx = ctx;
  const items = TITLES.map((title, i) => {
    const n = i + 1;
    const panel = el('div', { class: 'ins-panel', id: `ins-panel-${n}`, role: 'region', 'aria-labelledby': `ins-btn-${n}`, hidden: true });
    const btn = el('button', {
      type: 'button', class: 'ins-toggle', id: `ins-btn-${n}`, 'aria-expanded': 'false', 'aria-controls': `ins-panel-${n}`, 'data-ins': String(n),
      onclick: () => toggle(n, btn, panel),
    }, el('span', { class: 'ins-no', 'aria-hidden': 'true' }, String(n)), el('span', { class: 'ins-title' }, title), el('span', { class: 'ins-chev', 'aria-hidden': 'true' }));
    if (state.open.has(n)) openPanel(n, btn, panel);
    return el('div', { class: 'ins-item' }, el('h4', { class: 'ins-h' }, btn), panel);
  });
  return el('div', { class: 'ins-list' }, items);
}

function toggle(n, btn, panel) {
  if (btn.getAttribute('aria-expanded') === 'true') {
    state.open.delete(n);
    btn.setAttribute('aria-expanded', 'false');
    panel.hidden = true;
    panel.replaceChildren(); // 收起時頁面上沒有這張圖的內容
  } else {
    state.open.add(n);
    openPanel(n, btn, panel);
  }
}

function openPanel(n, btn, panel) {
  btn.setAttribute('aria-expanded', 'true');
  panel.hidden = false;
  const ctx = state.ctx;
  try {
    if (!state.cache.has(n)) state.cache.set(n, COMPUTE[n - 1](ctx.s.clean, ctx.r));
    fill(panel, el('div', { class: 'ins-body' }, DRAW[n - 1](state.cache.get(n), ctx, n)));
  } catch (e) {
    state.cache.delete(n);
    const t = new Date();
    state.errors.push(`${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')} 進階洞察第 ${n} 張：${e && e.message ? e.message : String(e)}`);
    fill(panel, el('div', { class: 'ins-body' }, el('p', { class: 'callout callout--warn' }, INSIGHT_ERROR)));
    ctx.onError?.();
  }
}

/** 客戶顯示：名稱＋代號（文字） */
const custText = (ctx, key) => `${ctx.cust(key)?.displayName ?? '（未知客戶）'} ${ctx.codes.get(key) ?? ''}`.trim();
const custNode = (ctx, key) => { const c = ctx.cust(key); return ctx.custLabel(c?.displayName ?? '（未知客戶）', ctx.codes.get(key), c?.otherNames ?? []); };

// ============================================================
// 1 號：毛利為什麼掉（瀑布圖，第三節）
// ============================================================
function drawBridge(b, ctx, n) {
  const comp = monthsLabel(b.compMonths, b.baseMonth);
  const baseM = monthShort(b.baseMonth);
  if (!b.ok && b.reason === 'bothNone') return note(`前期和本月都沒有可計算的毛利率，無法拆解。可以把基準日往後調，讓前 ${b.compMonths.length} 個月和本月都有交易。`, 'is-none');
  if (!b.ok && b.reason === 'compNone') return note(`前 ${b.compMonths.length} 個月沒有可比較的毛利率，無法拆解。可以把基準日往後調，讓前期有交易。`, 'is-none');
  if (!b.ok && b.reason === 'baseNone') return note('本月沒有可計算的毛利率，無法拆解。', 'is-none');

  const tableRows = (rows) => rows.map(([k, v]) => el('tr', {}, el('th', { scope: 'row' }, k), el('td', { class: 'r num' }, v)));
  if (!b.ok) {
    return [
      note('本月退貨大於銷貨，無法拆解。請看下方「看數字表格」。', 'is-none'),
      ctx.fold(`ins-tbl-${n}`, null, ctx.table(['項目', { text: '數值', class: 'r' }], tableRows([
        [`前期（${comp}合併）毛利率`, fmtPct(b.mP)], [`本月（${baseM}）毛利率`, fmtPct(b.mB)], ['總變化', pts(b.total)],
        ['可比較組數', `${b.comparable} 組`], ['可比較部分占本月收入', fmtPct(b.comparableShare)],
        ['本月照前期價格賣的收入（R′）', `${fmtMoney(b.Rp)} 元`]]), { caption: '毛利拆解數字' })),
    ];
  }

  const segName = { mix: '客戶組合', price: b.price > 0 ? '漲價' : '降價', cost: b.cost > 0 ? '進貨變便宜' : '進貨變貴' };
  const segs = [['mix', b.mix], ['price', b.price], ['cost', b.cost]];
  const showSum = segs.reduce((s, [, v]) => s + roundHalfAway(v, 1), 0);
  const roundGap = Math.abs(roundHalfAway(showSum, 1) - roundHalfAway(b.total, 1)) > 0.05;
  const alt = `全公司毛利率從 ${comp}合併 ${fmtPct(b.mP)} 變成 ${baseM} ${fmtPct(b.mB)}，${roundHalfAway(b.total, 1) === 0 ? '持平' : `${b.total < 0 ? '少' : '多'} ${fmtPoints(Math.abs(b.total)).replace('+', '')} 點`}：${segs.map(([k, v]) => `${segName[k]} ${pts(v)}`).join('、')}。`;

  // ---------- 圖 ----------
  const W = 720; const H = 280; const L = 50; const R = 24; const T = 30; const PH = 190;
  const levels = [b.mP * 100, (b.mP * 100) + b.mix, (b.mP * 100) + b.mix + b.price, b.mB * 100];
  let lo = Math.min(0, LOW(), ...levels);
  let hi = Math.max(0, LOW(), ...levels);
  const pad = (hi - lo) * 0.1 || 5; lo -= pad; hi += pad;
  const y = (v) => r2(T + PH - ((v - lo) / (hi - lo)) * PH);
  const slot = (W - L - R) / 5;
  const cx = (i) => r2(L + slot * (i + 0.5));
  const bw = r2(Math.min(70, slot * 0.56));
  const chart = svg('svg', { class: 'chart chart-bridge', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': alt });
  chart.append(
    svg('text', { class: 'axis-unit', x: 4, y: 14, 'aria-hidden': 'true' }, '%'),
    svg('line', { class: 'axis-zero', x1: L - 6, x2: W - R, y1: y(0), y2: y(0), 'aria-hidden': 'true' }),
    svg('text', { class: 'axis-tick', x: L - 10, y: y(0) + 4, 'text-anchor': 'end', 'aria-hidden': 'true' }, '0%'),
    svg('line', { class: 'threshold', x1: L - 6, x2: W - R, y1: y(LOW()), y2: y(LOW()), 'aria-hidden': 'true' }),
    svg('text', { class: 'threshold-label', x: L - 10, y: y(LOW()) + 4, 'text-anchor': 'end', 'aria-hidden': 'true' }, `${LOW()}%`),
  );
  const solid = (i, v, cls, label, name) => {
    const top = Math.max(v, 0); const bot = Math.min(v, 0);
    chart.append(
      svg('rect', { class: `wf-bar ${cls}`, x: r2(cx(i) - bw / 2), y: y(top), width: bw, height: Math.max(1, r2(y(bot) - y(top))), rx: 2 }),
      svg('text', { class: 'wf-val is-strong', x: cx(i), y: y(top) - 8, 'text-anchor': 'middle' }, label),
      svg('text', { class: 'wf-name', x: cx(i), y: T + PH + 24, 'text-anchor': 'middle' }, name),
    );
  };
  solid(0, levels[0], 'wf-start', fmtPct(b.mP), `${comp}`);
  segs.forEach(([k, v], j) => {
    const i = j + 1;
    const from = levels[j]; const to = levels[j] + v;
    const up = v >= 0;
    const top = Math.max(from, to); const bot = Math.min(from, to);
    chart.append(
      svg('line', { class: 'wf-link', x1: r2(cx(i - 1) + bw / 2), x2: r2(cx(i) - bw / 2), y1: y(from), y2: y(from), 'aria-hidden': 'true' }),
      svg('rect', { class: `wf-bar ${up ? 'wf-up' : 'wf-down'}`, x: r2(cx(i) - bw / 2), y: y(top), width: bw, height: Math.max(1.5, r2(y(bot) - y(top))), rx: 2 }),
      svg('text', { class: `wf-val${roundHalfAway(v, 1) > 0 ? ' is-up' : roundHalfAway(v, 1) < 0 ? ' is-down' : ''}`, // 顏色看顯示值，「0.0 點」不上色
         x: cx(i), y: up ? y(top) - 8 : y(bot) + 16, 'text-anchor': 'middle' }, pts(v)),
      svg('text', { class: 'wf-name', x: cx(i), y: T + PH + 24, 'text-anchor': 'middle' }, segName[k]),
    );
  });
  chart.append(svg('line', { class: 'wf-link', x1: r2(cx(3) + bw / 2), x2: r2(cx(4) - bw / 2), y1: y(levels[3]), y2: y(levels[3]), 'aria-hidden': 'true' }));
  solid(4, levels[3], 'wf-end', fmtPct(b.mB), `${baseM}`);
  chart.append(
    svg('text', { class: 'wf-sub', x: cx(0), y: T + PH + 40, 'text-anchor': 'middle', 'aria-hidden': 'true' }, '前期合併'),
    svg('text', { class: 'wf-sub', x: cx(4), y: T + PH + 40, 'text-anchor': 'middle', 'aria-hidden': 'true' }, '本月'),
  );

  // ---------- 影響最大的 ----------
  const drivers = [];
  if (b.priceDrivers.length) {
    drivers.push(el('p', { class: 'ins-sub-h' }, '降價最多'), el('ul', { class: 'ins-drivers' }, b.priceDrivers.map((g) => {
      const chg = (g.priceB / g.pBar - 1) * 100;
      return el('li', {}, `${custText(ctx, g.custKey)} · ${g.itemName ?? g.itemNo}：單價從 ${price(g.pBar)}降到 ${price(g.priceB)}（${fmtPoints(chg)}%），本月少收 ${fmtMoney(-g.effect)} 元`);
    })));
  }
  if (b.costDrivers.length) {
    drivers.push(el('p', { class: 'ins-sub-h' }, '進貨變貴最多'), el('ul', { class: 'ins-drivers' }, b.costDrivers.map((g) =>
      el('li', {}, `${g.itemName ?? g.itemNo}（${custText(ctx, g.custKey)}）：成本從 ${price(g.cBar)}漲到 ${price(g.costUnitB)}，本月多花 ${fmtMoney(g.effect)} 元`))));
  }
  const todos = [b.price < 0 ? '請確認這幾筆降價是否有核准。' : null, b.cost < 0 ? '請確認進貨價是否需要反映到報價。' : null].filter(Boolean);

  return [
    how('最左是前期毛利率，最右是本月。中間三段往下＝把毛利率拉低的原因，往上＝拉高。點＝百分點。'),
    unitNote(`單位：毛利率 %、變化為百分點。前期＝${comp}合併；同一家客戶買同一個品號，才比較價格與成本。`),
    legend([['lg-sq lg-sq--start', `前期（${comp}）`], ['lg-sq lg-sq--down', '往下＝拉低'], ['lg-sq lg-sq--up', '往上＝拉高'], ['lg-sq lg-sq--end', `本月（${baseM}）`], ['lg-dash', `${LOW()}% 偏低門檻`]]),
    chart,
    b.comparable === 0 ? note('本月和前期沒有同一家客戶買同一個品號的紀錄，整段變化都算在客戶組合。') : null,
    roundGap ? note('因為四捨五入，三段相加可能和總變化差 0.1 點。') : null,
    drivers.length ? el('div', { class: 'ins-drivers-wrap' }, el('p', { class: 'ins-sub-h is-main' }, '影響最大的'), drivers) : null,
    todos.length ? todo(todos.join('')) : null,
    ctx.fold(`ins-tbl-${n}`, null, ctx.table(['項目', { text: '數值', class: 'r' }], tableRows([
      [`前期（${comp}合併）毛利率 m_P`, fmtPct(b.mP)],
      ['本月組合、前期價格與成本 m1', fmtPct(b.m1)],
      ['本月價格、前期成本 m2', fmtPct(b.m2)],
      [`本月（${baseM}）毛利率 m_B`, fmtPct(b.mB)],
      ['客戶組合（m1 − m_P）', pts(b.mix)],
      [`${segName.price}（m2 − m1）`, pts(b.price)],
      [`${segName.cost}（m_B − m2）`, pts(b.cost)],
      ['總變化（m_B − m_P）', pts(b.total)],
      ['可比較組數（同客戶 × 同品號）', `${b.comparable} 組`],
      ['可比較部分占本月收入', fmtPct(b.comparableShare)],
    ]), { caption: '毛利拆解數字' })),
  ];
}

// ============================================================
// 2 號：同品項賣價差（第四節）
// ============================================================
function drawPrice(p, ctx, n) {
  const span = monthsLabel(p.months, p.months[p.months.length - 1]);
  // 小修 #18：圖下最多列 5 個，超過寫「…等 N 個，請看數字表格」；表格照列並標「單位不一致」
  const MIXED_MAX = 5;
  const mixedText = (x) => `品號 ${x.itemNo}（${x.units.join('、')}）`;
  const mixed = p.mixedUnits.length
    ? note(`單位不一致，沒有比價：${p.mixedUnits.slice(0, MIXED_MAX).map(mixedText).join('、')}${p.mixedUnits.length > MIXED_MAX ? `…等 ${p.mixedUnits.length} 個，請看數字表格` : ''}`)
    : null;
  const mixedRows = p.mixedUnits.map((x) => el('tr', {},
    el('td', { class: 'mono' }, x.itemNo), el('td', {}, x.itemName ?? ''), el('td', {}, x.units.join('、')),
    el('td', { class: 'r num' }, String(x.customers)), el('td', { class: 'r' }, '—'), el('td', { class: 'r' }, '—'), el('td', { class: 'r' }, '—'),
    el('td', {}, el('span', { class: 'tag tag--muted' }, '單位不一致'))));
  const mixedTable = () => ctx.table(['品號', '品名', '單位', { text: '客戶數', class: 'r' }, { text: '最低價（客戶）', class: 'r' }, { text: '最高價（客戶）', class: 'r' }, { text: '價差', class: 'r' }, '標出'],
    mixedRows, { caption: '單位不一致、沒有比價的品號' });
  if (!p.compared.length) return [note('近 3 個月沒有同一個品號賣給 2 家以上客戶，沒有可以比價的品項。', 'is-none'), mixed, mixedRows.length ? ctx.fold(`ins-tbl-${n}`, null, mixedTable()) : null];

  const gapPct = Math.round(p.alert * 100);
  const maxRatio = Math.max(...p.shown.map((x) => x.max.avg / x.min.avg));
  const span0 = maxRatio - 1;
  const step = span0 <= 1 ? 0.2 : span0 <= 2.5 ? 0.5 : Math.ceil(span0 / 5);
  const axMax = 1 + Math.max(step, Math.ceil((span0 - 1e-9) / step) * step);
  const pos = (ratio) => r2(3 + ((ratio - 1) / (axMax - 1)) * 94);
  const ticks = [];
  for (let t = 1; t <= axMax + 1e-9; t += step) ticks.push(roundHalfAway(t, 2));
  const top = p.shown[0];
  const alt = `近 3 個月有 ${p.compared.length} 個品號賣給 2 家以上客戶，其中 ${p.flagged} 個價差超過 ${gapPct}%。差最多的是品號 ${top.itemNo}，最低 ${price(top.min.avg)}、最高 ${price(top.max.avg)}。`;
  const axis = svg('svg', { class: 'ps-axis', width: '100%', height: 20, role: 'img', 'aria-label': alt },
    ticks.map((t) => svg('text', { class: 'db-tick', x: `${pos(t)}%`, y: 14, 'text-anchor': 'middle', 'aria-hidden': 'true' }, `${t.toFixed(1)} 倍`)));

  const rows = p.shown.map((it) => {
    const unit = it.unit || '';
    const tipLines = it.custs.map((c) => `${custText(ctx, c.custKey)}：平均 ${price(c.avg)}，近 3 個月買 ${fmtInt(c.qty)}${unit ? ` ${unit}` : ''}`);
    const track = svg('svg', { class: 'ps-track', width: '100%', height: '100%', 'aria-hidden': 'true', focusable: 'false' },
      ticks.map((t) => svg('line', { class: 'ps-grid', x1: `${pos(t)}%`, x2: `${pos(t)}%`, y1: 0, y2: '100%' })),
      svg('line', { class: 'db-link', x1: `${pos(1)}%`, x2: `${pos(it.max.avg / it.min.avg)}%`, y1: '50%', y2: '50%' }),
      it.custs.map((c, i) => svg('circle', { class: `ps-dot${it.flagged && i === 0 ? ' is-low' : ''}`, cx: `${pos(c.avg / it.min.avg)}%`, cy: '50%', r: it.flagged && i === 0 ? 6 : 5 },
        svg('title', {}, tipLines[i]))));
    const label = `品號 ${it.itemNo} ${it.itemName ?? ''}：最低 ${price(it.min.avg)}（${custText(ctx, it.min.custKey)}），最高 ${price(it.max.avg)}（${custText(ctx, it.max.custKey)}），差 ${fmtPct(it.gap)}${it.flagged ? `，超過 ${gapPct}%` : ''}。${tipLines.join('；')}`;
    return el('div', { class: `ps-row${it.flagged ? ' is-flagged' : ''}`, tabindex: '0', 'aria-label': label },
      el('span', { class: 'ps-name' }, el('span', { class: 'mono' }, it.itemNo), ' ', el('span', {}, it.itemName ?? '')),
      el('span', { class: 'ps-plot' }, track),
      el('span', { class: 'ps-txt' },
        el('span', {}, `最低 ${price(it.min.avg)} · 最高 ${price(it.max.avg)} · `, el('span', { class: it.flagged ? 'tone-bad' : '' }, `差 ${fmtPct(it.gap)}`)),
        it.flagged ? el('span', { class: 'ps-low' }, `最低：${custText(ctx, it.min.custKey)}`) : null),
      el('span', { class: 'ps-tip', 'aria-hidden': 'true' }, tipLines.map((t) => el('span', {}, t))));
  });

  const detail = p.compared.flatMap((it) => it.custs.map((c) => el('tr', {},
    el('td', { class: 'mono' }, it.itemNo), el('td', {}, custNode(ctx, c.custKey)),
    el('td', { class: 'r num' }, price(c.avg)), el('td', { class: 'r num' }, `${fmtInt(c.qty)}${it.unit ? ` ${it.unit}` : ''}`), el('td', { class: 'r num' }, `${fmtMoney(c.amt)} 元`))));
  return [
    how('每一排是一個品號，每一點是一家客戶的平均售價；越往右賣越貴。紅點是賣得最便宜的那家。'),
    unitNote(`期間：${span}（近 3 個月）。平均售價＝未稅金額合計 ÷ 數量合計；退貨與折讓不算。橫軸＝該客戶售價是最便宜那家的幾倍。`),
    legend([['lg-dot lg-dot--cool', '一家客戶'], ['lg-dot lg-dot--bad', `最便宜那家（價差 ≥ ${gapPct}% 的品號）`]]),
    el('div', { class: 'ps' }, el('div', { class: 'ps-head' }, el('span', {}), el('span', { class: 'ps-plot' }, axis), el('span', {})), el('div', { class: 'ps-rows' }, rows)),
    p.moreFlagged ? note(`還有 ${p.moreFlagged} 個品號價差超過 ${gapPct}%，請看數字表格。`) : null,
    mixed,
    p.flagged ? todo('請確認最便宜的那家是不是有核准的特價。') : null,
    ctx.fold(`ins-tbl-${n}`, null, [
      ctx.table(['品號', '品名', '單位', { text: '客戶數', class: 'r' }, { text: '最低價（客戶）', class: 'r' }, { text: '最高價（客戶）', class: 'r' }, { text: '價差', class: 'r' }, '標出'],
        p.compared.map((it) => el('tr', {},
          el('td', { class: 'mono' }, it.itemNo), el('td', {}, it.itemName ?? ''), el('td', {}, it.unit || '—'),
          el('td', { class: 'r num' }, String(it.custs.length)),
          el('td', { class: 'r' }, el('span', { class: 'num' }, price(it.min.avg)), el('span', { class: 'cell-sub' }, custText(ctx, it.min.custKey))),
          el('td', { class: 'r' }, el('span', { class: 'num' }, price(it.max.avg)), el('span', { class: 'cell-sub' }, custText(ctx, it.max.custKey))),
          el('td', { class: 'r num' }, fmtPct(it.gap)), el('td', {}, it.flagged ? el('span', { class: 'tag tag--bad' }, `≥ ${gapPct}%`) : '—'))).concat(mixedRows), { caption: '同品項賣價差' }),
      el('p', { class: 'tbl-fold-note' }, '每家客戶的平均實收單價與數量'),
      ctx.table(['品號', '客戶', { text: '平均實收單價', class: 'r' }, { text: '數量', class: 'r' }, { text: '未稅金額', class: 'r' }], detail, { caption: '每家客戶的平均實收單價' }),
    ]),
  ];
}

// ============================================================
// 3 號：流失與晚付預警（第五節）
// ============================================================
function lateSpark(months, series, label) {
  const W = 132; const H = 34; const pad = 5;
  const byM = new Map(series.map((p) => [p.month, p]));
  const vals = months.map((m) => byM.get(m) ?? null);
  const nums = vals.filter(Boolean).map((p) => p.avg);
  const node = svg('svg', { class: 'spark late-spark', viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': label });
  if (!nums.length) return node;
  const lo = Math.min(0, ...nums); const hi = Math.max(0, ...nums);
  const x = (i) => r2(pad + (i * (W - pad * 2)) / (months.length - 1));
  const y = (v) => r2(hi === lo ? H / 2 : H - pad - ((v - lo) / (hi - lo)) * (H - pad * 2));
  node.append(svg('line', { class: 'late-zero', x1: pad, x2: W - pad, y1: y(0), y2: y(0), 'aria-hidden': 'true' }));
  let seg = [];
  const flush = () => { if (seg.length > 1) node.append(svg('polyline', { class: 'spark-line', points: seg.join(' ') })); seg = []; };
  vals.forEach((p, i) => { if (!p) flush(); else seg.push(`${x(i)},${y(p.avg)}`); });
  flush();
  const lastIdx = vals.reduce((k, p, i) => (p ? i : k), -1);
  vals.forEach((p, i) => {
    if (!p) return;
    node.append(svg('circle', { class: `late-dot${p.unpaid ? ' is-hollow' : ''}${i === lastIdx ? ' is-last' : ''}`, cx: x(i), cy: y(p.avg), r: i === lastIdx ? 3.5 : 2.5 }));
  });
  return node;
}

function drawChurnLate(x, ctx, n) {
  const cd = x.closingDate;
  const seriesText = (months, series) => {
    const byM = new Map(series.map((p) => [p.month, p]));
    return months.map((m) => { const p = byM.get(m); return p ? `${monthShort(m)}到期 ${lateText(p.avg)}${p.unpaid ? '（含未收）' : ''}` : `${monthShort(m)}沒有到期的帳`; }).join('、');
  };

  // ---------- 上：沒再下單 ----------
  const churnBody = x.churned.length
    ? [
      x.partialMonth ? note(`本月只算到 ${cd.slice(5, 7)}/${cd.slice(8)}，月底前才會下單的客戶也會列在這裡。`) : null,
      ctx.table(['客戶', { text: '前期收入', class: 'r' }, { text: '前期訂單數', class: 'r' }, { text: '最後一次下單', class: 'r' }, { text: '目前逾期', class: 'r' }],
        x.churned.map((c) => el('tr', { class: 'is-clickable', tabindex: '0', 'data-goto-cust': c.key, title: '看這家客戶的逐月毛利率' },
          el('td', {}, custNode(ctx, c.key)), el('td', { class: 'r' }, ctx.money(c.prevRevenue), ' 元'),
          el('td', { class: 'r num' }, `${c.prevOrders} 張`), el('td', { class: 'r mono' }, c.lastOrderDate || '—'),
          el('td', { class: 'r' }, c.overdue == null ? '—' : [ctx.money(c.overdue), ' 元']))), { caption: '前期有下單、本月沒下單的客戶' }),
      todo('請業務確認這幾家是轉單、停單，還是只是下單時間晚。'),
    ]
    : note('前期有下單的客戶，本月都有再下單。', 'is-none');

  // ---------- 下：越付越晚 ----------
  const L = x.late;
  const months = L.chartMonths;
  const f = L.flagged;
  const first = x.churned[0];
  const alt = `前期有下單、本月沒下單的客戶 ${x.churned.length} 家${first ? `，前期收入最多的是 ${custText(ctx, first.key)}` : ''}。越付越晚的客戶 ${f.length} 家${f[0] ? `：${custText(ctx, f[0].key)} ${monthShort(f[0].first.month)}到期的帳平均${lateText(f[0].first.avg)}付，${monthShort(f[0].last.month)}${lateText(f[0].last.avg)}` : ''}。`;
  const lateRow = (name, series, extra, key) => el('div', { class: `late-row${key ? '' : ' is-company'}` },
    el('span', { class: 'late-name' }, name),
    el('span', { class: 'late-plot' }, lateSpark(months, series, key ? `${custText(ctx, key)}：${seriesText(months, series)}` : alt)),
    extra);
  const companyLatest = L.company[L.company.length - 1];
  const lateBody = [
    lateRow('全公司（參考）', L.company, el('span', { class: 'late-txt' }, companyLatest ? `最近：${lateText(companyLatest.avg)}` : '沒有可算的帳'), null),
    f.length
      ? f.map((c) => lateRow(custNode(ctx, c.key), c.series, el('span', { class: 'late-txt' },
        el('span', { class: 'tone-bad' }, `最近：${lateText(c.last.avg)}`),
        el('span', {}, `比 ${c.monthsApart} 個月前晚 ${days(c.diff)} 天`)), c.key))
      : note('沒有客戶越付越晚。', 'is-none'),
    f.length && L.others ? note(`其他 ${L.others} 家有到期帳的客戶沒有越付越晚。`) : null,
    f.length ? todo('這幾家付款越來越慢，請在下次出貨前先確認收款狀況。') : null,
  ];

  const tblRows = L.customers.flatMap((c) => c.series.map((p) => el('tr', { class: c.flagged ? 'is-flagged' : null },
    el('td', {}, custNode(ctx, c.key)), el('td', { class: 'mono' }, p.month), el('td', { class: 'r num' }, `${roundHalfAway(p.avg, 1).toFixed(1)} 天`),
    el('td', { class: 'r num' }, `${p.rows} 筆`), el('td', { class: 'r' }, ctx.money(p.amount), ' 元'), el('td', {}, p.unpaid ? '含未收' : '—'))));
  return [
    how('晚付天數＝收款日期減帳款到期日，依金額加權平均；負數是提早付。還沒收款的帳算到基準日。'),
    el('h5', { class: 'ins-sub-h is-main' }, '沒再下單的客戶'),
    el('p', { class: 'ins-unit' }, '前期有下單、本月沒有下單（只有退貨或折讓也算沒下單）。按一列看這家客戶的逐月毛利率。'),
    churnBody,
    el('h5', { class: 'ins-sub-h is-main' }, '越付越晚的客戶'),
    unitNote(`單位：天。依帳款到期月份分組，畫 ${monthShort(months[0])}～${monthShort(months[months.length - 1])}。最近 ${LATE_TREND_MONTHS} 個有資料的到期月逐月變晚、而且多 ${LATE_TREND_MIN_DAYS} 天以上才列出。`),
    legend([['lg-dot lg-dot--ink', '每月到期的帳平均晚幾天'], ['lg-dot lg-dot--hollow', '空心＝含未收帳款，實際只會更晚']]),
    el('div', { class: 'late' }, lateBody),
    ctx.fold(`ins-tbl-${n}`, '每家客戶每個到期月的平均晚付天數（依金額加權）',
      ctx.table(['客戶', '到期月', { text: '平均晚付', class: 'r' }, { text: '筆數', class: 'r' }, { text: '金額', class: 'r' }, '含未收'], tblRows, { caption: '每家客戶每個到期月的平均晚付天數' })),
  ];
}

// ============================================================
// 4 號：客戶健康四象限（第六節）
// ============================================================
const Q_NAME = { TR: '大又賺錢的主力客戶', BR: '量大但不賺錢', TL: '量小但賺錢', BL: '量小又不賺錢' };
const Q_TODO = { TR: '維持關係，優先保住', BR: '檢討報價或折扣，重談價格', TL: '可以多推，看能不能加大訂單', BL: '檢討是否值得繼續花服務成本' };
// 刻度金額：1 萬以上寫「N 萬」（不是整萬時留 1 位小數，例如 1.2 萬），以下照寫金額（小修 #23）
/** 中位數的白話說明（本人指示 2026-12-04：「不然一般人不知道什麼是中位數」）；N＝實際畫進圖的家數。4 號與 v2.9 客戶獲利風險共用 */
export const medianNote = (n) => `中位數＝把這 ${n} 家客戶依收入由小到大排好，排在正中間那一家的收入（家數是偶數時，取中間兩家的平均）。一半客戶收入比它高、一半比它低。`;
export const tickMoney = (v) => {
  if (v < 10000) return `${fmtInt(v)} 元`;
  const w = roundHalfAway(v / 10000, 1);
  return `${Number.isInteger(w) ? fmtInt(w) : w.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} 萬`;
};

function drawQuadrants(q, ctx, n) {
  const excludedNote = q.excluded.length
    ? note(`${q.excluded.length} 家近 3 個月收入不是正數，沒有畫：${q.excluded.map((c) => custText(ctx, c.key)).join('、')}`)
    : null;
  const tableNode = ctx.table(['客戶', { text: '近 3 個月收入', class: 'r' }, { text: '毛利率', class: 'r' }, { text: '逾期金額', class: 'r' }, '象限'],
    [...q.plotted, ...q.excluded].map((c) => el('tr', {},
      el('td', {}, custNode(ctx, c.key)), el('td', { class: 'r' }, ctx.money(c.revenue), ' 元'),
      el('td', { class: 'r num' }, c.margin == null ? '不適用' : fmtPct(c.margin)), el('td', { class: 'r' }, ctx.money(c.overdue), ' 元'),
      el('td', {}, c.quadrant ? Q_NAME[c.quadrant] : c.revenue <= 0 ? '沒有畫（收入不是正數）' : q.reason === 'tooFew' ? '少於 4 家，沒有分象限' : '全公司毛利率算不出來，沒有分象限'))), { caption: '客戶健康四象限' });
  if (!q.ok) {
    return [note(q.reason === 'tooFew' ? '近 3 個月有收入的客戶少於 4 家，分象限沒有意義，請看數字表格。' : '全公司近 3 個月收入不是正數，沒有可比較的毛利率，請看數字表格。', 'is-none'),
      excludedNote, ctx.fold(`ins-tbl-${n}`, null, tableNode)];
  }
  const W = 720; const H = 380; const L = 58; const R = 24; const T = 26; const B = 46;
  const PW = W - L - R; const PH = H - T - B;
  const revs = q.plotted.map((c) => c.revenue);
  const axis = quadAxis(Math.min(...revs), Math.max(...revs));
  const { lo, hi } = axis;
  const xs = (v) => r2(L + ((Math.log10(v) - lo) / (hi - lo)) * PW);
  const FLOOR = -50;
  const ms = q.plotted.map((c) => c.margin * 100);
  let mlo = Math.max(FLOOR, Math.min(...ms, q.companyMargin * 100, 0));
  let mhi = Math.max(...ms, q.companyMargin * 100, 0);
  const pad = (mhi - mlo) * 0.1 || 5; mlo -= pad; mhi += pad;
  const ys = (v) => r2(T + PH - ((Math.max(v, FLOOR) - mlo) / (mhi - mlo)) * PH);
  const maxOd = Math.max(0, ...q.plotted.map((c) => c.overdue));
  const radius = (od) => (od > 0 ? Math.max(4, 18 * Math.sqrt(od / maxOd)) : 4);

  const counts = q.counts;
  const qList = (k) => q.plotted.filter((c) => c.quadrant === k).map((c) => custText(ctx, c.key));
  const alt = `近 3 個月 ${q.plotted.length} 家客戶：大又賺錢 ${counts.TR} 家、量大但不賺錢 ${counts.BR} 家${counts.BR ? `（${qList('BR').join('、')}）` : ''}、量小但賺錢 ${counts.TL} 家、量小又不賺錢 ${counts.BL} 家。`;
  const chart = svg('svg', { class: 'chart chart-quad', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `${alt}${medianNote(q.plotted.length)}` });
  const medX = xs(q.medianRevenue); const cmY = ys(q.companyMargin * 100);
  chart.append(
    svg('rect', { class: 'qd-frame', x: L, y: T, width: PW, height: PH }),
    svg('text', { class: 'axis-unit', x: 4, y: 14, 'aria-hidden': 'true' }, '毛利率 %'),
    svg('text', { class: 'axis-unit', x: W - R, y: H - 6, 'text-anchor': 'end', 'aria-hidden': 'true' }, '近 3 個月收入（對數刻度）'),
  );
  for (const v of axis.ticks) {
    const x = xs(v);
    chart.append(svg('line', { class: 'qd-grid', x1: x, x2: x, y1: T, y2: T + PH, 'aria-hidden': 'true' }),
      svg('text', { class: 'axis-tick', x, y: T + PH + 16, 'text-anchor': 'middle', 'aria-hidden': 'true' }, tickMoney(v)));
  }
  const yTicks = [...new Set([0, roundHalfAway(mlo + pad, 0), roundHalfAway(mhi - pad, 0)])].filter((v) => v >= mlo && v <= mhi);
  for (const v of yTicks) chart.append(svg('text', { class: 'axis-tick', x: L - 8, y: ys(v) + 4, 'text-anchor': 'end', 'aria-hidden': 'true' }, `${v}%`));
  chart.append(
    svg('line', { class: 'qd-split', x1: medX, x2: medX, y1: T, y2: T + PH }),
    svg('line', { class: 'qd-split', x1: L, x2: L + PW, y1: cmY, y2: cmY }),
    // 中位數標在框外上緣，避免和四個角落的象限名稱疊字
    svg('text', { class: 'qd-split-label', x: medX > L + PW / 2 ? medX - 4 : medX + 4, y: T - 7, 'text-anchor': medX > L + PW / 2 ? 'end' : 'start' }, `中位數 ${tickMoney(q.medianRevenue)}`),
    svg('text', { class: 'qd-split-label', x: L + 4, y: cmY - 5 }, `全公司 ${fmtPct(q.companyMargin)}`),
    svg('text', { class: 'qd-corner', x: L + PW - 6, y: T + 16, 'text-anchor': 'end' }, `${Q_NAME.TR} · ${counts.TR} 家`),
    svg('text', { class: 'qd-corner is-bad', x: L + PW - 6, y: T + PH - 8, 'text-anchor': 'end' }, `${Q_NAME.BR} · ${counts.BR} 家`),
    svg('text', { class: 'qd-corner', x: L + 6, y: T + 16 }, `${Q_NAME.TL} · ${counts.TL} 家`),
    svg('text', { class: 'qd-corner', x: L + 6, y: T + PH - 8 }, `${Q_NAME.BL} · ${counts.BL} 家`),
  );
  // 圓點用 HTML 按鈕疊在圖上（才能用鍵盤按），位置用百分比
  const points = q.plotted.map((c) => {
    const tip = `${custText(ctx, c.key)}：近 3 個月收入 ${fmtMoney(c.revenue)} 元、毛利率 ${fmtPct(c.margin)}、逾期 ${fmtMoney(c.overdue)} 元`;
    const clip = c.margin * 100 < FLOOR;
    const xPct = xs(c.revenue) / W;
    // 提示框靠哪邊：點在右半往左展開、左半往右展開，避免超出畫面
    const side = xPct > 0.6 ? ' tip-left' : xPct < 0.4 ? ' tip-right' : '';
    return el('button', {
      type: 'button', class: `qd-pt${c.overdue > 0 ? ' has-od' : ''}${clip ? ' is-clip' : ''}${side}`, 'data-goto-cust': c.key, 'aria-label': `${tip}。${Q_NAME[c.quadrant]}。看這家客戶的逐月毛利率`,
      style: { '--x': `${r2((xs(c.revenue) / W) * 100)}%`, '--y': `${r2((ys(c.margin * 100) / H) * 100)}%`, '--r': `${r2(radius(c.overdue))}px` },
    }, clip ? el('span', { class: 'qd-clip', 'aria-hidden': 'true' }, `▼ ${fmtPct(c.margin)}`) : null, el('span', { class: 'qd-tip', 'aria-hidden': 'true' }, tip));
  });
  return [
    how(`越右邊收入越多、越上面越賺錢；圓越大，逾期沒收的錢越多。直線是收入的中位數，橫線是全公司毛利率。${axis.kind === 'decade' ? '橫軸越往右收入越多，每一大格是 10 倍。' : '橫軸越往右收入越多，用對數刻度：同樣的距離代表同樣的倍數。'}`),
    unitNote(`期間：${monthsLabel(q.months, q.months[q.months.length - 1])}（近 3 個月）。收入單位元；毛利率 %；低於 −50% 的點畫在底邊加 ▼。按圓點看這家客戶的逐月毛利率。`),
    legend([['lg-dot lg-dot--warn', '有逾期（越大越多）'], ['lg-dot lg-dot--cool-hollow', '沒有逾期']]),
    el('div', { class: 'qd' }, chart, el('div', { class: 'qd-pts' }, points)),
    note(medianNote(q.plotted.length)),
    q.bigLoss.length ? el('div', { class: 'ins-drivers-wrap' },
      el('p', { class: 'ins-sub-h is-main' }, `${Q_NAME.BR}（${q.bigLoss.length} 家，依收入）`),
      el('ul', { class: 'ins-drivers' }, q.bigLoss.map((c) => el('li', {}, `${custText(ctx, c.key)}：收入 ${fmtMoney(c.revenue)} 元、毛利率 ${fmtPct(c.margin)}`))),
      todo(`${Q_TODO.BR}。`)) : null,
    el('ul', { class: 'qd-todo' }, ['TR', 'TL', 'BL'].filter((k) => counts[k]).map((k) => el('li', {}, el('strong', {}, `${Q_NAME[k]}：`), `${Q_TODO[k]}。`))),
    excludedNote,
    ctx.fold(`ins-tbl-${n}`, medianNote(q.plotted.length), tableNode, window.matchMedia('(max-width: 479px)').matches), // 手機窄畫面不畫圖，表格直接展開
  ];
}

// ============================================================
// 5 號：業務員視角（第七節）
// ============================================================
function drawReps(s, ctx, n) {
  const low = LOW();
  const rows = s.rows;
  if (!rows.length) return note('本月沒有任何交易，也沒有低於成本或逾期的帳，沒有可以比較的業務員。', 'is-none');
  const maxM = Math.max(low * 1.5, ...rows.map((x) => (x.margin ?? 0) * 100));
  const maxBelow = Math.max(1, ...rows.map((x) => x.below));
  const maxOd = Math.max(1, ...rows.map((x) => x.overdue));
  const pct = (v, max) => `${r2(Math.max(0, Math.min(100, (v / max) * 100)))}%`;
  const minRow = rows.filter((x) => x.margin != null).reduce((m, x) => (!m || x.margin < m.margin ? x : m), null);
  const belowRow = rows.reduce((m, x) => (!m || x.below > m.below ? x : m), null);
  const odRow = rows.reduce((m, x) => (!m || x.overdue > m.overdue ? x : m), null);
  const alt = `${rows.length} 位業務員。${minRow ? `本月毛利率最低的是 ${minRow.name}（${fmtPct(minRow.margin)}）` : '本月沒有可計算的毛利率'}；${belowRow.below ? `低於成本最多的是 ${belowRow.name}（${belowRow.below} 筆）` : '沒有低於成本的明細'}；${odRow.overdue ? `逾期最多的是 ${odRow.name}（${fmtMoney(odRow.overdue)} 元）` : '沒有逾期'}。`;

  // 不把整張包成一個 role="img"（規格第零節，小修 #24）：摘要句放在欄位標題那一列，
  // 每位業務員一列可以用 Tab 到達，可讀名稱自帶完整說明（同 2 號每一排、4 號每個點）
  const grid = el('div', { class: 'rep' },
    el('div', { class: 'rep-head', role: 'img', 'aria-label': alt },
      el('span', { 'aria-hidden': 'true' }, '業務員'), el('span', { 'aria-hidden': 'true' }, '本月毛利率（%）'), el('span', { 'aria-hidden': 'true' }, '低於成本（筆）'), el('span', { 'aria-hidden': 'true' }, '逾期金額（元）')),
    rows.map((x) => {
      const m = x.margin == null ? null : x.margin * 100;
      const isLow = m != null && m < low;
      const label = `${x.name}：負責 ${x.customers} 家客戶，本月收入 ${fmtMoney(x.revenue)} 元，本月毛利率${m == null ? '不適用' : ` ${fmtPct(x.margin)}`}，${x.change == null ? '比前期無法比較' : `比前期 ${pts(x.change)}`}，低於成本 ${x.below} 筆，逾期 ${fmtMoney(x.overdue)} 元。`;
      return el('div', { class: 'rep-row', tabindex: '0', 'aria-label': label },
        el('span', { class: 'rep-who' }, el('span', { class: `rep-name${x.name === NO_REP ? ' is-muted' : ''}` }, x.name),
          el('span', { class: 'rep-meta' }, `${x.customers} 家客戶 · 本月 ${fmtMoney(x.revenue)} 元`)),
        el('span', { class: 'rep-col' },
          el('span', { class: 'rep-bar' }, el('span', { class: `rep-fill${isLow ? ' is-low' : ''}`, style: { '--s': m == null ? '0%' : pct(m, maxM) } }),
            el('span', { class: 'rep-line', style: { '--s': pct(low, maxM) } })),
          el('span', { class: 'rep-val' }, el('span', { class: isLow ? 'tone-bad' : '' }, m == null ? '不適用' : fmtPct(x.margin)),
            el('span', { class: `rep-chg${x.change != null && roundHalfAway(x.change, 1) <= -MARGIN_ALERT.dropPoints ? ' tone-bad' : ''}` }, x.change == null ? '比前期 —' : `比前期 ${pts(x.change)}`))),
        el('span', { class: 'rep-col' }, el('span', { class: 'rep-bar' }, el('span', { class: 'rep-fill is-ink', style: { '--s': pct(x.below, maxBelow) } })), el('span', { class: 'rep-val' }, `${x.below} 筆`)),
        el('span', { class: 'rep-col' }, el('span', { class: 'rep-bar' }, el('span', { class: 'rep-fill is-warn', style: { '--s': pct(x.overdue, maxOd) } })), el('span', { class: 'rep-val' }, `${fmtMoney(x.overdue)} 元`)));
    }));

  const tbl = ctx.table(['業務員', { text: '負責客戶數', class: 'r' }, { text: '本月收入', class: 'r' }, { text: '本月毛利率', class: 'r' }, { text: '比前期', class: 'r' }, { text: '低於成本筆數', class: 'r' }, { text: '逾期金額', class: 'r' }],
    rows.map((x) => el('tr', {}, el('th', { scope: 'row' }, x.name), el('td', { class: 'r num' }, `${x.customers} 家`), el('td', { class: 'r' }, ctx.money(x.revenue), ' 元'),
      el('td', { class: 'r num' }, x.margin == null ? '不適用' : fmtPct(x.margin)), el('td', { class: 'r num' }, x.change == null ? '—' : pts(x.change)),
      el('td', { class: 'r num' }, `${x.below} 筆`), el('td', { class: 'r' }, ctx.money(x.overdue), ' 元'))),
    { caption: '業務員視角', foot: el('tr', {}, el('th', { scope: 'row' }, '合計'), el('td', {}), el('td', { class: 'r' }, ctx.money(s.check.revenue), ' 元'), el('td', {}), el('td', {}),
      el('td', { class: 'r num' }, `${s.check.below} 筆`), el('td', { class: 'r' }, ctx.money(s.check.overdue), ' 元')) });
  return [
    how('每一列是一位業務員。毛利率依他經手的訂單計算；逾期金額是他經手、到基準日還沒收的帳。'),
    unitNote(`依每一列訂單上填的業務員加總，所以各業務員加起來等於全公司。毛利率紅色虛線＝${low}%；低於成本筆數是整個期間。`),
    grid,
    s.single ? note('這份檔案只有 1 位業務員，沒有比較對象。') : null,
    s.attention.length ? todo(`請和這位業務員確認報價與折扣：${s.attention.join('、')}。`) : null,
    ctx.fold(`ins-tbl-${n}`, null, tbl),
  ];
}

/** 給測試：5 個標題列的文字 */
export const INSIGHT_TITLES = TITLES;
