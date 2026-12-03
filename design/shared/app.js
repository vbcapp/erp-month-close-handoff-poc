// ============================================================
// 兩個視覺方向共用的互動：上傳／示範檔、問題清單、示意報表、技術檢查面板
// 所有資料用 textContent 放進畫面，不用 innerHTML。
// 資料只放在這個模組的變數裡（分頁記憶體），不寫任何瀏覽器儲存空間。
// ============================================================
import { readErpCsv } from '../../src/csv/readCsv.js';
import { DEMO_CSV, MOCK, MONTHS } from './mock.js';
import { RULES_NOTICE } from '../../src/issueText.js';

// ---------- 小工具 ----------
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('data-') || k.startsWith('aria-') || k === 'role' || k === 'title' || k === 'type' || k === 'for' || k === 'id') node.setAttribute(k, v);
    else node[k] = v;
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}
const $ = (sel, root = document) => root.querySelector(sel);
const fmt = (n, d = 0) => n.toLocaleString('zh-TW', { minimumFractionDigits: d, maximumFractionDigits: d });
const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- 分頁狀態（只在記憶體） ----------
const state = { result: null, fileName: null };

// ---------- 對外連線監測 ----------
const net = { outbound: 0, blocked: 0 };
function watchNetwork(onChange) {
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        try { if (new URL(e.name).origin !== location.origin) { net.outbound += 1; onChange(); } } catch { /* data: 等 */ }
      }
    });
    po.observe({ type: 'resource', buffered: true });
  } catch { /* 舊瀏覽器 */ }
  document.addEventListener('securitypolicyviolation', () => { net.blocked += 1; onChange(); });
}
function cspStatus() {
  const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
  if (!meta) return { on: false, text: '未啟用（開發模式）' };
  const c = meta.getAttribute('content') || '';
  return { on: true, text: /connect-src 'none'/.test(c) ? '啟用：禁止對外連線' : '啟用' };
}
function storageCount() {
  let n = 0;
  try { n += localStorage.length + sessionStorage.length; } catch { /* 被封鎖也算 0 */ }
  return n;
}

// ---------- 讀檔 ----------
async function handleFile(file) {
  const buf = await file.arrayBuffer();
  state.fileName = file.name;
  state.result = readErpCsv(buf);
  renderResult();
}
function loadDemo() {
  state.fileName = '示範檔_虛構資料.csv';
  state.result = readErpCsv(new TextEncoder().encode(DEMO_CSV));
  renderResult();
}

function renderResult() {
  const box = $('[data-slot="result"]');
  if (!box) return;
  const r = state.result;
  const byRow = (a, b) => (a.excelRow ?? 0) - (b.excelRow ?? 0);
  const problems = r.issues.filter((i) => i.severity === 'error' || i.severity === 'fatal').sort(byRow);
  const warns = r.issues.filter((i) => i.severity === 'warn').sort(byRow);
  const okRows = r.rows.filter((x) => !x.unreadable && x.issues.every((i) => i.severity !== 'error')).length;

  const summary = el('div', { class: 'result-summary' },
    el('div', { class: 'result-file' },
      el('span', { class: 'result-file-name', text: state.fileName }),
      el('span', { class: 'result-file-meta', text: r.ok ? `讀到 ${fmt(r.meta.dataRows)} 列 · ${fmt(r.meta.elapsedMs, 1)} 毫秒` : '沒有讀取' })),
    r.ok ? el('div', { class: 'result-stats' },
      stat('可直接計算', okRows, 'ok'),
      stat('需要你確認', problems.length, problems.length ? 'bad' : 'ok'),
      stat('提醒', warns.length, warns.length ? 'warn' : 'ok'),
      stat('民國年已轉換', r.meta.rocDates, 'muted'),
      stat('全形數字已轉換', r.meta.fullWidthValues, 'muted'),
    ) : null,
  );

  // 每則提示固定三層：發現什麼（必有）／可能原因（沒寫好就顯示固定文字）／建議（有才顯示）
  const line = (cls, label, text) => el('p', { class: `issue-line ${cls}` }, el('span', { class: 'issue-lbl', text: label }), el('span', { class: 'issue-txt', text }));
  const list = el('ol', { class: 'issue-list' },
    [...problems, ...warns].map((i) => el('li', { class: `issue issue--${i.severity}` },
      el('div', { class: 'issue-where' },
        el('span', { class: 'issue-row', text: i.excelRow ? `第 ${i.excelRow} 列` : '整份檔案' }),
        i.column ? el('span', { class: 'issue-col', text: i.column }) : null),
      el('div', { class: 'issue-body' },
        line('issue-found', '發現', i.found),
        line(`issue-cause${i.causeKnown ? '' : ' is-unknown'}`, '可能原因', i.cause),
        i.suggestion ? line('issue-fix', '建議', i.suggestion) : null),
    )));
  list.querySelectorAll('.issue').forEach((li, idx) => li.style.setProperty('--i', idx));

  box.replaceChildren(summary,
    el('p', { class: 'rules-notice', text: RULES_NOTICE }),
    list.childElementCount ? list : el('p', { class: 'issue-none', text: '沒有發現格式問題。' }));
  box.hidden = false;
  box.classList.remove('is-in'); void box.offsetWidth; box.classList.add('is-in');
  updateTech();
}
function stat(label, n, tone) {
  return el('div', { class: `stat stat--${tone}` }, el('span', { class: 'stat-n', text: fmt(n) }), el('span', { class: 'stat-l', text: label }));
}

// ---------- 示意報表 ----------
function renderKpis() {
  const box = $('[data-slot="kpis"]'); if (!box) return;
  box.replaceChildren(...MOCK.kpi.map((k, i) => {
    const num = el('span', { class: 'num', 'data-target': k.value, 'data-dec': k.unit === '%' ? 1 : 0, text: '0' });
    const card = el('div', { class: `kpi kpi--${k.tone}`, 'data-key': k.key },
      el('div', { class: 'kpi-label', text: k.label }),
      el('div', { class: 'kpi-value' }, num, el('span', { class: 'unit', text: k.unit })),
      el('div', { class: 'kpi-delta', text: k.delta }),
      el('div', { class: 'kpi-note', text: k.note }));
    card.style.setProperty('--i', i);
    return card;
  }));
  countUp(box.querySelectorAll('.num'));
}
function countUp(nodes) {
  nodes.forEach((n) => {
    const target = Number(n.dataset.target); const dec = Number(n.dataset.dec);
    if (reduceMotion()) { n.textContent = fmt(target, dec); return; }
    const dur = 900; const t0 = performance.now();
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / dur); const e = 1 - Math.pow(1 - p, 4);
      n.textContent = fmt(target * e, dec);
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function spark(values) {
  const NS = 'http://www.w3.org/2000/svg';
  const w = 72, h = 24, pad = 3;
  const min = Math.min(...values) - 2, max = Math.max(...values) + 2;
  const pts = values.map((v, i) => [pad + (i * (w - pad * 2)) / (values.length - 1), h - pad - ((v - min) / (max - min)) * (h - pad * 2)]);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('class', 'spark'); svg.setAttribute('aria-hidden', 'true');
  const pl = document.createElementNS(NS, 'polyline');
  pl.setAttribute('points', pts.map((p) => p.join(',')).join(' '));
  svg.append(pl);
  const last = pts[pts.length - 1];
  const c = document.createElementNS(NS, 'circle'); c.setAttribute('cx', last[0]); c.setAttribute('cy', last[1]); c.setAttribute('r', 2.4);
  svg.append(c);
  return svg;
}

function renderMargins() {
  const box = $('[data-slot="margins"]'); if (!box) return;
  const head = el('tr', {}, el('th', { text: '客戶' }), ...MONTHS.map((m) => el('th', { class: 'r', text: m })), el('th', { class: 'r', text: '變化' }), el('th', { text: '趨勢' }), el('th', { text: '可能原因' }));
  const body = MOCK.marginAlerts.map((c) => {
    const d = c.months[2] - c.months[1];
    return el('tr', { class: d < 0 ? 'is-down' : 'is-up' },
      el('td', {}, el('span', { class: 'cust', text: c.name }), el('span', { class: 'code', text: c.code })),
      ...c.months.map((v) => el('td', { class: 'r num', text: `${fmt(v, 1)}%` })),
      el('td', { class: 'r num delta', text: `${d < 0 ? '−' : '+'}${fmt(Math.abs(d), 1)}` }),
      el('td', {}, spark(c.months)),
      el('td', { class: 'reason', text: c.reason }));
  });
  box.replaceChildren(el('table', { class: 'tbl' }, el('thead', {}, head), el('tbody', {}, body)));
}

function renderOverdue() {
  const box = $('[data-slot="overdue"]'); if (!box) return;
  const max = Math.max(...MOCK.overdue.map((o) => o.days));
  box.replaceChildren(el('ul', { class: 'overdue' }, MOCK.overdue.map((o, i) => {
    const bar = el('span', { class: 'bar-fill' });
    bar.style.setProperty('--w', `${(o.days / max) * 100}%`);
    bar.style.setProperty('--i', i);
    return el('li', { class: o.days >= 60 ? 'sev-high' : o.days >= 30 ? 'sev-mid' : 'sev-low' },
      el('div', { class: 'od-who' }, el('span', { class: 'cust', text: o.name }), el('span', { class: 'code', text: `${o.code} · 到期 ${o.due}` })),
      el('div', { class: 'od-bar' }, bar),
      el('div', { class: 'od-days num', text: `${o.days} 天` }),
      el('div', { class: 'od-amt num', text: `${fmt(o.amount)} 元` }));
  })));
}

function renderBelowCost() {
  const box = $('[data-slot="below"]'); if (!box) return;
  const head = el('tr', {}, ...['訂單單號', '客戶／品名'].map((t) => el('th', { text: t })), ...['單價', '單位成本', '虧損'].map((t) => el('th', { class: 'r', text: t })));
  box.replaceChildren(el('table', { class: 'tbl' }, el('thead', {}, head), el('tbody', {},
    MOCK.belowCost.map((b) => el('tr', {},
      el('td', { class: 'mono', text: b.order }),
      el('td', {}, el('span', { class: 'cust', text: b.name }), el('span', { class: 'code', text: b.item })),
      el('td', { class: 'r num', text: fmt(b.price, 2) }),
      el('td', { class: 'r num', text: fmt(b.cost, 2) }),
      el('td', { class: 'r num neg', text: `−${fmt(b.loss)}` }))))));
}

function handoffText() {
  const lines = [
    '【月結交接包】期間：2026-07 ～ 2026-09｜基準日：2026-09-30',
    '說明：以下客戶一律以代號表示，數字已由本機程式算好，請勿重新計算。',
    '',
    '■ 毛利率異常（逐月 7 月 / 8 月 / 9 月）',
    ...MOCK.marginAlerts.map((c) => `- ${c.code}：${c.months.map((v) => `${v.toFixed(1)}%`).join(' / ')}`),
    '',
    '■ 逾期應收',
    ...MOCK.overdue.map((o) => `- ${o.code}：逾期 ${o.days} 天，金額級距 ${o.amount >= 300000 ? '30 萬以上' : o.amount >= 150000 ? '15～30 萬' : '15 萬以下'}`),
    '',
    '■ 請你：用繁體中文寫給老闆的月結摘要（300 字內）與 3 個下一步建議。',
    '（示意內容，正式格式等規格定版）',
  ];
  return lines.join('\n');
}
function renderHandoff() {
  const box = $('[data-slot="handoff"]'); if (!box) return;
  box.replaceChildren(el('pre', { class: 'handoff-pre', text: handoffText() }));
}

// ---------- 技術檢查面板 ----------
function updateTech() {
  const set = (k, v, tone) => {
    document.querySelectorAll(`[data-tech="${k}"]`).forEach((n) => { n.textContent = v; if (tone) n.dataset.tone = tone; });
  };
  const r = state.result;
  set('rows', r ? fmt(r.meta.dataRows) : '—');
  set('pending', r ? fmt(r.issues.filter((i) => i.severity === 'error' || i.severity === 'fatal').length) : '—');
  set('outbound', fmt(net.outbound), net.outbound ? 'bad' : 'ok');
  set('blocked', fmt(net.blocked), net.blocked ? 'warn' : 'ok');
  const csp = cspStatus(); set('csp', csp.text, csp.on ? 'ok' : 'warn');
  set('elapsed', r ? `${fmt(r.meta.elapsedMs, 1)} ms` : '—');
  set('bom', r ? (r.meta.hadBom ? '有（已移除）' : '無') : '—');
  set('storage', `${storageCount()} 筆`, storageCount() ? 'bad' : 'ok');
  const unexpected = r ? r.issues.filter((i) => i.techDetail) : [];
  set('unexpected', r ? `${unexpected.length} 筆` : '—', unexpected.length ? 'bad' : 'ok');
  document.querySelectorAll('[data-tech-detail]').forEach((n) => {
    n.textContent = unexpected.map((i) => `${i.excelRow ? `第 ${i.excelRow} 列` : '整份檔案'}｜${i.techDetail}`).join('\n');
    n.hidden = unexpected.length === 0;
  });
}
function wireTechPanel() {
  const btn = $('[data-tech-toggle]'); const panel = $('[data-tech-panel]');
  if (!btn || !panel) return;
  const setOpen = (open) => { btn.setAttribute('aria-expanded', String(open)); panel.classList.toggle('is-open', open); };
  btn.addEventListener('click', () => setOpen(btn.getAttribute('aria-expanded') !== 'true'));
  if (new URLSearchParams(location.search).get('tech') === 'open') setOpen(true);
}

// ---------- 上傳區 ----------
function wireUpload() {
  const zone = $('[data-dropzone]'); const input = $('[data-file]'); const demo = $('[data-demo]');
  if (zone && input) {
    zone.addEventListener('click', (e) => { if (e.target === zone || zone.contains(e.target) && !e.target.closest('button')) input.click(); });
    zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
    input.addEventListener('change', () => { if (input.files[0]) handleFile(input.files[0]); input.value = ''; });
    ['dragenter', 'dragover'].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.add('is-over'); }));
    ['dragleave', 'drop'].forEach((t) => zone.addEventListener(t, (e) => { e.preventDefault(); zone.classList.remove('is-over'); }));
    zone.addEventListener('drop', (e) => { const f = e.dataTransfer?.files?.[0]; if (f) handleFile(f); });
  }
  demo?.addEventListener('click', (e) => { e.stopPropagation(); loadDemo(); });
}

// ---------- 啟動 ----------
export function boot() {
  watchNetwork(updateTech);
  wireUpload(); wireTechPanel();
  renderKpis(); renderMargins(); renderOverdue(); renderBelowCost(); renderHandoff();
  document.querySelectorAll('[data-slot="period"]').forEach((n) => { n.textContent = MOCK.period; });
  updateTech();
  if (new URLSearchParams(location.search).get('demo') === '1') loadDemo();
  document.documentElement.classList.add('is-ready');
}
