// ============================================================
// 畫面：上傳 → 清洗 → 計算 → 月結報表 → 產生交接包 → 貼回還原
// ------------------------------------------------------------
// 兩種主題（A 帳冊／B 精密儀表）共用這一份結構與流程，只靠 CSS 換外觀。
// 只開放 B（儀表）：切換按鈕已從 index.html 拿掉，A 的樣式（theme-a.css）保留備用。
// 切換主題只改 <html data-theme>，不重算、不清資料、不存進任何瀏覽器儲存空間。
// 所有使用者給的內容（CSV 文字、AI 回覆）一律用文字節點放進畫面。
// ============================================================

import { APP_VERSION, OVERDUE_BUCKETS } from '../config.js';
import { RULES_NOTICE, SCOPE_LABEL, RESULT, UI_WORDS } from '../issueText.js';
import { fmtMoney, fmtPct, fmtPoints, fmtPrice, fmtInt } from '../calc/util.js';
import { bucketLabels } from '../calc/report.js';
import { handoffFileName } from '../handoff/buildHandoff.js';
import { greenMessage, conclusionMessage, coincidenceMessage, CHECK_GROUPS, PRICE_GROUP } from '../handoff/selfCheck.js';
import { summaryText, RESTORE_MESSAGES } from '../restore/restore.js';
import { createSession } from '../session.js';
import { el, $, $$, fill, reduceMotion } from './dom.js';

const session = createSession();
const THEMES = { a: '帳冊', b: '精密儀表' };
const DEFAULT_THEME = 'b';
// 目前開放給使用者的主題。只有 'b'：任何途徑要求切到 A 都會被擋下。
// 要恢復帳冊（這段註解只在原始碼裡，打包後的網頁看不到）：
//   1. 這裡改成 ['a', 'b']
//   2. 把下面這段放回 index.html 頂列 <div class="status" …> 之後、</div>（.bar-in 結尾）之前：
//      <div class="theme-switch" role="group" aria-label="畫面主題">
//        <button type="button" data-theme-btn="a" aria-pressed="false" title="帳冊：紙本帳冊的質感">帳冊</button>
//        <button type="button" data-theme-btn="b" aria-pressed="true" title="精密儀表：適合投影">儀表</button>
//      </div>
//   3. tests/theme.test.js 跟著改
const ENABLED_THEMES = ['b'];

// ============================================================
// 安全狀態：對外連線、被擋下的連線、瀏覽器儲存
// ============================================================
const net = { outbound: 0, blocked: 0 };

function watchNetwork() {
  try {
    const po = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        try { if (new URL(e.name, location.href).origin !== location.origin && !e.name.startsWith('blob:') && !e.name.startsWith('data:')) net.outbound += 1; } catch { /* 略過 */ }
      }
      updateLive();
    });
    po.observe({ type: 'resource', buffered: true });
  } catch { /* 舊瀏覽器沒有 PerformanceObserver */ }
  document.addEventListener('securitypolicyviolation', () => { net.blocked += 1; updateLive(); });
}

// 頁首「瀏覽器儲存」只算本網站自己寫入的次數。
// 做法：在頁面這一層攔下 localStorage／sessionStorage 寫入、開 IndexedDB、寫 Cookie 的呼叫並計數。
// 瀏覽器擴充功能（例如翻譯工具）在自己的隔離環境執行，不經過這裡，所以不會被算進來；
// 這個網址底下已經有的資料（多半是擴充功能寫的）另外在技術檢查面板列出，不混在一起。
const siteWrites = { count: 0 };
function watchStorage() {
  const bump = () => { siteWrites.count += 1; queueMicrotask(updateLive); };
  try {
    for (const name of ['setItem']) {
      const orig = Storage.prototype[name];
      Storage.prototype[name] = function patched(...args) { bump(); return orig.apply(this, args); };
    }
  } catch { /* 沒有 Storage 就不用攔 */ }
  try {
    const orig = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function patched(...args) { bump(); return orig.apply(this, args); };
  } catch { /* 同上 */ }
  try {
    const desc = Object.getOwnPropertyDescriptor(Document.prototype, 'cookie');
    if (desc?.set) {
      Object.defineProperty(document, 'cookie', {
        configurable: true,
        get() { return desc.get.call(document); },
        set(v) { bump(); desc.set.call(document, v); },
      });
    }
  } catch { /* 同上 */ }
}

function storageCount() {
  return siteWrites.count;
}

/** 這個網址底下已經有的瀏覽器資料（不一定是本網站寫的，例如擴充功能） */
function existingStorageEntries() {
  let n = 0;
  try { n += window.localStorage.length; } catch { /* 被封鎖視為 0 */ }
  try { n += window.sessionStorage.length; } catch { /* 同上 */ }
  return n;
}

function cspStatus() {
  const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
  if (!meta) return { on: false, text: '未啟用（開發模式）' };
  return { on: true, text: /connect-src 'none'/.test(meta.getAttribute('content') || '') ? '啟用：禁止對外連線' : '啟用' };
}

function updateLive() {
  const out = $('[data-live="outbound"]');
  const st = $('[data-live="storage"]');
  out.textContent = String(net.outbound);
  out.dataset.tone = net.outbound ? 'bad' : 'ok';
  const n = storageCount();
  st.textContent = String(n);
  st.dataset.tone = n ? 'bad' : 'ok';
  if ($('[data-tech]')?.open) renderTech();
}

// ============================================================
// 主題切換（不存儲存空間；重新整理回到預設）
// ============================================================
function setTheme(t) {
  if (!THEMES[t] || !ENABLED_THEMES.includes(t)) return;
  document.documentElement.dataset.theme = t;
  for (const b of $$('[data-theme-btn]')) b.setAttribute('aria-pressed', String(b.dataset.themeBtn === t));
  renderTech();
}

// ============================================================
// 小元件
// ============================================================
const money = (x) => el('span', { class: `num${x < 0 ? ' neg' : ''}` }, fmtMoney(x));
const pctCell = (r) => (r == null ? el('span', { class: 'na' }, '不適用') : el('span', { class: `num${r < 0 ? ' neg' : ''}` }, fmtPct(r)));
/** 計算規格 4-8b：收入為負時毛利率照公式算，加註「收入為負（退貨大於銷貨），僅供參考」 */
const negNote = (isNeg) => (isNeg ? el('span', { class: 'neg-note', title: '收入為負（退貨大於銷貨），毛利率照公式算，僅供參考' }, '收入為負，僅供參考') : null);
const pointsTxt = (p) => (p == null ? '—' : `${fmtPoints(p)} 個百分點`);

function custLabel(name, code, otherNames = []) {
  return el('span', { class: 'cust' },
    el('span', { class: 'cust-name' }, name),
    el('span', { class: 'cust-meta' },
      code ? el('span', { class: 'code', title: '交接包裡的代號' }, code) : null,
      otherNames.length ? el('span', { class: 'aka', title: `同一個統編的其他寫法：${otherNames.join('、')}` }, `另有 ${otherNames.length} 種寫法`) : null));
}

function table(headers, rows, opts = {}) {
  return el('div', { class: `tbl-wrap${opts.wrapClass ? ` ${opts.wrapClass}` : ''}` },
    el('table', { class: `tbl${opts.class ? ` ${opts.class}` : ''}` },
      opts.caption ? el('caption', { class: 'sr-only' }, opts.caption) : null,
      el('thead', {}, el('tr', {}, headers.map((h) => (typeof h === 'string' ? el('th', { scope: 'col' }, h) : el('th', { scope: 'col', class: h.class }, h.text))))),
      el('tbody', {}, rows),
      opts.foot ? el('tfoot', {}, opts.foot) : null));
}

function block(title, sub, body, attrs = {}) {
  return el('div', { class: 'block enter', ...attrs },
    el('div', { class: 'block-head' }, el('h3', { class: 'blk-h' }, title), sub ? el('span', { class: 'hint' }, sub) : null),
    body);
}

function empty(text) {
  return el('p', { class: 'empty' }, el('span', { class: 'empty-ico', 'aria-hidden': 'true' }), text);
}

/** 一則提示：發現什麼／可能原因／結果／建議（計算規格 5-1、5-2） */
function issueBody(i, { showResult = true } = {}) {
  return el('div', { class: 'issue-body' },
    el('p', { class: 'issue-line issue-found' }, el('span', { class: 'issue-lbl' }, '發現什麼'), el('span', { class: 'issue-txt' }, i.found)),
    el('p', { class: `issue-line issue-cause${i.causeKnown ? '' : ' is-unknown'}` }, el('span', { class: 'issue-lbl' }, '可能原因'), el('span', { class: 'issue-txt' }, i.cause)),
    showResult ? el('p', { class: 'issue-line issue-result' }, el('span', { class: 'issue-lbl' }, '結果'), el('span', { class: 'issue-txt' }, i.result)) : null,
    i.suggestion ? el('p', { class: 'issue-line issue-fix' }, el('span', { class: 'issue-lbl' }, '建議'), el('span', { class: 'issue-txt' }, i.suggestion)) : null);
}

function issueItem(i, idx, extra = null) {
  return el('li', { class: `issue issue--${i.severity === 'warn' ? 'warn' : 'bad'}`, style: { '--i': String(Math.min(idx, 12)) } },
    el('div', { class: 'issue-where' },
      el('span', { class: 'issue-row' }, i.excelRow ? `第 ${i.excelRow} 列` : '整份檔案'),
      i.column ? el('span', { class: 'issue-col' }, i.column) : null),
    el('div', {}, issueBody(i), i.details?.length ? detailsList(i.details) : null, extra));
}

/** 合併提示的逐欄明細：收合，點開才看（計算規格 v2.4） */
function detailsList(lines) {
  return el('details', { class: 'issue-details' },
    el('summary', {}, `看逐欄明細（${lines.length} 欄）`),
    el('ul', {}, lines.map((t) => el('li', {}, t))));
}

function keyFields(key) {
  const items = [['單據日期', key.orderDate], ['訂單單號', key.orderNo], ['客戶名稱', key.custName], ['品名', key.itemName], ['未稅金額（原文）', key.amount]]
    .filter(([, v]) => v !== undefined);
  if (!items.length) return null;
  return el('dl', { class: 'keys' }, items.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, v === '' || v == null ? '（空白）' : v))));
}

function rulesNotice() {
  return el('p', { class: 'rules-notice' }, el('span', { class: 'rules-ico', 'aria-hidden': 'true' }), RULES_NOTICE);
}

let toastTimer = 0;
function toast(msg, tone = 'ok') {
  const t = $('[data-toast]');
  t.textContent = msg;
  t.dataset.tone = tone;
  t.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-on'), 2600);
}

function confirmDialog(title, text, okLabel = '仍要繼續') {
  const d = $('[data-confirm]');
  $('[data-confirm-title]', d).textContent = title;
  $('[data-confirm-text]', d).textContent = text;
  $('[data-confirm-ok]', d).textContent = okLabel;
  return new Promise((resolve) => {
    d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true });
    d.returnValue = '';
    d.showModal();
  });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // 備援：選取隱藏文字框再複製
    const ta = el('textarea', { class: 'sr-only', readonly: true });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}

function countUp(node, to, format) {
  if (reduceMotion() || !Number.isFinite(to)) { node.textContent = format(to); return; }
  const t0 = performance.now();
  const dur = 520;
  const step = (t) => {
    const p = Math.min(1, (t - t0) / dur);
    const e = 1 - (1 - p) ** 3;
    node.textContent = format(to * e);
    if (p < 1) requestAnimationFrame(step); else node.textContent = format(to);
  };
  requestAnimationFrame(step);
}

// ============================================================
// 讀檔
// ============================================================
async function handleFile(file) {
  if (!file) return;
  const zone = $('[data-dropzone]');
  zone.classList.add('is-busy');
  try {
    const buf = await file.arrayBuffer();
    session.load(new Uint8Array(buf), file.name);
  } catch (err) {
    session.fail(file.name, err);
  } finally {
    zone.classList.remove('is-busy');
  }
  $('[data-reply]').value = '';
  updateReplyCount();
  renderAll();
  const s = session.state;
  if (s && !s.failed) toast(`讀完了：${fmtInt(s.read.meta.dataRows)} 列`);
}

// ============================================================
// 渲染：檔案摘要
// ============================================================
function renderFile() {
  const slot = $('[data-slot="file"]');
  const s = session.state;
  if (!s) { slot.hidden = true; slot.replaceChildren(); return; }
  slot.hidden = false;
  const { read } = s;
  // 嚴重的排前面（整份讀不了 → 有列沒算進報表 → 建議確認），同一級照原本順序
  const RANK = { fatal: 0, error: 1, warn: 2 };
  const fileIssues = [...(read.issues || []), ...(s.clean?.fileNotices || [])]
    .map((i, n) => [i, n]).sort((a, b) => (RANK[a[0].severity] ?? 3) - (RANK[b[0].severity] ?? 3) || a[1] - b[1]).map(([i]) => i);

  if (s.failed) {
    fill(slot, el('div', { class: 'file-card is-failed enter' },
      el('div', { class: 'file-head' },
        el('div', { class: 'file-id' }, el('span', { class: 'file-name' }, s.fileName || '（未命名檔案）'), el('span', { class: 'file-meta' }, '沒有讀進來')),
        el('span', { class: 'pill pill--bad' }, '需要重新匯出')),
      rulesNotice(),
      el('ul', { class: 'issue-list' }, fileIssues.filter((i) => i.severity === 'fatal').map((i, idx) => issueItem(i, idx)))));
    return;
  }

  const ov = s.report.empty ? null : s.report.overview;
  const m = read.meta;
  const pendingAll = s.clean.pending.filter((p) => p.scope === 'all').length;
  const reminders = s.clean.reminders.length + (s.report.empty ? 0 : s.report.remindersByDate.length);
  const enc = `${String(m.encoding).toLowerCase() === 'big5' ? 'Big5' : 'UTF-8'}${m.hadBom ? '（含 BOM）' : ''}`;
  const stat = (n, label, tone, href) => el(href ? 'a' : 'span', { class: `stat stat--${tone}`, href },
    el('span', { class: 'stat-n' }, fmtInt(n)), el('span', { class: 'stat-l' }, label));

  fill(slot, el('div', { class: 'file-card enter' },
    el('div', { class: 'file-head' },
      el('div', { class: 'file-id' },
        el('span', { class: 'file-name' }, s.fileName || '（未命名檔案）'),
        el('span', { class: 'file-meta' }, `${enc} · 讀檔 ${m.elapsedMs} 毫秒 · 欄位 20 欄`)),
      el('div', { class: 'stats' },
        stat(m.dataRows, '讀入', 'muted'),
        stat(ov ? ov.includedRows : 0, '算進報表', 'ok', '#sec-report'),
        stat(pendingAll, '沒有算進報表', pendingAll ? 'bad' : 'muted', '#sec-issues'),
        stat(reminders, '建議確認', reminders ? 'warn' : 'muted', '#sec-issues'))),
    fileIssues.length ? [rulesNotice(), el('ul', { class: 'issue-list' }, fileIssues.map((i, idx) => issueItem(i, idx)))] : null));
}

// ============================================================
// 渲染：月結報表
// ============================================================
function renderReport() {
  renderReportBody();
  // 計算規格 v2.3：H4（欄名缺少、改名或重複，照位置讀）的提示也放在報表最上方，直到重新上傳
  const s = session.state;
  // 整份沒算進報表時沒有數字可以錯，不放這塊（欄名提示仍在檔案摘要）
  const h4 = s && !s.failed && !s.clean.fileLevel && s.read.meta?.headerCase === 'H4' ? s.read.meta.headerMismatches : [];
  if (h4.length) {
    $('[data-slot="report"]').prepend(el('div', { class: 'callout callout--warn h4-banner' },
      el('strong', {}, `有 ${h4.length} 個欄名和 ERP 訂單明細不同，已照欄位順序讀取。`),
      h4.length < 3 ? el('ul', { class: 'h4-list' }, h4.map((t) => el('li', {}, t))) : detailsList(h4),
      el('span', {}, '請打開檔案確認這幾欄的內容；如果欄位其實搬過位置，下面的數字會全部錯，請在 ERP 重新匯出「訂單明細」再上傳。')));
  }
}

function renderReportBody() {
  const slot = $('[data-slot="report"]');
  const note = $('[data-slot="closing-note"]');
  const s = session.state;
  const input = $('[data-closing]');
  const reset = $('[data-closing-reset]');
  if (!s || s.failed) { slot.replaceChildren(); note.replaceChildren(); return; }
  input.value = s.closingDate || '';
  input.disabled = !!s.clean.fileLevel; // 一列都沒辦法算時，改基準日也不會有數字
  reset.hidden = s.closingDate === s.clean.defaultClosingDate;
  const r = s.report;

  fill(note, s.clean.latestOrderDate
    ? `預設是檔案裡最晚單據日期（${s.clean.latestOrderDate}）所在月份的最後一天。改了基準日，下面所有數字會立刻重算。`
    : '這份檔案沒有讀得懂的單據日期，所以沒有預設基準日。');

  if (s.clean.fileLevel) {
    // 計算規格 v2.3 5-1b：不顯示空白報表；提示只有上方檔案摘要那一則，這裡只說明為什麼沒有報表
    fill(slot, el('p', { class: 'report-none enter' }, '這份檔案沒有算進報表，所以沒有月結報表。原因和要做什麼，請看上方檔案摘要的提示。'));
    return;
  }
  if (r.empty) {
    fill(slot, el('div', { class: 'callout callout--warn enter' },
      el('strong', {}, `基準日 ${r.closingDate} 之前沒有任何訂單，請把基準日往後調。`),
      el('span', {}, `檔案裡最晚的單據日期是 ${s.clean.latestOrderDate}。`)));
    return;
  }
  const ov = r.overview;
  const codes = s.codes;
  const cust = (key) => s.clean.customers.get(key);

  // ---------- KPI ----------
  const base = ov.base;
  const prev = ov.prev;
  const marginDelta = prev && prev.rows && base.rows && base.margin != null && prev.margin != null ? (base.margin - prev.margin) * 100 : null;
  const kpi = (label, valueNode, unit, delta, deltaTone, noteText, i) => el('div', { class: `kpi${deltaTone ? ` kpi--${deltaTone}` : ''}`, style: { '--i': String(i) } },
    el('div', { class: 'kpi-label' }, label),
    el('div', { class: 'kpi-value' }, valueNode, unit ? el('span', { class: 'unit' }, unit) : null),
    delta ? el('div', { class: 'kpi-delta' }, delta) : null,
    noteText ? el('div', { class: 'kpi-note' }, noteText) : null);
  const revNode = el('span', { class: 'num' });
  const odNode = el('span', { class: 'num' });
  const kpis = el('div', { class: 'kpis' },
    kpi(`${r.baseMonth} 收入`, revNode, '元', prev && prev.rows ? `上月 ${fmtMoney(prev.revenue)} 元` : null, null, `成本 ${fmtMoney(base.cost)} 元 · 毛利 ${fmtMoney(base.profit)} 元`, 0),
    kpi(`${r.baseMonth} 毛利率`, el('span', { class: 'num' }, base.rows ? (fmtPct(base.margin) ?? '不適用') : '無交易'), null,
      marginDelta == null ? null : `較上月 ${pointsTxt(marginDelta)}`, marginDelta == null ? null : marginDelta < 0 ? 'down' : 'up', `期間平均 ${fmtPct(ov.totalMargin) ?? '不適用'}${base.negative ? ' · 基準月收入為負，毛利率僅供參考' : ''}`, 1),
    kpi('毛利異常客戶', el('span', { class: 'num' }, String(r.marginAlerts.length)), '家', null, r.marginAlerts.length ? 'warn' : null, base.rows ? `共 ${ov.customers} 家有交易` : `${r.baseMonth} 沒有任何交易，無法判斷`, 2),
    kpi('逾期帳款', odNode, '元', null, r.overdue.length ? 'warn' : null, r.overdue.length ? `${r.overdue.length} 家客戶 · ${r.overdueLines} 筆明細` : '到基準日沒有逾期', 3));
  countUp(revNode, base.revenue, fmtMoney);
  countUp(odNode, r.overdueTotal, fmtMoney);

  // ---------- 範圍說明（白話固定句） ----------
  const scope = el('ul', { class: 'scope-lines' },
    el('li', {}, `期間 ${r.months[0]} ～ ${r.baseMonth}，基準日 ${r.closingDate}。讀入 ${fmtInt(s.read.meta.dataRows)} 列，算進報表 ${fmtInt(ov.includedRows)} 列。`),
    ov.pendingAllRows ? el('li', { class: 'is-bad' }, `有 ${ov.pendingAllRows} 列沒有算進報表，未稅金額合計約 ${fmtMoney(ov.pendingAmount)} 元${ov.pendingAmountUnknown ? `（另有 ${ov.pendingAmountUnknown} 列的金額讀不出來）` : ''}。`, el('a', { href: '#sec-issues' }, '看是哪幾列')) : null,
    ov.pendingOverdueRows ? el('li', { class: 'is-warn' }, `有 ${ov.pendingOverdueRows} 列有算進收入和毛利，但沒有算進逾期判斷。`, el('a', { href: '#sec-issues' }, '看是哪幾列')) : null,
    ov.afterBase ? el('li', { class: 'is-muted' }, RESULT.afterBase.replace('{n}', ov.afterBase)) : null);

  // ---------- 全公司逐月 ----------
  const companyRows = r.companyMonthly.map((m) => el('tr', { class: m.month === r.baseMonth ? 'is-base' : null },
    el('th', { scope: 'row', class: 'mono' }, m.month),
    el('td', { class: 'r' }, m.rows ? money(m.revenue) : el('span', { class: 'na' }, '無交易')),
    el('td', { class: 'r' }, m.rows ? money(m.cost) : '—'),
    el('td', { class: 'r' }, m.rows ? money(m.profit) : '—'),
    el('td', { class: 'r' }, m.rows ? [pctCell(m.margin), negNote(m.negative)] : el('span', { class: 'na' }, '無交易'))));
  const companyFoot = el('tr', {},
    el('th', { scope: 'row' }, '期間合計'),
    el('td', { class: 'r' }, money(ov.totalRevenue)), el('td', { class: 'r' }, money(ov.totalCost)),
    el('td', { class: 'r' }, money(ov.totalRevenue - ov.totalCost)), el('td', { class: 'r' }, pctCell(ov.totalMargin)));

  // ---------- 毛利異常 ----------
  const alertRows = r.marginAlerts.map((a) => {
    const c = cust(a.key);
    return el('tr', { class: 'is-clickable', tabindex: '0', 'data-goto-cust': a.key, title: '看這家客戶的逐月毛利率' },
      el('td', {}, custLabel(c.displayName, codes.get(a.key), c.otherNames)),
      el('td', { class: 'r' }, money(a.baseRevenue)),
      el('td', { class: 'r' }, pctCell(a.baseMargin), negNote(a.baseNegative)),
      el('td', { class: 'r' }, a.compMargin == null ? el('span', { class: 'na' }, '無比較資料') : [pctCell(a.compMargin), negNote(a.compNegative)]),
      el('td', { class: `r ${a.change != null && a.change < 0 ? 'is-down' : ''}` }, el('span', { class: 'delta num' }, pointsTxt(a.change))),
      el('td', {}, el('span', { class: 'tags' }, a.ruleA ? el('span', { class: 'tag tag--bad' }, '掉幅') : null, a.ruleB ? el('span', { class: 'tag tag--warn' }, '偏低') : null)));
  });

  // ---------- 各客戶逐月 ----------
  const matrixRows = r.custMonthly.map((c) => el('tr', { 'data-cust': c.key },
    el('td', { class: 'sticky-col' }, custLabel(c.name, codes.get(c.key), c.otherNames)),
    el('td', { class: 'r' }, money(c.periodRevenue)),
    c.cells.map((x) => el('td', { class: `r cell cell--${x.state}${x.month === r.baseMonth ? ' is-base' : ''}` },
      x.state === 'none' ? el('span', { class: 'na' }, '無交易') : x.state === 'na' ? el('span', { class: 'na' }, '不適用') : pctCell(x.margin),
      x.change != null ? el('span', { class: `chg ${x.change < 0 ? 'is-down' : x.change > 0 ? 'is-up' : ''}`, title: x.changeNegative ? '這格或前一個月收入為負，變化僅供參考' : null }, fmtPoints(x.change)) : null,
      negNote(x.negative || x.changeNegative)))));

  // ---------- 逾期 ----------
  const labels = bucketLabels();
  const maxAmt = Math.max(1, ...r.overdue.map((g) => g.amount));
  const overdueList = el('ul', { class: 'overdue' }, r.overdue.map((g, i) => {
    const sev = g.maxDays > OVERDUE_BUCKETS[1] ? 'high' : g.maxDays > OVERDUE_BUCKETS[0] ? 'mid' : 'low';
    return el('li', { class: `od sev-${sev}`, style: { '--i': String(i) } },
      el('details', {},
        el('summary', {},
          el('span', { class: 'od-who' }, custLabel(g.name, codes.get(g.key))),
          el('span', { class: 'od-bar', 'aria-hidden': 'true' }, el('span', { class: 'bar-fill', style: { '--w': `${Math.max(4, (g.amount / maxAmt) * 100)}%` } })),
          el('span', { class: 'od-days num', title: '最長逾期天數' }, `${g.maxDays} 天`),
          el('span', { class: 'od-amt num' }, fmtMoney(g.amount)),
          el('span', { class: 'chev', 'aria-hidden': 'true' })),
        el('div', { class: 'od-detail' },
          el('div', { class: 'od-facts' },
            el('span', {}, `${g.lines} 筆明細 · ${g.orders.length} 張訂單`),
            el('span', { class: 'buckets' }, labels.map((l, bi) => el('span', { class: `bucket${g.buckets[bi] ? ' has' : ''}` }, el('b', {}, String(g.buckets[bi])), l)))),
          el('dl', { class: 'contact' },
            el('div', {}, el('dt', {}, '聯絡人'), el('dd', {}, g.contact.contact || '（空白）')),
            el('div', {}, el('dt', {}, '電話'), el('dd', { class: 'mono' }, g.contact.phone || '（空白）')),
            el('div', {}, el('dt', {}, 'Email'), el('dd', {}, g.contact.email || '（空白）'))),
          el('p', { class: 'local-only' }, '聯絡資料只在這台電腦顯示，不會進交接包。'),
          table(['訂單單號', '單據日期', '帳款到期日', '收款日期', { text: '未稅金額', class: 'r' }, { text: '逾期天數', class: 'r' }],
            g.orders.flatMap((o) => o.lines.map((l, li) => el('tr', { class: li === 0 ? 'grp-first' : null },
              el('td', { class: 'mono' }, li === 0 ? o.orderNo : ''),
              el('td', { class: 'mono' }, l.orderDate), el('td', { class: 'mono' }, l.dueDate),
              el('td', { class: 'mono' }, l.paidDate || '未收款'),
              el('td', { class: 'r' }, money(l.amount)), el('td', { class: 'r num' }, String(l.days))))), { class: 'tbl--compact' }))));
  }));

  // ---------- 低於成本 ----------
  const belowBlocks = r.belowCost.map((o) => el('div', { class: 'order' },
    el('div', { class: 'order-head' },
      el('span', { class: 'mono order-no' }, o.orderNo),
      el('span', { class: 'order-cust' }, o.custName, el('span', { class: 'code' }, codes.get(o.custKey))),
      el('span', { class: 'order-sum' }, '毛利 ', money(o.profit), ' 元')),
    table(['單據日期', '品號', '品名', { text: '數量', class: 'r' }, { text: '單價', class: 'r' }, { text: '單位成本', class: 'r' }, { text: '該列毛利', class: 'r' }, { text: '毛利率', class: 'r' }],
      o.lines.map((l) => el('tr', {},
        el('td', { class: 'mono' }, l.orderDate), el('td', { class: 'mono' }, l.itemNo ?? ''), el('td', {}, l.itemName ?? ''),
        el('td', { class: 'r num' }, fmtPrice(l.qty)),
        el('td', { class: 'r' }, el('span', { class: 'num' }, fmtPrice(l.unitPriceUsed)), l.priceBackfilled ? el('span', { class: 'tag tag--muted', title: '單價空白，用未稅金額÷數量推算' }, '回推') : null),
        el('td', { class: 'r num' }, fmtPrice(l.unitCost)),
        el('td', { class: 'r' }, money(l.profit)),
        el('td', { class: 'r' }, pctCell(l.margin)))), { class: 'tbl--compact' })));

  fill(slot,
    kpis, scope,
    block('全公司逐月概況', '收入＝Σ未稅金額；成本＝Σ數量×單位成本', table(['月份', { text: '收入', class: 'r' }, { text: '成本', class: 'r' }, { text: '毛利', class: 'r' }, { text: '毛利率', class: 'r' }], companyRows, { foot: companyFoot })),
    block('毛利異常客戶', `基準月比前 ${r.compMonths.length} 個月合併低 5 個百分點以上，或基準月低於 10%`,
      r.marginAlerts.length
        ? table(['客戶', { text: `${r.baseMonth} 收入`, class: 'r' }, { text: `${r.baseMonth} 毛利率`, class: 'r' }, { text: `${r.compMonths[0]}～${r.compMonths.at(-1)} 毛利率`, class: 'r' }, { text: '變化', class: 'r' }, '符合條件'], alertRows)
        : empty(base.rows ? '這個基準月沒有毛利異常的客戶。' : `基準月 ${r.baseMonth} 沒有任何交易，所以無法判斷毛利異常（不是每家都正常）。可以把基準日改到有交易的月份再看。`)),
    block('各客戶逐月毛利率', '每格下方的小字是和前一個月比的變化（個百分點）',
      table(['客戶', { text: '期間收入', class: 'r' }, ...r.months.map((m) => ({ text: m, class: `r${m === r.baseMonth ? ' is-base' : ''}` }))], matrixRows, { class: 'tbl--matrix', wrapClass: 'scroll-x' })),
    el('div', { class: 'two' },
      block('逾期帳款', `到基準日仍未收款，且到期日早於 ${r.closingDate}`, r.overdue.length ? [overdueList, el('p', { class: 'block-total' }, '合計 ', money(r.overdueTotal), ' 元')] : empty('到基準日沒有逾期帳款。')),
      block('低於成本明細', '單價（或回推單價）低於單位成本的明細，依訂單分組', r.belowCost.length ? el('div', { class: 'orders scroll-x' }, belowBlocks) : empty('期間內沒有低於成本的明細。'))));
}

// ============================================================
// 渲染：資料檢查
// ============================================================
function renderIssues() {
  const slot = $('[data-slot="issues"]');
  const s = session.state;
  if (!s || s.failed) { slot.replaceChildren(); return; }
  const pending = s.clean.pending;
  const reminders = [...s.clean.reminders, ...(s.report.empty ? [] : s.report.remindersByDate)];

  const pendingItems = pending.map((p, idx) => el('li', { class: `issue issue--${p.scope === 'all' ? 'bad' : 'warn'}`, style: { '--i': String(Math.min(idx, 12)) } },
    el('div', { class: 'issue-where' },
      el('span', { class: 'issue-row' }, p.excelRow ? `第 ${p.excelRow} 列` : '整份檔案'),
      el('span', { class: `scope scope--${p.scope}` }, SCOPE_LABEL[p.scope])),
    el('div', {},
      keyFields(p.key),
      p.reasons.map((r) => issueBody(r, { showResult: false })),
      el('p', { class: 'issue-line issue-result' }, el('span', { class: 'issue-lbl' }, '結果'), el('span', { class: 'issue-txt' }, p.reasons[0].result)))));

  const reminderItems = reminders.map((i, idx) => issueItem(i, idx, keyFields(i.key || {})));
  const pendingAll = pending.filter((p) => p.scope === 'all').length;

  fill(slot,
    rulesNotice(),
    el('details', { class: 'issue-group', open: pending.length > 0 && pending.length <= 30 && s.clean.fileLevel !== 'noDates' },
      el('summary', {},
        el('span', { class: 'ig-title' }, UI_WORDS.pendingTitle, el('small', {}, `（${UI_WORDS.pendingSub}）`)),
        el('span', { class: `count${pending.length ? ' count--bad' : ''}` }, `${pending.length} 列`),
        el('span', { class: 'chev', 'aria-hidden': 'true' })),
      s.clean.fileLevel === 'noDates'
        // 計算規格 v2.3 5-1b：所有單據日期都讀不出來時不逐列洗版，逐列明細放在收合的技術檢查資訊
        ? el('p', { class: 'ig-note' }, `這 ${pending.length} 列的單據日期都讀不出來，原因和要做什麼請看上方檔案摘要的提示。逐列明細放在頁面最下方的「技術檢查資訊」。`)
        : pending.length
        ? [el('p', { class: 'ig-note' }, `其中 ${pendingAll} 列完全沒有算進報表、${pending.length - pendingAll} 列只沒有算進逾期判斷。請回 ERP 修正後重新匯出，再上傳一次。`),
          el('ul', { class: 'issue-list' }, pendingItems)]
        : empty('每一列都有算進報表。')),
    el('details', { class: 'issue-group' },
      el('summary', {},
        el('span', { class: 'ig-title' }, UI_WORDS.reminderTitle),
        el('span', { class: `count${reminders.length ? ' count--warn' : ''}` }, `${reminders.length} 筆`),
        el('span', { class: 'chev', 'aria-hidden': 'true' })),
      reminders.length
        ? [el('p', { class: 'ig-note' }, '這些列有算進報表，數字照算；只是看起來和平常不太一樣，建議到 ERP 確認。'), el('ul', { class: 'issue-list' }, reminderItems)]
        : empty('沒有需要確認的項目。')));
}

// ============================================================
// 渲染：交接包
// ============================================================
function renderHandoff() {
  const slot = $('[data-slot="handoff"]');
  const start = $('[data-slot="handoff-start"]');
  const s = session.state;
  const btn = $('[data-make-handoff]');
  if (!s || s.failed) { slot.replaceChildren(); start.hidden = false; return; }
  btn.disabled = s.report.empty;
  if (!s.handoff) { slot.replaceChildren(); start.hidden = false; btn.textContent = '產生 AI 交接包'; return; }
  start.hidden = !!s.handoff && !s.handoffStale;
  btn.textContent = s.handoffStale ? '用新的基準日重新產生' : '產生 AI 交接包';

  const h = s.handoff;
  if (s.handoffStale) {
    // 過期：舊全文不留在畫面上（避免被選取複製），只留說明和上方「用新的基準日重新產生」
    fill(slot, el('div', { class: 'handoff-wrap enter is-stale' },
      el('div', { class: 'callout callout--warn' },
        el('strong', {}, '已過期，舊的交接包已收起來'),
        el('span', {}, `這份交接包是用基準日 ${h.closingDate} 產生的，現在的基準日是 ${s.closingDate}。請按「用新的基準日重新產生」；把基準日改回 ${h.closingDate}，原本那份就會再出現。`))));
    return;
  }
  const c = s.check;
  const checkBox = (() => {
    if (c.level === 'green') {
      return el('div', { class: 'check check--ok' }, el('span', { class: 'check-ico', 'aria-hidden': 'true' }),
        el('div', {}, el('strong', {}, '自我檢查通過'), el('p', {}, greenMessage(c.total)),
          c.notes.length ? el('p', { class: 'check-sub' }, `另外：固定說明文字裡有 ${c.notes.length} 個數字剛好和某個單價或單位成本相同（第 ${[...new Set(c.notes.map((n) => n.line))].join('、')} 行）。那是寫死的說明文字，不是這次的資料。`) : null));
    }
    const list = (items) => el('ul', { class: 'check-list' }, items.map((x) => el('li', {}, `第 ${x.line} 行：${x.group}（${x.field}）${x.inFixedText ? '，出現在固定說明文字中' : ''}`)));
    if (c.level === 'red') {
      return el('div', { class: 'check check--bad' }, el('span', { class: 'check-ico', 'aria-hidden': 'true' }),
        el('div', {}, el('strong', {}, '發現原始資料'), el('p', {}, '交接包裡出現了這次上傳檔案的原始值。請先看清楚再決定要不要交給 AI；複製或下載前會再問一次。'), list(c.red)));
    }
    // 只有數字巧合：安全結論照樣放第一句，巧合降成次要說明（POC範圍 第 37、88 行；交接包規格第六節）
    return el('div', { class: 'check check--ok' }, el('span', { class: 'check-ico', 'aria-hidden': 'true' }),
      el('div', {}, el('strong', {}, '自我檢查：沒有發現原始資料'), el('p', {}, conclusionMessage(c)),
        el('details', { class: 'check-minor' },
          el('summary', {}, coincidenceMessage(c)),
          list(c.yellow)),
        c.notes.length ? el('p', { class: 'check-sub' }, `另外：固定說明文字裡有 ${c.notes.length} 個數字剛好和某個單價或單位成本相同（第 ${[...new Set(c.notes.map((n) => n.line))].join('、')} 行）。那是寫死的說明文字，不是這次的資料。`) : null));
  })();

  const pre = el('pre', { class: 'handoff-pre', tabindex: '0', 'aria-label': '交接包全文' });
  pre.textContent = h.text; // 只產生一次的字串，畫面／複製／下載都用它

  fill(slot, el('div', { class: 'handoff-wrap enter' },
    checkBox,
    el('div', { class: 'term' },
      el('div', { class: 'term-bar' },
        el('span', { class: 'dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i')),
        el('span', { class: 'term-name' }, handoffFileName(h.closingDate)),
        el('span', { class: 'term-meta' }, `${h.stats.lines} 行 · ${fmtInt(h.stats.chars)} 字 · ${h.stats.customers} 個代號`),
        el('span', { class: 'term-actions' },
          el('button', { type: 'button', class: 'btn btn-primary', 'data-copy-handoff': '' }, '一鍵複製'),
          el('button', { type: 'button', class: 'btn btn-ghost', 'data-download-handoff': '' }, '下載 .txt'))),
      pre)));
}

async function guardRed(action) {
  const s = session.state;
  if (s.check?.level !== 'red') return true;
  return confirmDialog('交接包裡發現原始資料', `自我檢查在交接包裡找到 ${s.check.red.length} 處原始值（見交接包上方的紅色清單）。確定要${action}嗎？`, `仍要${action}`);
}

async function onCopyHandoff() {
  const s = session.state;
  if (!s?.handoff || s.handoffStale) return;
  if (!(await guardRed('複製'))) return;
  const ok = await copyText(s.handoff.text);
  toast(ok ? '已複製交接包，可以貼到公司核准的 AI 工具了' : '這個瀏覽器擋住了一鍵複製，請點一下交接包全文，按 Ctrl＋A 全選、Ctrl＋C 複製', ok ? 'ok' : 'warn');
}

async function onDownloadHandoff() {
  const s = session.state;
  if (!s?.handoff || s.handoffStale) return;
  if (!(await guardRed('下載'))) return;
  // UTF-8（不加 BOM）、換行一律 LF；內容就是畫面上那一個字串
  const blob = new Blob([new TextEncoder().encode(s.handoff.text)], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: handoffFileName(s.handoff.closingDate) });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('已下載交接包');
}

// ============================================================
// 渲染：貼回還原
// ============================================================
function renderRestore(result) {
  const slot = $('[data-slot="restore"]');
  if (!result) { slot.replaceChildren(); return; }
  if (!result.ok) {
    fill(slot, el('div', { class: 'callout callout--warn enter' }, el('strong', {}, result.message)));
    return;
  }
  const out = el('div', { class: 'restore-out', tabindex: '0', 'aria-label': '還原後的回覆' });
  for (const seg of result.segments) {
    if (seg.type === 'text') out.append(document.createTextNode(seg.text));
    else if (seg.type === 'restored') out.append(el('mark', { class: 'rs', title: `原代號 ${seg.original}`, tabindex: '0', 'data-code': seg.code }, seg.name));
    else out.append(el('span', { class: 'unk', title: '這次的對照表裡沒有這個代號，原樣保留' }, seg.original, el('small', {}, '查無此代號')));
  }
  const sm = result.summary;
  fill(slot, el('div', { class: 'restore-result enter' },
    el('div', { class: 'restore-sum' },
      el('p', { class: 'restore-line' },
        el('span', { class: `restore-badge${sm.unknown.length ? ' has-unknown' : ''}` }, sm.restored ? `${sm.restored} 處` : '0 處'),
        summaryText(sm)),
      sm.sensitive ? el('p', { class: 'restore-sens' }, RESTORE_MESSAGES.sensitive) : null,
      el('button', { type: 'button', class: 'btn btn-ghost', 'data-copy-restore': '' }, '複製還原後文字')),
    out,
    el('p', { class: 'hint restore-foot' }, '已還原的地方以淡底色標示，滑過或點一下可以看原本的代號。還原結果不會存起來，關閉分頁就消失。')));
}

function updateReplyCount() {
  const v = $('[data-reply]').value;
  $('[data-reply-count]').textContent = `${fmtInt(v.length)} 字`;
}

// ============================================================
// 渲染：技術檢查資訊（給測試人員）
// ============================================================
/** 計算規格 v2.2 欄名判斷 H1～H4（技術檢查面板用） */
const HEADER_CASE = {
  H1: 'H1：20 個欄名對得上，順序相同',
  H2: 'H2：20 個欄名對得上，順序不同 → 照欄名對應讀取',
  H3: 'H3：欄數不是 20 → 整份不讀',
  H4: 'H4：有欄名缺少、多出、改名或重複 → 照欄位順序讀取',
};

function renderTech() {
  const slot = $('[data-slot="tech"]');
  if (!slot) return;
  const s = session.state;
  const m = s?.read?.meta;
  const csp = cspStatus();
  const storage = storageCount();
  const items = [
    ['讀入總列數', m ? fmtInt(m.totalRecords ?? m.dataRows) : '—'],
    ['資料列', m ? fmtInt(m.dataRows) : '—'],
    ['空白列（不算進報表）', m ? fmtInt(m.blankRows) : '—'],
    ['欄數不符列', m ? fmtInt(m.columnMismatchRows) : '—', m?.columnMismatchRows ? 'warn' : null],
    ['編碼與 BOM', m ? `${String(m.encoding).toLowerCase() === 'big5' ? 'Big5' : 'UTF-8'} · ${m.hadBom ? '有 BOM' : '無 BOM'}` : '—'],
    ['欄名判斷', m?.headerCase ? HEADER_CASE[m.headerCase] : '—', m?.headerCase === 'H4' || m?.headerCase === 'H3' ? 'warn' : null],
    ['欄名對應', m?.headerMap ? m.headerMap.map((h) => `${h.label}→第 ${h.filePos} 欄${h.ok ? '' : `（檔案裡是「${h.got || '空白'}」）`}`).join('、') : '—', null, 'wide'],
    ['民國年轉換', m ? `${fmtInt(m.rocDates)} 格` : '—'],
    ['全形轉半形', m ? `${fmtInt(m.fullWidthValues)} 格` : '—'],
    ['處理時間', s && !s.failed ? `讀檔 ${s.timing.readMs} · 清洗 ${s.timing.cleanMs} · 計算 ${s.timing.reportMs} 毫秒` : '—'],
    ['對外連線次數', String(net.outbound), net.outbound ? 'bad' : 'ok'],
    ['被擋下的連線', String(net.blocked), net.blocked ? 'warn' : 'ok'],
    ['內容安全政策', csp.text, csp.on ? 'ok' : 'warn'],
    ['本網站寫入瀏覽器儲存', `${storage} 次`, storage ? 'bad' : 'ok'],
    ['這個網址已有的瀏覽器資料', existingStorageEntries() ? `${existingStorageEntries()} 筆（不是本網站寫的，可能來自瀏覽器擴充功能）` : '0 筆', existingStorageEntries() ? 'warn' : 'ok'],
    ['統編檢查碼不符', s && !s.failed ? `${s.clean.stats.checksumFail} 家（只計數，不影響計算）` : '—'],
    ['未預期錯誤', m ? `${fmtInt(m.unexpected)} 次` : '—', m?.unexpected ? 'bad' : null],
    ['代號數', s && !s.failed ? `${s.codes.size} 個（只在這個分頁的記憶體）` : '—'],
    ['自我檢查比對', s?.check ? `${CHECK_GROUPS.map((g) => `${g.label} ${s.check.counts[g.id]}`).join('、')}、${PRICE_GROUP.label} ${s.check.counts.price} 個值` : '尚未產生交接包'],
    ['畫面主題', ENABLED_THEMES.length > 1 ? `${THEMES[document.documentElement.dataset.theme] || ''}（不存進瀏覽器；重新整理回到預設）` : `${THEMES[document.documentElement.dataset.theme] || ''}（目前只提供這一種）`],
    ['版本', APP_VERSION],
  ];
  const tech = [];
  if (s?.read?.issues) for (const i of s.read.issues) if (i.techDetail) tech.push(`第 ${i.excelRow ?? '—'} 列：${i.techDetail}`);
  if (s?.read?.rows) for (const r of s.read.rows) if (r.rowIssue?.techDetail) tech.push(`第 ${r.excelRow} 列：${r.rowIssue.techDetail}`);
  fill(slot,
    el('dl', { class: 'tech-grid' }, items.map(([k, v, tone, wide]) => el('div', { class: wide ? 'is-wide' : null }, el('dt', {}, k), el('dd', { 'data-tone': tone || null }, v)))),
    tech.length ? el('pre', { class: 'tech-detail' }, tech.join('\n')) : null,
    s?.clean?.dateFailRows?.length
      ? el('div', { class: 'tech-rows' }, el('p', {}, `單據日期讀不出來的列（${s.clean.dateFailRows.length} 列）`),
        el('pre', {}, s.clean.dateFailRows.map((r) => `第 ${r.excelRow} 列：「${r.raw || '（空白）'}」`).join('\n')))
      : null,
    el('p', { class: 'tech-note' }, '原始資料、整理後的資料與代號對照表只放在這個分頁的記憶體；不寫入 localStorage、sessionStorage、IndexedDB 或 Cookie。'));
}

// ============================================================
// 步驟導覽狀態
// ============================================================
function renderSteps() {
  const s = session.state;
  const ok = s && !s.failed;
  const done = {
    upload: !!s && !s.failed,
    report: ok && !s.report.empty,
    issues: ok,
    handoff: ok && !!s.handoff && !s.handoffStale,
    restore: ok && !!s.restore,
  };
  for (const li of $$('.steps li')) li.dataset.done = String(!!done[li.dataset.step]);
  const notes = {
    upload: ok ? s.fileName : s?.failed ? '檔案沒有讀進來' : 'ERP 訂單明細 CSV',
    report: ok && !s.report.empty ? `基準日 ${s.closingDate}` : '毛利、逾期、低於成本',
    issues: ok ? `沒算進 ${s.clean.pending.length} 列 · 確認 ${s.clean.reminders.length + (s.report.empty ? 0 : s.report.remindersByDate.length)} 筆` : '沒算進報表的列與原因',
    handoff: ok && s.handoff ? (s.handoffStale ? '已過期，請重新產生' : `已產生 · ${s.check.level === 'green' ? '檢查通過' : s.check.level === 'red' ? '發現原始資料' : '檢查通過，有數字巧合'}`) : '只有代號與彙總數字',
    restore: ok && s.restore ? `還原 ${s.restore.summary.restored} 處` : '代號換回客戶名稱',
  };
  for (const [k, v] of Object.entries(notes)) { const n = $(`[data-step-note="${k}"]`); if (n) n.textContent = v; }
}

function watchSections() {
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const id = e.target.id.replace('sec-', '');
      for (const li of $$('.steps li')) li.classList.toggle('is-current', li.dataset.step === id);
    }
  }, { rootMargin: '-35% 0px -55% 0px' });
  for (const sec of $$('.sec')) io.observe(sec);
}

// ============================================================
// 全部重畫
// ============================================================
function renderAll() {
  const s = session.state;
  const has = !!s && !s.failed;
  for (const sec of $$('[data-needs-data]')) sec.hidden = !has;
  document.documentElement.dataset.loaded = String(has);
  renderFile();
  renderReport();
  renderIssues();
  renderHandoff();
  renderRestore(has ? s.restore : null);
  renderSteps();
  renderTech();
}

// ============================================================
// 事件
// ============================================================
function bind() {
  const zone = $('[data-dropzone]');
  const input = $('[data-file]');
  input.tabIndex = -1;
  input.addEventListener('change', () => { handleFile(input.files[0]); input.value = ''; });
  zone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } });
  for (const ev of ['dragenter', 'dragover']) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('is-over'); });
  for (const ev of ['dragleave', 'drop']) zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('is-over'); });
  zone.addEventListener('drop', (e) => handleFile(e.dataTransfer?.files?.[0]));
  // 拖到頁面其他地方不要讓瀏覽器直接打開檔案
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  // 切換按鈕目前不在畫面上（恢復方法見 ENABLED_THEMES），這行找不到按鈕就不會綁任何事件
  for (const b of $$('[data-theme-btn]')) b.addEventListener('click', () => setTheme(b.dataset.themeBtn));

  $('[data-closing]').addEventListener('change', (e) => {
    const v = e.target.value;
    if (!v) return;
    session.setClosingDate(v);
    renderAll();
  });
  $('[data-closing-reset]').addEventListener('click', () => {
    const s = session.state;
    if (!s) return;
    session.setClosingDate(s.clean.defaultClosingDate);
    renderAll();
  });

  $('[data-make-handoff]').addEventListener('click', () => {
    try {
      session.generateHandoff();
    } catch (err) {
      toast(err.leaks ? '交接包裡出現不應外流的資料，已擋下，沒有產生。' : '產生交接包時發生問題，請重新整理後再試一次。', 'bad');
      return;
    }
    renderAll();
    $('#sec-handoff').scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
  });

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-copy-handoff],[data-download-handoff],[data-copy-restore],[data-goto-cust]');
    if (!t) return;
    if (t.matches('[data-copy-handoff]')) onCopyHandoff();
    else if (t.matches('[data-download-handoff]')) onDownloadHandoff();
    else if (t.matches('[data-copy-restore]')) {
      const r = session.state?.restore;
      if (r) copyText(r.copyText).then((ok) => toast(ok ? '已複製還原後文字' : '這個瀏覽器擋住了一鍵複製，請自己選取還原後的文字再複製', ok ? 'ok' : 'warn'));
    } else if (t.matches('[data-goto-cust]')) gotoCustomer(t.dataset.gotoCust);
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target.closest?.('[data-goto-cust]');
    if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); gotoCustomer(t.dataset.gotoCust); }
  });

  const reply = $('[data-reply]');
  reply.addEventListener('input', updateReplyCount);
  $('[data-restore]').addEventListener('click', () => {
    const r = session.restore(reply.value);
    renderRestore(r);
    renderSteps();
  });

  $('[data-clear]').addEventListener('click', async () => {
    if (!session.state && !$('[data-reply]').value) { toast('目前沒有資料'); return; }
    const ok = await confirmDialog('清除這次資料', '上傳的檔案、報表、交接包、代號對照表和還原結果都會從這個分頁清掉。清掉之後，之前的交接包代號就無法再還原。', '清除');
    if (!ok) return;
    session.clear();
    reply.value = '';
    updateReplyCount();
    renderAll();
    window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
    toast('已清除這次資料');
  });

  $('[data-tech]').addEventListener('toggle', renderTech);
}

function gotoCustomer(key) {
  const row = document.querySelector(`tr[data-cust="${CSS.escape(key)}"]`);
  if (!row) return;
  row.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
  row.classList.remove('is-flash');
  void row.offsetWidth;
  row.classList.add('is-flash');
}

export function boot() {
  setTheme(DEFAULT_THEME);
  document.documentElement.classList.add('is-ready');
  watchStorage();
  watchNetwork();
  bind();
  renderAll();
  updateLive();
  setInterval(updateLive, 3000);
}
