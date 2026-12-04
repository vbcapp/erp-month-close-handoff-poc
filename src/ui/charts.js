// ============================================================
// 月結報表的圖（月結報表圖表改版規格 v2.7）
// ------------------------------------------------------------
// 一律用 createElementNS 產生 SVG，不接外部圖表套件。
// 使用者內容（客戶名稱、品名）只用 textContent 放進去，不用 innerHTML、不拼字串。
// 位置與大小用 SVG 屬性；顏色用 CSS 變數（theme.css），程式裡不寫死顏色。
// ============================================================

import { MARGIN_ALERT } from '../config.js';
import { roundHalfAway, fmtMoney, fmtPct, fmtPoints } from '../calc/util.js';
import { el } from './dom.js';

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
// 3-1 結論卡的趨勢小線
// ------------------------------------------------------------
/**
 * @param {(number|null)[]} values null＝斷開、不畫點
 * @returns {SVGElement} 純裝飾（aria-hidden），文字替代另外放在卡片裡
 */
export function sparkline(values, { w = 120, h = 32, pad = 4 } = {}) {
  const node = svg('svg', { class: 'spark', viewBox: `0 0 ${w} ${h}`, width: w, height: h, 'aria-hidden': 'true', focusable: 'false' });
  const nums = values.filter((v) => v != null);
  if (!nums.length) return node;
  const lo = Math.min(...nums);
  const hi = Math.max(...nums);
  const x = (i) => r2(values.length === 1 ? w / 2 : pad + (i * (w - pad * 2 - 3)) / (values.length - 1));
  const y = (v) => r2(hi === lo ? h / 2 : h - pad - ((v - lo) / (hi - lo)) * (h - pad * 2));
  // 連續有值的月份連成一段；無交易的月份斷開
  let seg = [];
  const flush = () => {
    if (seg.length === 1) node.append(svg('circle', { class: 'spark-dot', cx: seg[0][0], cy: seg[0][1], r: 1.6 }));
    if (seg.length > 1) node.append(svg('polyline', { class: 'spark-line', points: seg.map((p) => p.join(',')).join(' ') }));
    seg = [];
  };
  values.forEach((v, i) => { if (v == null) flush(); else seg.push([x(i), y(v)]); });
  flush();
  const last = values.length - 1;
  if (values[last] != null) node.append(svg('circle', { class: 'spark-end', cx: x(last), cy: y(values[last]), r: 3 }));
  return node;
}

// ------------------------------------------------------------
// 3-2 全公司逐月：上＝收入直條、下＝毛利率折線，共用同一條月份軸
// ------------------------------------------------------------
/**
 * @param {any[]} rows companyMonthly（最多 MONTHLY_CHART_MAX 個月）
 * @param {{ baseMonth: string, describedBy: string, revenueLabel: string, marginLabel: string }} o
 */
export function monthlyCharts(rows, o) {
  const W = 720;
  const L = 46;
  const R = 92;
  const n = rows.length;
  const slot = (W - L - R) / n;
  const cx = (i) => r2(L + slot * (i + 0.5));
  const barW = r2(Math.min(34, slot * 0.56));
  const low = MARGIN_ALERT.lowMarginPct;

  // ---------- 上圖：收入直條（y 軸從 0 開始） ----------
  const revs = rows.filter((m) => m.rows).map((m) => m.revenue);
  const hasNeg = revs.some((v) => v < 0);
  const vmax = Math.max(0, ...revs);
  const vmin = Math.min(0, ...revs);
  const TOP = 22;
  const plotH = 118;
  const negRoom = hasNeg ? 34 : 0;
  const posShare = vmax - vmin === 0 ? 1 : vmax / (vmax - vmin);
  const H1 = TOP + plotH + negRoom + 8;
  const y0 = r2(TOP + (hasNeg ? plotH * posShare : plotH));
  const scale = vmax - vmin === 0 ? 0 : (hasNeg ? plotH : plotH) / (vmax - vmin);
  const top = svg('svg', { class: 'chart chart-rev', viewBox: `0 0 ${W} ${H1}`, role: 'img', 'aria-label': o.revenueLabel, 'aria-describedby': o.describedBy });
  top.append(
    svg('text', { class: 'axis-unit', x: 4, y: 12, 'aria-hidden': 'true' }, '萬元'),
    svg('line', { class: 'axis-zero', x1: L - 6, x2: W - R + 6, y1: y0, y2: y0, 'aria-hidden': 'true' }),
    svg('text', { class: 'axis-tick', x: L - 10, y: y0 + 4, 'text-anchor': 'end', 'aria-hidden': 'true' }, '0'),
  );
  rows.forEach((m, i) => {
    const x = cx(i);
    const isBase = m.month === o.baseMonth;
    if (!m.rows) {
      top.append(svg('text', { class: 'bar-none', x, y: y0 - 8, 'text-anchor': 'middle' }, '無交易'));
      return;
    }
    const hgt = Math.max(1, Math.abs(m.revenue) * scale);
    const neg = m.revenue < 0;
    top.append(svg('rect', { class: `bar${isBase ? ' is-base' : ''}${neg ? ' is-neg' : ''}`, x: r2(x - barW / 2), y: r2(neg ? y0 : y0 - hgt), width: barW, height: r2(hgt), rx: 2 }));
    if (neg) {
      top.append(
        svg('text', { class: 'bar-val is-neg', x, y: r2(y0 + hgt + 13), 'text-anchor': 'middle' }, fmtWan(m.revenue)),
        svg('text', { class: 'bar-note is-neg', x, y: r2(y0 + hgt + 26), 'text-anchor': 'middle' }, '收入為負'),
      );
    } else {
      top.append(svg('text', { class: `bar-val${isBase ? ' is-base' : ''}`, x, y: r2(y0 - hgt - 6), 'text-anchor': 'middle' }, fmtWan(m.revenue)));
    }
  });

  // ---------- 下圖：毛利率折線（包含 0 與 10%，再涵蓋所有點） ----------
  const pts = rows.map((m) => (m.rows && m.margin != null && !m.negative ? m.margin * 100 : null));
  const vals = pts.filter((v) => v != null);
  let lo = Math.min(0, low, ...vals);
  let hi = Math.max(0, low, ...vals);
  const padY = (hi - lo) * 0.12 || 5;
  lo -= padY; hi += padY;
  const T2 = 18;
  const P2 = 104;
  const H2 = T2 + P2 + 44;
  const y = (v) => r2(T2 + P2 - ((v - lo) / (hi - lo)) * P2);
  const bot = svg('svg', { class: 'chart chart-margin', viewBox: `0 0 ${W} ${H2}`, role: 'img', 'aria-label': o.marginLabel, 'aria-describedby': o.describedBy });
  bot.append(
    svg('text', { class: 'axis-unit', x: 4, y: 12, 'aria-hidden': 'true' }, '%'),
    svg('line', { class: 'axis-zero', x1: L - 6, x2: W - R + 6, y1: y(0), y2: y(0), 'aria-hidden': 'true' }),
    svg('text', { class: 'axis-tick', x: L - 10, y: y(0) + 4, 'text-anchor': 'end', 'aria-hidden': 'true' }, '0%'),
    svg('line', { class: 'threshold', x1: L - 6, x2: W - R + 6, y1: y(low), y2: y(low) }),
    svg('text', { class: 'threshold-label', x: W - R + 10, y: y(low) + 4 }, `${low}% 偏低門檻`),
  );
  let seg = [];
  const flush = () => { if (seg.length > 1) bot.append(svg('polyline', { class: 'mline', points: seg.map((p) => p.join(',')).join(' ') })); seg = []; };
  pts.forEach((v, i) => { if (v == null) flush(); else seg.push([cx(i), y(v)]); });
  flush();
  rows.forEach((m, i) => {
    const x = cx(i);
    const isBase = m.month === o.baseMonth;
    const v = pts[i];
    if (v != null) {
      bot.append(
        svg('circle', { class: `mdot${isBase ? ' is-base' : ''}`, cx: x, cy: y(v), r: isBase ? 5 : 3.5 }),
        svg('text', { class: `mval${isBase ? ' is-base' : ''}${v < low ? ' is-low' : ''}`, x, y: y(v) - 9, 'text-anchor': 'middle' }, pctText(m.margin)),
      );
    }
    // 月份軸只在下圖出一次；跨年時一月和第一個月加年份
    const yr = i === 0 || m.month.endsWith('-01') ? m.month.slice(0, 4) : null;
    bot.append(svg('text', { class: `axis-month${isBase ? ' is-base' : ''}`, x, y: T2 + P2 + 18, 'text-anchor': 'middle' }, monthShort(m.month)));
    if (yr) bot.append(svg('text', { class: 'axis-year', x, y: T2 + P2 + 31, 'text-anchor': 'middle', 'aria-hidden': 'true' }, yr));
    if (v == null) {
      const note = !m.rows ? '無交易' : m.margin == null ? '不適用' : '僅供參考';
      bot.append(svg('text', { class: 'axis-note', x, y: T2 + P2 + (yr ? 43 : 31), 'text-anchor': 'middle' }, note));
    }
  });
  return el('div', { class: 'monthly-charts' }, top, bot);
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
