// ============================================================
// 月結報表的圖（月結報表圖表改版規格 v2.7；全公司逐月改成 v3.0 兩張圖改版規格第一節）
// ------------------------------------------------------------
// 一律用 createElementNS 產生 SVG，不接外部圖表套件。
// 使用者內容（客戶名稱、品名）只用 textContent 放進去，不用 innerHTML、不拼字串。
// 位置與大小用 SVG 屬性；顏色用 CSS 變數（theme.css），程式裡不寫死顏色。
// ============================================================

import { MARGIN_ALERT } from '../config.js';
import { roundHalfAway, fmtMoney, fmtPct, fmtPoints } from '../calc/util.js';
import { monthOverMonth, momText, belowAverage, wanText, lossText } from '../calc/charts.js';
import { el } from './dom.js';
import { placeProfitLabels } from './labelPlace.js';

const NS = 'http://www.w3.org/2000/svg';

/** 建立 SVG 元素。attrs 照字面 setAttribute；children 字串一律當文字。 */
export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.setAttribute('class', v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

const r2 = (x) => Math.round(x * 100) / 100;

/** 'YYYY-MM' → '11 月' */
export const monthShort = (m) => `${Number(m.slice(5, 7))} 月`;

/** 收入 → 萬元，小數 1 位（四捨五入同計算規格第八節）；負號和 fmtMoney 一樣用「-」，全頁一致 */
export function fmtWan(revenue) {
  return roundHalfAway(revenue / 10000, 1).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}

/** 毛利率 % 文字：和表格同一個格式函式 */
const pctText = (ratio) => fmtPct(ratio) ?? '';

// ------------------------------------------------------------
// v3.0 第一節 全公司逐月概況：一張「毛利＋成本」堆疊長條（取代收入直條＋毛利率折線）
// ------------------------------------------------------------
// - 長條總高＝收入；下段＝毛利（深色）、上段＝成本（淺色，加 1px 外框）；基準月兩段都加深。
// - 毛利 < 0：0 線以上整段成本色（高＝收入），0 線以下紅色虧損段；收入 < 0：不分段，0 線以下灰色斜線紋。
// - viewBox 寬度＝圖的實際寬度（1 單位＝1px），圖寬一變就重畫：「段高 ≥ 18px」「離長條 3px」都是真的 px。
// ------------------------------------------------------------
const MS_TOP = 36;   // 柱頂上方留兩行字（收入、放不下時的「毛利 x」）
const MS_PLOT = 176; // 正負兩邊合起來的高度
const MS_L = 44;
const MS_R = 12;
const LABEL_H = 14;

/** 量字寬：圖已經在畫面上時用實際字型量（getComputedTextLength），量不到用估計值 */
function measurer(host) {
  return (text, cls) => {
    if (host.isConnected) {
      const t = svg('text', { class: cls, x: -999, y: -999 }, text);
      host.append(t);
      let w = 0;
      try { w = t.getComputedTextLength(); } catch { w = 0; }
      t.remove();
      if (w > 0) return w;
    }
    return Array.from(text).reduce((s, ch) => s + (ch.codePointAt(0) >= 0x2000 ? 11.5 : 6.8), 0);
  };
}

/**
 * @param {any[]} rows companyMonthly（最多 MONTHLY_CHART_MAX 個月）
 * @param {{ baseMonth: string, describedBy: string, label: string, avg: number|null, avgText: string, avgLegend: string, monthName: (m: string) => string }} o
 *   avg：期間平均毛利率（和毛利率卡「期間平均」同一個值，null＝不適用）；avgText：滑過說明裡的「21.2%」；avgLegend：圖例那一項
 */
export function monthlyStack(rows, o) {
  const mom = monthOverMonth(rows);
  const hasLoss = rows.some((m) => m.rows && m.revenue >= 0 && m.profit < 0);
  const hasNegRev = rows.some((m) => m.rows && m.revenue < 0);
  const chart = svg('svg', { class: 'chart chart-stack', role: 'img', 'aria-label': o.label, 'aria-describedby': o.describedBy });
  const sw = (cls) => el('span', { class: `lg-sw ${cls}`, 'aria-hidden': 'true' });
  const legend = el('p', { class: 'chart-legend ms-legend' },
    el('span', { class: 'lg' }, sw('lg-sw--profit'), '毛利'),
    el('span', { class: 'lg' }, sw('lg-sw--cost'), '成本（基準月顏色較深）'),
    hasLoss ? el('span', { class: 'lg' }, sw('lg-sw--loss'), '虧損（成本比收入高）') : null,
    hasNegRev ? el('span', { class: 'lg' }, sw('lg-sw--negrev'), '收入為負') : null,
    el('span', { class: 'lg lg-avg' }, o.avgLegend),
    o.avg != null ? el('span', { class: 'lg' }, el('span', { class: 'lg-low' }, '紅字'), '＝毛利率低於期間平均') : null,
    el('span', { class: 'lg' }, '▼▲＝比上月（點）'));
  const wrap = el('div', { class: 'monthly-stack' }, legend, chart);
  const measure = measurer(chart);

  const draw = (W) => {
    const n = rows.length;
    const slot = (W - MS_L - MS_R) / n;
    const cx = (i) => MS_L + slot * (i + 0.5);
    const barW = r2(Math.max(8, Math.min(46, slot * 0.56)));
    // 正的高度（收入）與 0 線下的長度（虧損、負收入），同一個比例尺
    const up = rows.map((m) => (m.rows && m.revenue > 0 ? Math.max(m.revenue, m.profit) : 0));
    const down = rows.map((m) => {
      if (!m.rows) return 0;
      if (m.revenue < 0) return -m.revenue;
      return m.profit < 0 ? -m.profit : 0;
    });
    const vmax = Math.max(0, ...up); const vneg = Math.max(0, ...down);
    const scale = vmax + vneg > 0 ? MS_PLOT / (vmax + vneg) : 0;
    const y0 = r2(MS_TOP + vmax * scale);
    const plotBot = r2(y0 + vneg * scale + (vneg > 0 ? 18 : 0));
    const AX = plotBot + 16;
    // 比上月的字放不放得下：最長的那句比柱寬（slot）寬，就全部縮成「▼1.2」
    const momFull = mom.map((mm) => momText(mm));
    const compact = momFull.some((t) => t && measure(t, 'ms-mom') > slot - 4);
    // 縮短版加了「（參考）」還是比柱寬寬時，「（參考）」換到下一行（總控 12/5：縮短版也要看得到僅供參考）
    const refSplit = mom.map((mm, i) => compact && mm.kind === 'ok' && mm.ref && rows[i].rows && !rows[i].negative
      && measure(momText(mm, true), 'ms-mom') > slot - 4);
    const isYear = (m, i) => i === 0 || m.month.endsWith('-01');
    const extra = Math.max(0, ...rows.map((m, i) => (isYear(m, i) ? 1 : 0) + (refSplit[i] ? 1 : 0)));
    const H = r2(AX + 32 + [14, 27, 42][extra]);
    chart.setAttribute('viewBox', `0 0 ${r2(W)} ${H}`);
    chart.replaceChildren(
      svg('defs', {}, svg('pattern', { id: 'ms-hatch', patternUnits: 'userSpaceOnUse', width: 6, height: 6, patternTransform: 'rotate(45)' },
        svg('rect', { class: 'ms-hatch-bg', width: 6, height: 6 }), svg('line', { class: 'ms-hatch-line', x1: 0, y1: 0, x2: 0, y2: 6 }))),
      svg('text', { class: 'axis-unit', x: 4, y: 12, 'aria-hidden': 'true' }, '萬元'),
    );
    const bars = svg('g', { class: 'ms-bars' });
    const labels = svg('g', { class: 'ms-labels', 'aria-hidden': 'true' });
    chart.append(bars,
      svg('line', { class: 'axis-zero', x1: MS_L - 6, x2: r2(W - MS_R), y1: y0, y2: y0, 'aria-hidden': 'true' }),
      svg('text', { class: 'axis-tick', x: MS_L - 10, y: y0 + 4, 'text-anchor': 'end', 'aria-hidden': 'true' }, '0'),
      labels);

    const obstacles = []; // 所有長條、柱頂數字（毛利標籤不能碰到）
    const segs = [];      // 要放數字的段
    const tops = [];      // 柱頂收入數字
    rows.forEach((m, i) => {
      const x = cx(i); const bx = r2(x - barW / 2);
      const isBase = m.month === o.baseMonth;
      const g = svg('g', { class: `ms-month${isBase ? ' is-base' : ''}`, 'data-month': m.month });
      g.append(svg('title', {}, monthTitle(m, mom[i], o)));
      bars.append(g);
      const rect = (cls, y, h) => {
        const b = { x0: bx, x1: bx + barW, y0: y, y1: y + h };
        g.append(svg('rect', { class: cls, x: bx, y: r2(y), width: barW, height: r2(h) }));
        obstacles.push(b);
        return b;
      };
      const base = isBase ? ' is-base' : '';
      if (!m.rows) return;
      let topY = y0; let seg = null; let segKind = null;
      if (m.revenue > 0 && m.profit >= 0) {
        const ph = m.profit * scale; const ch = Math.max(0, m.cost) * scale;
        seg = rect(`ms-profit${base}`, y0 - ph, ph);
        rect(`ms-cost${base}`, y0 - ph - ch, ch);
        topY = y0 - ph - ch; segKind = 'profit';
      } else if (m.revenue > 0) {
        rect(`ms-cost${base}`, y0 - m.revenue * scale, m.revenue * scale);
        seg = rect('ms-loss', y0, -m.profit * scale);
        topY = y0 - m.revenue * scale; segKind = 'loss';
      } else if (m.revenue === 0) {
        if (m.profit < 0) { seg = rect('ms-loss', y0, -m.profit * scale); segKind = 'loss'; }
      } else {
        rect('ms-negrev', y0, -m.revenue * scale);
      }
      if (m.revenue < 0) {
        const t = fmtWanSigned(m.revenue);
        const yb = y0 - m.revenue * scale + 13;
        labels.append(svg('text', { class: 'ms-top is-neg', x: r2(x), y: r2(yb), 'text-anchor': 'middle' }, t));
        const w = measure(t, 'ms-top');
        obstacles.push({ x0: x - w / 2, x1: x + w / 2, y0: yb - 11, y1: yb + 3 });
        return;
      }
      const t = m.revenue === 0 ? '0.0' : fmtWan(m.revenue);
      tops.push({ i, x, topY, text: t, isBase });
      const w = measure(t, 'ms-top');
      obstacles.push({ x0: x - w / 2, x1: x + w / 2, y0: topY - 6 - 11, y1: topY - 6 + 3 });
      segs.push({ i, x, seg, segKind, m, isBase });
    });

    // 毛利段（虧損段）的數字：段內 → 右 → 左 → 柱頂下一行（labelPlace.js placeProfitLabels）
    // 量字寬用和畫出來一樣的 class（虧損字是另一種字型）；改放柱頂下一行的那行小字也算障礙（第十八輪補測）
    const frame = { x0: 0, x1: W - 2, y0: 0, y1: plotBot };
    const texts = new Map();
    const items = segs.map((s) => {
      const loss = s.segKind === 'loss';
      const txt = loss ? lossText(-s.m.profit, '-') : wanText(s.m.profit, '-'); // 虧 1.2 萬／虧不到 0.1 萬
      const subTxt = loss ? txt : `毛利 ${txt}`;
      const top = tops.find((tp) => tp.i === s.i);
      const sw = measure(subTxt, `ms-sub${loss ? ' is-loss' : ''}`);
      texts.set(s.i, { txt, subTxt, loss, top });
      return {
        key: String(s.i), seg: s.seg, w: measure(txt, `ms-seg${loss ? ' is-loss' : ''}`),
        sub: { x0: s.x - sw / 2, x1: s.x + sw / 2, y0: top.topY - 6 - 10, y1: top.topY - 6 + 3 },
      };
    });
    const spots = placeProfitLabels(items, { obstacles, frame, h: LABEL_H });
    for (const s of segs) {
      const { txt, subTxt, loss, top } = texts.get(s.i);
      const spot = spots.get(String(s.i));
      if (spot.pos === 'top') { top.sub = subTxt; top.subLoss = loss; continue; }
      const cls = `ms-seg ms-seg--${spot.pos}${loss ? ' is-loss' : ''}`;
      const xx = spot.pos === 'in' ? s.x : spot.box.x0;
      labels.append(svg('text', { class: cls, x: r2(xx), y: r2((spot.box.y0 + spot.box.y1) / 2 + 4), 'text-anchor': spot.pos === 'in' ? 'middle' : 'start', 'data-pos': spot.pos, 'data-month': s.m.month }, txt));
    }
    // 柱頂：收入；毛利放不下時收入往上一行，下一行寫「毛利 83.0」（小一級字）
    for (const tp of tops) {
      const y = tp.sub ? tp.topY - 19 : tp.topY - 6;
      labels.append(svg('text', { class: `ms-top${tp.isBase ? ' is-base' : ''}`, x: r2(tp.x), y: r2(y), 'text-anchor': 'middle', 'data-month': rows[tp.i].month }, tp.text));
      if (tp.sub) labels.append(svg('text', { class: `ms-sub${tp.subLoss ? ' is-loss' : ''}`, x: r2(tp.x), y: r2(tp.topY - 6), 'text-anchor': 'middle', 'data-pos': 'top', 'data-month': rows[tp.i].month }, tp.sub));
    }

    // 月份下方：月份、毛利率（低於期間平均紅字加粗）、比上月
    const axis = svg('g', { class: 'ms-axis', 'aria-hidden': 'true' });
    chart.append(axis);
    rows.forEach((m, i) => {
      const x = r2(cx(i)); const isBase = m.month === o.baseMonth; const mm = mom[i];
      axis.append(svg('text', { class: `axis-month${isBase ? ' is-base' : ''}`, x, y: AX, 'text-anchor': 'middle' }, monthShort(m.month)));
      let mar; let marCls = 'ms-mar';
      if (!m.rows) { mar = '無交易'; marCls += ' is-none'; } else if (m.margin == null) { mar = '不適用'; marCls += ' is-none'; } else {
        mar = pctText(m.margin);
        if (o.avg != null && belowAverage(m.margin, o.avg)) marCls += ' is-low';
      }
      axis.append(svg('text', { class: marCls, x, y: AX + 15, 'text-anchor': 'middle', 'data-month': m.month }, mar));
      let third = null; let thirdCls = 'ms-mom';
      if (m.rows && m.negative) { third = '僅供參考'; thirdCls += ' is-ref'; } else if (mm.kind === 'ok' || mm.kind === 'prevNone') {
        third = mm.kind === 'prevNone' && compact ? '不能比較' : momText(mm, compact);
        if (refSplit[i]) third = third.replace('（參考）', '');
        if (mm.kind === 'ok' && mm.tone) thirdCls += ` is-${mm.tone}`;
      }
      if (third) axis.append(svg('text', { class: thirdCls, x, y: AX + 29, 'text-anchor': 'middle', 'data-month': m.month }, third));
      if (refSplit[i]) axis.append(svg('text', { class: 'ms-mom is-ref', x, y: AX + 44, 'text-anchor': 'middle', 'data-month': m.month }, '（參考）'));
      if (isYear(m, i)) axis.append(svg('text', { class: 'axis-year', x, y: AX + (refSplit[i] ? 58 : 43), 'text-anchor': 'middle' }, m.month.slice(0, 4)));
    });
  };

  let drawnW = 0;
  draw(720);
  if (typeof ResizeObserver !== 'undefined') {
    let pending = false;
    new ResizeObserver(() => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        const w = Math.round(wrap.getBoundingClientRect().width);
        if (w > 0 && w !== drawnW) { drawnW = w; draw(w); }
      });
    }).observe(wrap);
  }
  return wrap;
}

/** 收入為負的柱頂數字（萬元，負號照全頁一致用「-」） */
const fmtWanSigned = (v) => fmtWan(v);

/** 每根長條的滑過說明（1-7） */
function monthTitle(m, mm, o) {
  const mo = o.monthName(m.month);
  if (!m.rows) return `${mo}：無交易`;
  const parts = [`${mo}：收入 ${fmtMoney(m.revenue)} 元＝成本 ${fmtMoney(m.cost)} 元＋毛利 ${fmtMoney(m.profit)} 元`];
  if (m.margin == null) return `${parts[0]}；毛利率不適用（收入為 0）`;
  let tail = `毛利率 ${pctText(m.margin)}`;
  if (m.negative) tail += '（收入為負，僅供參考）';
  else if (mm.kind === 'ok' || mm.kind === 'prevNone') tail += `，${momText(mm)}`;
  const low = o.avg != null && belowAverage(m.margin, o.avg) ? `；低於期間平均 ${o.avgText}` : '';
  return `${parts[0]}；${tail}${low}`;
}

// ------------------------------------------------------------
// 3-3 毛利異常客戶：啞鈴圖（前期 → 本月），所有列共用同一條軸
// ------------------------------------------------------------
/**
 * @param {any[]} alerts marginAlerts（已照 6-3 排序）
 * @param {{ compLabel: string, baseLabel: string, nameNode: (a:any)=>Node, nameText: (a:any)=>string, summary: string, describedBy: string }} o
 */
export function dumbbell(alerts, o) {
  const low = MARGIN_ALERT.lowMarginPct;
  const FLOOR = -100;
  const vals = alerts.flatMap((a) => [a.baseMargin * 100, a.compMargin == null ? null : a.compMargin * 100]).filter((v) => v != null);
  let lo = Math.max(FLOOR, Math.min(0, low, ...vals));
  let hi = Math.max(0, low, ...vals);
  const pad = (hi - lo) * 0.06 || 5;
  lo -= pad; hi += pad;
  // 軸的 0%～100% 對應到圖寬的 3%～97%，端點的圓不會被切掉
  const pos = (v) => r2(3 + ((Math.max(v, FLOOR) - lo) / (hi - lo)) * 94);
  const pct = (v) => `${pos(v)}%`;

  const ticks = [];
  for (const t of [lo + pad, 0, low, hi - pad]) if (!ticks.some((u) => Math.abs(pos(u) - pos(t)) < 7)) ticks.push(t);
  const axis = svg('svg', { class: 'db-axis', width: '100%', height: 20, role: 'img', 'aria-label': o.summary, 'aria-describedby': o.describedBy },
    ticks.map((t) => svg('text', { class: `db-tick${t === low ? ' is-low' : ''}`, x: pct(t), y: 14, 'text-anchor': 'middle', 'aria-hidden': 'true' }, `${roundHalfAway(t, 0)}%`)));

  const rows = alerts.map((a) => {
    const base = a.baseMargin * 100;
    const comp = a.compMargin == null ? null : a.compMargin * 100;
    const tone = a.ruleB ? 'bad' : 'warn';
    const track = svg('svg', { class: 'db-track', width: '100%', height: '100%', 'aria-hidden': 'true', focusable: 'false' },
      svg('line', { class: 'threshold', x1: pct(low), x2: pct(low), y1: 0, y2: '100%' }),
      comp != null ? svg('line', { class: 'db-link', x1: pct(comp), x2: pct(base), y1: '50%', y2: '50%' }) : null,
      comp != null ? svg('circle', { class: `db-dot db-dot--comp${a.compNegative ? ' is-hollow' : ''}`, cx: pct(comp), cy: '50%', r: 5 }) : null,
      svg('circle', { class: `db-dot db-dot--${tone}${a.baseNegative ? ' is-hollow' : ''}`, cx: pct(base), cy: '50%', r: 6 }),
      base < FLOOR ? svg('text', { class: `db-clip db-clip--${tone}`, x: '0.5%', y: '50%', dy: 4 }, '◀') : null,
      comp != null && comp < FLOOR ? svg('text', { class: 'db-clip', x: '0.5%', y: '50%', dy: 4 }, '◀') : null);
    const chg = a.change == null ? '前期無資料' : `${fmtPoints(a.change)} 點`;
    const note = a.baseNegative || a.compNegative ? '僅供參考' : null;
    const cond = [a.ruleB ? `低於 ${low}%` : null, a.ruleA ? `掉 ${MARGIN_ALERT.dropPoints} 點以上` : null].filter(Boolean).join('、');
    const label = `${o.nameText(a)}：${comp == null ? '前期無資料' : `前期 ${pctText(a.compMargin)}`}，本月 ${pctText(a.baseMargin)}${a.change == null ? '' : `，${chg}`}，${cond}${note ? `，${note}` : ''}。看這家客戶的逐月毛利率`;
    return el('button', { type: 'button', class: 'db-row', 'data-goto-cust': a.key, 'aria-label': label },
      el('span', { class: 'db-name' }, o.nameNode(a)),
      el('span', { class: 'db-plot' }, track),
      el('span', { class: 'db-txt' },
        el('span', { class: `db-now db-now--${tone}` }, `本月 ${pctText(a.baseMargin)}`),
        el('span', { class: `db-chg${a.change != null && roundHalfAway(a.change, 1) < 0 ? ' is-down' : ''}` }, chg),
        note ? el('span', { class: 'db-ref' }, note) : null));
  });

  const legend = el('p', { class: 'chart-legend', 'aria-hidden': 'true' },
    el('span', { class: 'lg' }, el('span', { class: 'lg-dot lg-dot--comp' }), `灰＝${o.compLabel}合併`),
    el('span', { class: 'lg' }, el('span', { class: 'lg-dot lg-dot--bad' }), `紅＝${o.baseLabel}低於 ${low}%`),
    el('span', { class: 'lg' }, el('span', { class: 'lg-dot lg-dot--warn' }), `橘＝${o.baseLabel}掉 ${MARGIN_ALERT.dropPoints} 點以上`),
    el('span', { class: 'lg' }, el('span', { class: 'lg-dash' }), `${low}% 偏低門檻`));
  return el('div', { class: 'dumbbell' },
    legend,
    el('div', { class: 'db-head' }, el('span', {}), el('span', { class: 'db-plot' }, axis), el('span', {})),
    el('div', { class: 'db-rows' }, rows));
}

/** 長條圖等用的金額文字 */
export const moneyText = (x) => `${fmtMoney(x)} 元`;
