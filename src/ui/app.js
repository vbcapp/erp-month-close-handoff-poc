// ============================================================
// 畫面：上傳 → 清洗 → 計算 → 月結報表 → 產生交接包 → 貼回還原
// ------------------------------------------------------------
// 所有使用者給的內容（CSV 文字、AI 回覆）一律用文字節點放進畫面。
// ============================================================

import { APP_VERSION, OVERDUE_BUCKETS, MARGIN_ALERT } from '../config.js';
import { RULES_NOTICE, SCOPE_LABEL, RESULT, UI_WORDS } from '../issueText.js';
import { fmtMoney, fmtPct, fmtPoints, fmtPrice, fmtInt, roundHalfAway } from '../calc/util.js';
import { bucketLabels } from '../calc/report.js';
import { buildCompare, overdueAging, lossRanking, monthlyChartRows, monthlyHeadline, monthOverMonth, momText, belowAverage, wanText, wanOrLess, monthsLabel } from '../calc/charts.js';
import { handoffFileName, taipeiStamp } from '../handoff/buildHandoff.js';
import { selfCheck, greenMessage, conclusionMessage, coincidenceMessage, CHECK_GROUPS, PRICE_GROUP } from '../handoff/selfCheck.js';
import { summaryText, RESTORE_MESSAGES } from '../restore/restore.js';
import { createSession, parseFile, isSavable, storableHandoff } from '../session.js';
import { openStore, DB_NAME, DB_VERSION } from '../store/db.js';
import { saveUploadOrFallback, decisionData, replayDecision, STORE_MESSAGES } from '../store/persist.js';
import { el, $, $$, fill, reduceMotion } from './dom.js';
import { monthlyStack, dumbbell, monthShort } from './charts.js';
import { riskBlock, heatBlock } from './risk.js';
import { insightList, insightErrors } from './insights.js';
import { monthTitle, monthTitleWith, recordTitle, dayLabel, timeLabel, middleEllipsis, previewText, groupHistory, currentLabel, DECISION_PREVIEW_MAX } from './historyView.js';

const session = createSession();

// ============================================================
// 保存（儲存與代號規格 v2.5）
// ------------------------------------------------------------
// mode：'pending' 還在打開資料庫；'idb' 存在這台電腦的瀏覽器（IndexedDB）；'memory' 瀏覽器不讓存，只放記憶體
// 這個分頁開著哪一筆：sessionStorage 只存紀錄編號（5-4），不存任何檔案內容、名稱或代號
// ============================================================
const persist = {
  mode: 'pending',
  store: null,
  summary: null,
  history: [],
  decisions: [],
  notices: [], // { id, text, tone }
  replayMismatch: [], // 回看貼回還原紀錄時，重新還原和存下的文字不同（第六節）
  estimate: null,
  tableCounts: null,
  // v2.6 歷史紀錄抽屜
  codeSets: [], // 所有代號組（編號、建立時間）
  decsByUpload: new Map(), // 上傳紀錄編號 → 它的貼回還原紀錄（舊到新）
  listError: false, // 讀清單失敗
  viewing: null, // 這個分頁打開舊紀錄時：{ id, latestId, oldCodes }（第四節，只在打開那一刻判斷）
};
const OPEN_KEY = 'erp-month-close-handoff:open-record';
const CHANNEL_NAME = 'erp-month-close-handoff';
let channel = null;

function getOpenId() {
  try { return window.sessionStorage.getItem(OPEN_KEY); } catch { return null; }
}
function setOpenId(id) {
  try {
    if (id) window.sessionStorage.setItem(OPEN_KEY, id);
    else window.sessionStorage.removeItem(OPEN_KEY);
  } catch { /* 不能存就算了：重新整理會改開最新一筆 */ }
}

/** 另一個分頁的通知（BroadcastChannel：同一個網址的分頁之間在電腦內部傳話，不經過網路） */
function broadcast(type, id = null) {
  try { channel?.postMessage({ type, id }); } catch { /* 略過 */ }
}

function addNotice(text, tone = 'warn') {
  if (persist.notices.some((n) => n.text === text)) return;
  persist.notices.push({ id: `${Date.now()}-${Math.random()}`, text, tone });
  renderNotices();
}

// ============================================================
// 安全狀態：對外連線、被擋下的連線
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

/** 這個網址底下 localStorage 已經有的資料（本網站不寫 localStorage；有的話多半是瀏覽器擴充功能寫的） */
function localStorageEntries() {
  try { return window.localStorage.length; } catch { return 0; }
}

function cspStatus() {
  const meta = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
  if (!meta) return { on: false, text: '未啟用（開發模式）' };
  return { on: true, text: /connect-src 'none'/.test(meta.getAttribute('content') || '') ? '啟用：禁止對外連線' : '啟用' };
}

function updateLive() {
  const out = $('[data-live="outbound"]');
  out.textContent = String(net.outbound);
  out.dataset.tone = net.outbound ? 'bad' : 'ok';
  renderSaved();
  if ($('[data-tech]')?.open) renderTech();
}

/**
 * 頂列（10-1，v2.6 第二節）：對外連線｜目前：某月月結｜「已保存 N 筆紀錄」按鈕（打開抽屜）｜目前代號｜重置代號。
 * 只放記憶體時按鈕寫「這次不會保存」，照樣可以點；不顯示代號數與重置。手機版代號數與重置移到抽屜（CSS 控制）。
 * 每 3 秒會被呼叫一次，所以只改文字，不重建元素（不搶走焦點）。
 */
function renderSaved() {
  const idb = persist.mode === 'idb';
  const mem = persist.mode === 'memory';
  const sm = persist.summary;
  $('[data-hist-saved]').hidden = mem;
  $('[data-hist-memory]').hidden = !mem;
  $('[data-codes-top]').hidden = !idb;
  $('[data-reset-top]').hidden = !idb;
  setText($('[data-live="uploads"]'), idb && sm ? String(sm.uploads) : '—');
  setText($('[data-live="codes"]'), idb && sm ? String(sm.currentCodes) : '—');
  const cur = currentLabel(currentView());
  setText($('[data-current]'), cur);
  $('[data-current]').title = cur;
}

/** 頂列「目前」那一格要的資料；沒有打開任何紀錄時是 null */
function currentView() {
  const s = session.state;
  if (!s || s.failed) return null;
  return { mode: persist.mode, closingDate: s.closingDate, record: s.record };
}

function setText(node, text) {
  if (node && node.textContent !== text) node.textContent = text;
}

/** 重新讀頂列數字和歷史紀錄清單（另一個分頁改過也會跟著更新）；抽屜開著就跟著重畫 */
async function refreshMeta() {
  if (persist.mode !== 'idb') { renderSaved(); renderDrawer(); return; }
  try {
    const [summary, history, codeSets] = await Promise.all([persist.store.summary(), persist.store.listUploads(), persist.store.listCodeSets()]);
    const decsByUpload = await persist.store.decisionsByUpload(history.map((h) => h.id));
    Object.assign(persist, { summary, history, codeSets, decsByUpload, listError: false });
  } catch {
    persist.listError = true; // 頂列維持上一次的數字；抽屜顯示讀不出來（3-5）
  }
  renderSaved();
  renderDrawer();
  if ($('[data-tech]')?.open) renderTech();
}

// ============================================================
// 小元件
// ============================================================
const money = (x) => el('span', { class: `num${x < 0 ? ' neg' : ''}` }, fmtMoney(x));
const pctCell = (r) => (r == null ? el('span', { class: 'na' }, '不適用') : el('span', { class: `num${r < 0 ? ' neg' : ''}` }, fmtPct(r)));
/** 計算規格 4-8b：收入為負時毛利率照公式算，加註「收入為負（退貨大於銷貨），僅供參考」 */
const negNote = (isNeg) => (isNeg ? el('span', { class: 'neg-note', title: '收入為負（退貨大於銷貨），毛利率照公式算，僅供參考' }, '收入為負，僅供參考') : null);
const pointsTxt = (p) => (p == null ? '—' : `${fmtPoints(p)} 個百分點`);
/** 變化值的顏色看畫面上四捨五入後的數字（v2.7 1-4 小修）：顯示「0.0」不上色 */
const shownSign = (p) => Math.sign(roundHalfAway(p, 1));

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

/**
 * v3.1 月結報表的區塊＝收合卡片（本人 12/5：「每個區塊都變成 toggle，點擊才展開」，外觀同資料檢查的兩張卡片）。
 * 標題列是一顆 button（aria-expanded／aria-controls，Enter／Space 開關）：左邊標題、右邊一顆重點數字膠囊、最右邊箭頭。
 * 預設全部收合；同一筆紀錄裡（例如改基準日重算）記得哪幾張開著，換一筆紀錄（重新上傳、打開歷史紀錄）就全部收合。
 * 圖表收合時沒有尺寸：逐月圖、四象限都用 ResizeObserver，展開、寬度從 0 變成實際寬度時才量字寬並重擺（不會用 0 寬判斷）。
 * eyebrow：v3.0 標題改成一句結論時，原本的區塊名稱縮成標題上方的小字（眉標）。
 */
const cardState = { owner: null, open: new Set() };
function block(id, title, sub, body, { eyebrow = null, pill = null, tone = null, class: cls = 'block enter' } = {}) {
  const open = cardState.open.has(id);
  return el('section', { class: `${cls} rcard`, 'data-card': id },
    el('h3', { class: 'rcard-h' },
      el('button', { type: 'button', class: 'rcard-toggle', id: `rc-btn-${id}`, 'aria-expanded': open ? 'true' : 'false', 'aria-controls': `rc-panel-${id}`, 'data-card-toggle': id },
        el('span', { class: 'rcard-titles' },
          eyebrow ? el('span', { class: 'blk-eyebrow' }, eyebrow) : null,
          el('span', { class: 'blk-h' }, title)),
        pill ? el('span', { class: `count rcard-pill${tone ? ` count--${tone}` : ''}` }, pill) : null,
        el('span', { class: 'chev', 'aria-hidden': 'true' }))),
    el('div', { class: 'rcard-panel', id: `rc-panel-${id}`, role: 'region', 'aria-labelledby': `rc-btn-${id}`, hidden: !open },
      sub ? el('p', { class: 'hint rcard-hint' }, sub) : null,
      body));
}

/** 開／關一張卡片（記住狀態）；回傳開了沒有 */
function setCard(card, open) {
  const id = card.dataset.card;
  const btn = card.querySelector(':scope > .rcard-h > .rcard-toggle');
  const panel = card.querySelector(':scope > .rcard-panel');
  if (!btn || !panel) return false;
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  panel.hidden = !open;
  if (open) cardState.open.add(id); else cardState.open.delete(id);
  syncCardsAll();
  return open;
}
const reportCards = () => [...document.querySelectorAll('[data-slot="report"] [data-card]')];
/** 月結報表標題列右側「全部展開／全部收合」：全部都開著時寫「全部收合」 */
function syncCardsAll() {
  const btn = $('[data-cards-all]');
  if (!btn) return;
  const cards = reportCards();
  btn.hidden = !cards.length;
  const allOpen = cards.length > 0 && cards.every((c) => cardState.open.has(c.dataset.card));
  btn.textContent = allOpen ? '全部收合' : '全部展開';
}
/** 要捲到卡片裡的某一列時，先把那張卡片打開 */
function openCardOf(node) {
  const card = node?.closest?.('[data-card]');
  if (card && card.querySelector(':scope > .rcard-panel')?.hidden) setCard(card, true);
}

/**
 * 逾期帳款的圖例（v2.7 3-4）：長條依帳齡分段，四色＝這筆錢逾期多久。分段取自 OVERDUE_BUCKETS（不寫死天數）。
 * 窄畫面不畫長條，只剩「天數變紅」，所以說明換成那一句。
 */
function overdueKey() {
  const b2 = OVERDUE_BUCKETS[1];
  return el('p', { class: 'od-key' },
    el('span', { class: 'od-key-bars' },
      '長條越長＝未收越多（最多那家畫滿格）。顏色＝這筆錢逾期多久：',
      bucketLabels().map((l, i) => el('span', { class: 'od-key-item' }, el('span', { class: `od-sw age-${i}`, 'aria-hidden': 'true' }), l))),
    el('span', { class: 'od-key-days' }, `最長逾期是紅色＝超過 ${b2} 天`));
}

/** 逾期帳款的欄位標題：和每家客戶那一列同一套欄寬。只給眼睛看，讀螢幕軟體不唸（每列的內容本身有說明）。 */
function overdueCols() {
  return el('div', { class: 'od-cols', 'aria-hidden': 'true' },
    el('span', {}, '客戶'),
    el('span', { class: 'od-cols-bar' }, '未收金額比較'),
    el('span', { class: 'r' }, '最長逾期'),
    el('span', { class: 'r' }, el('span', { class: 'od-cols-l' }, '未收金額'), el('span', { class: 'od-cols-l' }, '（元，未稅）')),
    el('span', {}));
}

/** 「看數字表格」：圖下方收合的原表格（預設收合；手機上直接展開） */
function fold(id, note, tableNode, open = false) {
  return el('details', { class: 'tbl-fold', open },
    el('summary', {}, '看數字表格'),
    el('div', { id, class: 'tbl-fold-body' }, note ? el('p', { class: 'tbl-fold-note' }, note) : null, tableNode));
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
  toastTimer = setTimeout(() => t.classList.remove('is-on'), Math.max(2600, msg.length * 110));
}

/**
 * 確認視窗。body 可以是一句話，或幾個段落（元素陣列）。預設焦點在「取消」。
 */
function confirmDialog(title, body, okLabel = '仍要繼續') {
  const d = $('[data-confirm]');
  $('[data-confirm-title]', d).textContent = title;
  fill($('[data-confirm-text]', d), typeof body === 'string' ? el('p', {}, body) : body);
  $('[data-confirm-ok]', d).textContent = okLabel;
  return new Promise((resolve) => {
    d.addEventListener('close', () => resolve(d.returnValue === 'ok'), { once: true });
    d.returnValue = '';
    d.showModal();
    $('button[value="cancel"]', d).focus();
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
  let saveMessage = null;
  try {
    const buf = await file.arrayBuffer();
    const parsed = parseFile(new Uint8Array(buf), file.name);
    if (persist.mode === 'idb' && isSavable(parsed)) {
      // 讀檔、清洗都在交易之外先做完；發代號＋存紀錄在同一個交易（4-2）
      const r = await saveUploadOrFallback(persist.store, { parsed, fileBytes: buf, appVersion: APP_VERSION });
      session.open(parsed, { codeSnapshot: r.codeSnapshot, record: r.persisted ? recordMeta(r.record) : { persisted: false, message: r.message, quota: r.message === STORE_MESSAGES.quota } });
      if (r.persisted) {
        setOpenId(r.record.id);
        broadcast('uploaded', r.record.id);
      } else {
        saveMessage = r.message;
      }
    } else {
      // 讀不懂的檔案不存、不發代號（5-1）；只放記憶體時每次亂數發代號（第九節）
      session.open(parsed, { record: { persisted: false } });
    }
  } catch (err) {
    session.fail(file.name, err);
  } finally {
    zone.classList.remove('is-busy');
  }
  persist.decisions = [];
  persist.viewing = null; // 新上傳的一筆就是最新的：不顯示舊紀錄橫幅（第六節）
  $('[data-reply]').value = '';
  updateReplyCount();
  renderAll();
  await refreshMeta();
  const s = session.state;
  if (saveMessage) addNotice(saveMessage, 'bad');
  else if (s && !s.failed) toast(`讀完了：${fmtInt(s.read.meta.dataRows)} 列${s.record?.persisted ? '，已保存' : ''}`);
}

function recordMeta(rec) {
  return { id: rec.id, fileName: rec.fileName, uploadedAt: rec.uploadedAt, setNo: rec.setNo, persisted: true, deleted: false };
}

/** 打開一筆上傳紀錄（5-2）：從原始位元組重新讀檔、清洗、計算，用當時的代號快照與基準日 */
async function openRecord(id) {
  const rec = await persist.store.getUpload(id);
  if (!rec) return false;
  const parsed = parseFile(new Uint8Array(rec.fileBytes), rec.fileName);
  session.open(parsed, { codeSnapshot: rec.codeSnapshot, closingDate: rec.closingDate, handoffs: rec.handoffs, record: recordMeta(rec) });
  setOpenId(id);
  // 舊紀錄橫幅（第四節）：只在打開的那一刻判斷這筆是不是上傳時間最新的；之後別的分頁上傳不會讓橫幅冒出來
  const latestId = persist.history[0]?.id ?? null;
  const currentSet = persist.summary?.setNo;
  persist.viewing = latestId && latestId !== id
    ? { id, latestId, oldCodes: currentSet != null && rec.setNo < currentSet }
    : null;
  try { persist.decisions = await persist.store.listDecisions(id); } catch { persist.decisions = []; }
  $('[data-reply]').value = '';
  updateReplyCount();
  return true;
}

/** 這個分頁開著的紀錄已被刪除（另一個分頁刪的，或寫入時才發現） */
function markRecordDeleted() {
  const rec = session.state?.record;
  if (!rec?.persisted || rec.deleted) return;
  rec.deleted = true;
  // 開著的紀錄編號留著：重新整理時才知道「原本開著的那一筆已刪除」，改開最新一筆並提示（5-3）
  addNotice(STORE_MESSAGES.recordDeletedElsewhere);
  renderSaved();
  renderDrawer();
}

/** 寫入開著的紀錄（基準日、交接包）；紀錄已被刪除就不寫，畫面照常 */
async function saveToRecord(mutate) {
  const rec = session.state?.record;
  if (persist.mode !== 'idb' || !rec?.persisted) return;
  if (rec.deleted) { toast(STORE_MESSAGES.recordDeletedNotSaved, 'warn'); return; }
  try {
    const updated = await persist.store.updateUpload(rec.id, mutate);
    if (!updated) { markRecordDeleted(); toast(STORE_MESSAGES.recordDeletedNotSaved, 'warn'); return; }
    await refreshMeta();
  } catch {
    toast('這次的變更沒有保存成功，請重新整理後再試一次。', 'warn');
  }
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
  syncCardsAll(); // 沒有報表（讀檔失敗、基準日前沒有訂單）時把「全部展開」藏起來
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
  if (cardState.owner !== s) { cardState.owner = s; cardState.open.clear(); } // 換一筆紀錄：全部收合
  const ov = r.overview;
  const codes = s.codes;
  const cust = (key) => s.clean.customers.get(key);

  // ---------- 結論卡（大數字＋對比文字＋附註）。趨勢小線已依本人指示移除（2026-12-04：「看不懂，移除」） ----------
  const base = ov.base;
  const cmp = buildCompare(r);
  const baseMo = monthShort(r.baseMonth);
  const kpi = (label, valueNode, unit, cmpNode, noteText, tone, i) => el('div', { class: `kpi${tone ? ` kpi--${tone}` : ''}`, style: { '--i': String(i) } },
    el('div', { class: 'kpi-label' }, label),
    el('div', { class: 'kpi-value' }, valueNode, unit ? el('span', { class: 'unit' }, unit) : null),
    cmpNode,
    noteText ? el('div', { class: 'kpi-note' }, noteText) : null);
  const cmpLine = (text, tone) => el('div', { class: `kpi-cmp${tone ? ` tone-${tone}` : ''}` }, text);
  const revCmp = { ok: () => `比上月 ${fmtPoints(cmp.revenue.value)}%`, prevNone: () => '上月無交易，無法比較', prevNotPositive: () => '上月收入不是正數，無法比較', baseNone: () => '本月無交易' }[cmp.revenue.kind]();
  const marCmp = { ok: () => `比 ${cmp.compLabel}合併 ${fmtPoints(cmp.margin.value)} 點`, compNone: () => `前 ${r.compMonths.length} 個月沒有可比較的毛利率`, baseNone: () => '本月無法計算毛利率' }[cmp.margin.kind]();
  const odCmp = cmp.overdue.customers
    ? el('div', { class: 'kpi-cmp' }, `${cmp.overdue.customers} 家`, cmp.overdue.longCount ? [' · ', el('span', { class: 'tone-bad' }, `${cmp.overdue.longCount} 家超過 ${cmp.overdue.longDays} 天`)] : null)
    : cmpLine('到基準日沒有逾期');
  const revNode = el('span', { class: 'num' });
  const odNode = el('span', { class: 'num' });
  const kpis = el('div', { class: 'kpis' },
    kpi(`${r.baseMonth} 收入`, revNode, '元',
      cmpLine(revCmp, cmp.revenue.tone), `成本 ${fmtMoney(base.cost)} 元 · 毛利 ${fmtMoney(base.profit)} 元`, null, 0),
    kpi(`${r.baseMonth} 毛利率`, el('span', { class: 'num' }, base.rows ? (fmtPct(base.margin) ?? '不適用') : '無交易'), null,
      cmpLine(marCmp, cmp.margin.tone), `期間平均 ${fmtPct(ov.totalMargin) ?? '不適用'}${base.negative ? ' · 基準月收入為負，毛利率僅供參考' : ''}`, null, 1),
    kpi('毛利異常客戶', el('span', { class: 'num' }, String(r.marginAlerts.length)), '家',
      cmpLine(base.rows ? `共 ${ov.customers} 家有交易` : `${r.baseMonth} 沒有任何交易，無法判斷`), null, r.marginAlerts.length ? 'warn' : null, 2),
    kpi('逾期帳款', odNode, '元',
      // 原本第二行的附註保留（規格 2-4 末段）；沒有逾期時對比文字已寫「到基準日沒有逾期」，不再重複
      odCmp, r.overdue.length ? `${r.overdueLines} 筆明細` : null, r.overdue.length ? 'warn' : null, 3));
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

  // ---------- 逐月圖與啞鈴圖的文字替代（v2.7 3-2、3-3） ----------
  const low = MARGIN_ALERT.lowMarginPct;
  const narrow = window.matchMedia('(max-width: 767px)').matches; // 手機：不畫逐月圖、表格直接展開
  const chartRows = monthlyChartRows(r);
  // v3.0 第一節：一張「毛利＋成本」堆疊長條；期間平均毛利率（＝毛利率卡「期間平均」＝表格期間合計，ov.totalMargin）寫在圖例
  const avgMargin = ov.totalMargin;
  const avgNegative = avgMargin != null && ov.totalRevenue < 0;
  const avgLegend = avgMargin == null ? '期間平均毛利率 不適用（期間合計收入不是正數）'
    : `期間平均毛利率 ${fmtPct(avgMargin)}${chartRows.clipped ? '（全部月份）' : ''}${avgNegative ? '（僅供參考）' : ''}`;
  const headline = monthlyHeadline(chartRows.rows, r.companyMonthly, r.baseMonth);
  const monthName = (m) => monthsLabel([m], r.baseMonth);
  const mom = monthOverMonth(chartRows.rows);
  const monthSay = chartRows.rows.map((m, i) => {
    const mo = monthName(m.month);
    if (!m.rows) return `${mo}無交易`;
    const head = `${mo}收入 ${wanText(m.revenue, '-')} 萬、毛利 ${wanText(m.profit, '-')} 萬`;
    if (m.margin == null) return `${head}、毛利率不適用`;
    if (m.negative) return `${head}、毛利率 ${fmtPct(m.margin)}（收入為負，僅供參考）`;
    const mm = mom[i];
    return `${head}、毛利率 ${fmtPct(m.margin)}${mm.kind === 'ok' || mm.kind === 'prevNone' ? `，${momText(mm)}` : ''}${belowAverage(m.margin, avgMargin) ? '，低於期間平均' : ''}`;
  });
  const stackLabel = `${headline.text}。每月收入分成成本和毛利：${monthSay.join('；')}。${avgLegend}。`;
  const hasLoss = chartRows.rows.some((m) => m.rows && m.revenue >= 0 && m.profit < 0);
  const a0 = r.marginAlerts[0];
  const alertSummary = !a0 ? '' : a0.ruleA
    ? `毛利異常客戶 ${r.marginAlerts.length} 家。掉最多的是 ${codes.get(a0.key)} ${cust(a0.key).displayName}，從 ${fmtPct(a0.compMargin)} 掉到 ${fmtPct(a0.baseMargin)}，少 ${fmtPoints(Math.abs(a0.change)).replace('+', '')} 點。`
    : `毛利異常客戶 ${r.marginAlerts.length} 家，都是本月低於 ${low}%。最低的是 ${codes.get(a0.key)} ${cust(a0.key).displayName}，本月 ${fmtPct(a0.baseMargin)}。`;

  // ---------- 毛利異常 ----------
  const alertRows = r.marginAlerts.map((a) => {
    const c = cust(a.key);
    return el('tr', { class: 'is-clickable', tabindex: '0', 'data-goto-cust': a.key, title: '看這家客戶的逐月毛利率' },
      el('td', {}, custLabel(c.displayName, codes.get(a.key), c.otherNames)),
      el('td', { class: 'r' }, money(a.baseRevenue)),
      el('td', { class: 'r' }, pctCell(a.baseMargin), negNote(a.baseNegative)),
      el('td', { class: 'r' }, a.compMargin == null ? el('span', { class: 'na' }, '無比較資料') : [pctCell(a.compMargin), negNote(a.compNegative)]),
      el('td', { class: `r ${a.change != null && shownSign(a.change) < 0 ? 'is-down' : ''}` }, el('span', { class: 'delta num' }, pointsTxt(a.change))),
      el('td', {}, el('span', { class: 'tags' }, a.ruleA ? el('span', { class: 'tag tag--bad' }, '掉幅') : null, a.ruleB ? el('span', { class: 'tag tag--warn' }, '偏低') : null)));
  });

  // ---------- v2.9 客戶獲利風險四象限＋各客戶逐月毛利率（熱力圖）：畫法在 risk.js ----------
  const risk = riskBlock({ r, codes, cust, table, fold, money, custLabel, empty, compLabel: cmp.compLabel, baseMo });
  const heat = heatBlock({ r, codes, table, custLabel, money, pctCell, negNote });

  // ---------- 逾期 ----------
  const labels = bucketLabels();
  const maxAmt = Math.max(1, ...r.overdue.map((g) => g.amount));
  const aging = overdueAging(r);
  const overdueList = el('ul', { class: 'overdue' }, r.overdue.map((g, i) => {
    const sev = g.maxDays > OVERDUE_BUCKETS[1] ? 'high' : g.maxDays > OVERDUE_BUCKETS[0] ? 'mid' : 'low';
    const ag = aging.get(g.key);
    // 長條依帳齡分段（v2.7 3-4）：每段寬度＝該段金額占這家小計的比例；沒有金額的段不畫
    const segs = ag.amounts.map((amt, bi) => (amt > 0 ? el('span', { class: `seg age-${bi}`, style: { '--s': `${(amt / g.amount) * 100}%` } }) : null));
    const parts = ag.amounts.map((amt, bi) => (amt > 0 ? `${labels[bi]} ${fmtMoney(amt)} 元` : null)).filter(Boolean);
    return el('li', { class: `od sev-${sev}`, style: { '--i': String(i) } },
      el('details', {},
        el('summary', {},
          el('span', { class: 'od-who' }, custLabel(g.name, codes.get(g.key))),
          el('span', { class: 'od-bar', 'aria-hidden': 'true' }, el('span', { class: 'bar-fill', style: { '--w': `${Math.max(4, (g.amount / maxAmt) * 100)}%` } }, segs)),
          el('span', { class: 'od-days num', title: '最長逾期天數' }, `${g.maxDays} 天`),
          el('span', { class: 'od-amt num' }, fmtMoney(g.amount)),
          el('span', { class: 'chev', 'aria-hidden': 'true' }),
          el('span', { class: 'sr-only' }, `。未收 ${fmtMoney(g.amount)} 元，其中 ${parts.join('、')}。`),
          el('span', { class: 'od-tip', 'aria-hidden': 'true' }, labels.map((l, bi) => el('span', { class: `od-tip-row${ag.counts[bi] ? '' : ' is-zero'}` },
            el('span', { class: `od-sw age-${bi}` }), `${l}：${ag.counts[bi]} 筆，${fmtMoney(ag.amounts[bi])} 元`)))),
        el('div', { class: 'od-detail' },
          el('div', { class: 'od-facts' },
            el('span', {}, `${g.lines} 筆明細 · ${g.orders.length} 張訂單`),
            el('span', { class: 'buckets' }, labels.map((l, bi) => el('span', { class: `bucket${g.buckets[bi] ? ' has' : ''}`, title: `逾期 ${l}的明細有 ${g.buckets[bi]} 筆，${fmtMoney(ag.amounts[bi])} 元` }, el('b', {}, String(g.buckets[bi])), ` 筆 · ${l} · ${fmtMoney(ag.amounts[bi])} 元`)))),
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

  // ---------- 低於成本：虧損排行（v2.7 3-5）＋依訂單分組的明細 ----------
  const rank = lossRanking(r);
  const orderIdx = new Map(r.belowCost.map((o, i) => [o.orderNo, i]));
  const firstLoss = rank.rows[0]?.loss || 1;
  const lossRank = r.belowCost.length ? el('div', { class: 'loss' },
    rank.rows.length ? el('ol', { class: 'loss-rank' }, rank.rows.map((l, i) => el('li', {},
      el('button', { type: 'button', class: 'loss-row', 'data-goto-order': String(orderIdx.get(l.orderKey)),
        'aria-label': `第 ${i + 1} 名，訂單 ${l.orderKey}，${l.custName} · ${l.itemName ?? ''}${l.priceBackfilled ? '（回推單價）' : ''}，虧 ${fmtMoney(l.loss)} 元。看下方明細` },
      el('span', { class: 'lr-rank num' }, String(i + 1)),
      el('span', { class: 'lr-no mono' }, l.orderKey),
      el('span', { class: 'lr-what' }, el('span', { class: 'lr-cust' }, l.custName), ' · ', l.itemName ?? '', l.priceBackfilled ? el('span', { class: 'tag tag--muted' }, '回推') : null),
      el('span', { class: 'lr-bar', 'aria-hidden': 'true' }, el('span', { class: 'lr-fill', style: { '--w': `${(l.loss / firstLoss) * 100}%` } })),
      el('span', { class: 'lr-amt num' }, `虧 ${fmtMoney(l.loss)} 元`))))) : null,
    rank.more ? el('p', { class: 'loss-more' }, `還有 ${rank.more} 筆，請看下方明細。`) : null,
    rank.noLoss ? el('p', { class: 'loss-more' }, `另有 ${rank.noLoss} 筆單價低於成本，但照未稅金額算沒有虧損（金額和單價對不起來），請看下方明細。`) : null) : null;
  const belowBlocks = r.belowCost.map((o, oi) => el('div', { class: 'order', 'data-order-idx': String(oi) },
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

  // v3.1 卡片的重點數字膠囊：逐月概況＝基準月毛利率（低於期間平均時用警示色）；低於成本＝明細筆數
  const monthlyPill = !base.rows ? { pill: '無交易' } : base.margin == null ? { pill: '毛利率 不適用' }
    : { pill: `毛利率 ${fmtPct(base.margin)}`, tone: belowAverage(base.margin, avgMargin) ? 'warn' : null };
  const belowLines = r.belowCost.reduce((n, o) => n + o.lines.length, 0);
  fill(slot,
    // 結論卡（四個大數字）也收進卡片；範圍說明（期間、讀入列數、沒算進報表的提醒）不收合，一直看得到
    block('summary', `${baseMo}重點數字`, '收入、毛利率、毛利異常客戶、逾期帳款；下面每一張卡片點開看細節。', kpis,
      { pill: base.rows ? `收入 ${wanText(base.revenue)} 萬` : '無交易' }),
    scope,
    // 小修 #16：期間只有 1 個月時兩張圖都不畫，表格直接展開
    r.companyMonthly.length < 2
      ? block('monthly', headline.text, null, [
        el('p', { class: 'chart-note chart-note--lead' }, '只有 1 個月的資料，沒有逐月變化可以畫，數字請看下表。'),
        fold('tbl-company', '收入＝Σ未稅金額；成本＝Σ數量×單位成本',
          table(['月份', { text: '收入', class: 'r' }, { text: '成本', class: 'r' }, { text: '毛利', class: 'r' }, { text: '毛利率', class: 'r' }], companyRows, { foot: companyFoot }), true)], { eyebrow: '全公司逐月概況', ...monthlyPill })
      : block('monthly', headline.text, '長條總高＝收入，下段是毛利、上段是成本；月份下方是毛利率和比上月。', [
        monthlyStack(chartRows.rows, { baseMonth: r.baseMonth, describedBy: 'tbl-company', label: stackLabel, avg: avgMargin, avgText: avgMargin == null ? '' : fmtPct(avgMargin), avgLegend, monthName }),
        hasLoss ? el('p', { class: 'chart-note' }, '0 線下方紅色＝那個月成本比收入高，虧掉的金額。') : null,
        chartRows.clipped ? el('p', { class: 'chart-note' }, `只畫最近 ${chartRows.rows.length} 個月，完整數字請看表格。`) : null,
        fold('tbl-company', '長條總高＝收入＝成本＋毛利；圖例的期間平均＝最下面「期間合計」那一列的毛利率。',
          table(['月份', { text: '收入', class: 'r' }, { text: '成本', class: 'r' }, { text: '毛利', class: 'r' }, { text: '毛利率', class: 'r' }], companyRows, { foot: companyFoot }), narrow)], { eyebrow: '全公司逐月概況', ...monthlyPill }),
    // v2.9 第零節：全公司逐月概況 → 客戶獲利風險四象限 → 各客戶逐月毛利率（熱力圖）→ 毛利異常客戶
    block('risk', risk.title, risk.sub, risk.body, { class: 'block enter block--risk', eyebrow: risk.eyebrow, pill: risk.pill, tone: risk.tone }),
    block('heat', '各客戶逐月毛利率', heat.sub, heat.body, { pill: `${r.custMonthly.length} 家` }),
    block('alerts', '毛利異常客戶', r.marginAlerts.length
      ? `灰點是 ${cmp.compLabel}合併的毛利率，右點是 ${baseMo}。右點紅色＝低於 ${low}%；橘色＝比前期掉 ${MARGIN_ALERT.dropPoints} 點以上。`
      : `基準月比前 ${r.compMonths.length} 個月合併低 ${MARGIN_ALERT.dropPoints} 個百分點以上，或基準月低於 ${low}%`,
      r.marginAlerts.length
        ? [dumbbell(r.marginAlerts, {
          compLabel: cmp.compLabel, baseLabel: baseMo, describedBy: 'tbl-alerts', summary: alertSummary,
          nameNode: (a) => { const c = cust(a.key); return custLabel(c.displayName, codes.get(a.key), c.otherNames); },
          nameText: (a) => `${codes.get(a.key)} ${cust(a.key).displayName}`,
        }),
        fold('tbl-alerts', `基準月比前 ${r.compMonths.length} 個月合併低 ${MARGIN_ALERT.dropPoints} 個百分點以上，或基準月低於 ${low}%`,
          table(['客戶', { text: `${r.baseMonth} 收入`, class: 'r' }, { text: `${r.baseMonth} 毛利率`, class: 'r' }, { text: `${r.compMonths[0]}～${r.compMonths.at(-1)} 毛利率`, class: 'r' }, { text: '變化', class: 'r' }, '符合條件'], alertRows))]
        : empty(base.rows ? '這個基準月沒有毛利異常的客戶。' : `基準月 ${r.baseMonth} 沒有任何交易，所以無法判斷毛利異常（不是每家都正常）。可以把基準日改到有交易的月份再看。`),
      { pill: base.rows ? `${r.marginAlerts.length} 家` : '無法判斷', tone: r.marginAlerts.length ? 'warn' : null }),
    // 逾期帳款與低於成本明細各佔整列寬：低於成本的表有 8 欄，半寬放不下（桌面也要完整顯示，不用左右滑）
    block('overdue', '逾期帳款', `到基準日仍未收款，且到期日早於 ${r.closingDate}`, r.overdue.length ? [overdueKey(), overdueCols(), overdueList, el('p', { class: 'block-total' }, '合計 ', money(r.overdueTotal), ' 元')] : empty('到基準日沒有逾期帳款。'),
      r.overdue.length ? { pill: wanOrLess(r.overdueTotal), tone: 'warn' } : { pill: '沒有逾期' }),
    block('below', '低於成本明細', r.belowCost.length ? '上面依虧多少排名，長條越長虧越多；下面是依訂單分組的明細。虧損＝數量 × 單位成本 − 未稅金額。' : '單價（或回推單價）低於單位成本的明細，依訂單分組',
      r.belowCost.length ? [lossRank, el('div', { class: 'orders' }, belowBlocks)] : empty('期間內沒有低於成本的明細。'),
      { pill: `${belowLines} 筆`, tone: belowLines ? 'bad' : null }),
    // 進階洞察（v2.8；v3.0 移除原 4 號）：4 張預設收起、點開才計算；只在本機畫面，不進交接包
    block('insights', '進階洞察', '這 4 張圖只在這台電腦顯示，不會放進 AI 交接包。下面每一張也是點標題列才會打開。',
      insightList({ s, r, codes, cust, table, fold, money, custLabel, empty, onError: renderTech }), { class: 'block enter block--insights', pill: '4 張圖' }));
  syncCardsAll();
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
  downloadHandoff(s.handoff);
}

function downloadHandoff(h) {
  // UTF-8（不加 BOM）、換行一律 LF；內容就是畫面上那一個字串
  const blob = new Blob([new TextEncoder().encode(h.text)], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: handoffFileName(h.closingDate) });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('已下載交接包');
}

/** 這筆紀錄之前產生的交接包（5-2、5-5）：最近一份以外的，展開可看全文、複製、下載 */
function renderHandoffHistory() {
  const slot = $('[data-slot="handoff-history"]');
  const s = session.state;
  const older = s && !s.failed ? s.handoffs.slice(0, -1) : [];
  if (!older.length) { slot.replaceChildren(); return; }
  const items = older.map((h, i) => ({ h, i })).reverse().map(({ h, i }) => {
    const pre = el('pre', { class: 'handoff-pre handoff-pre--old', tabindex: '0', 'aria-label': '之前產生的交接包全文' });
    pre.textContent = h.text;
    const stale = h.closingDate !== s.closingDate;
    return el('li', { class: 'old-ho' },
      el('details', {},
        el('summary', {},
          el('span', { class: 'old-ho-when mono' }, `${taipeiStamp(new Date(h.generatedAt))} 產生`),
          el('span', { class: 'old-ho-date' }, `基準日 ${h.closingDate}`),
          stale ? el('span', { class: 'tag tag--warn' }, '已過期，請重新產生') : null,
          el('span', { class: 'chev', 'aria-hidden': 'true' })),
        el('div', { class: 'old-ho-body' },
          el('div', { class: 'old-ho-actions' },
            el('button', { type: 'button', class: 'btn btn-ghost', 'data-copy-old-handoff': String(i) }, '複製'),
            el('button', { type: 'button', class: 'btn btn-ghost', 'data-download-old-handoff': String(i) }, '下載 .txt')),
          pre)));
  });
  fill(slot, el('details', { class: 'history-box' },
    el('summary', {}, el('span', {}, `這筆紀錄之前產生的交接包（${older.length} 份）`), el('span', { class: 'chev', 'aria-hidden': 'true' })),
    el('ul', { class: 'old-ho-list' }, items)));
}

async function onOldHandoff(i, action) {
  const s = session.state;
  const h = s?.handoffs?.[i];
  if (!h || i >= s.handoffs.length - 1) return;
  const check = selfCheck(h, s.read, s.clean);
  if (check.level === 'red' && !(await confirmDialog('交接包裡發現原始資料', `自我檢查在這份交接包裡找到 ${check.red.length} 處原始值。確定要${action}嗎？`, `仍要${action}`))) return;
  if (action === '下載') { downloadHandoff(h); return; }
  const ok = await copyText(h.text);
  toast(ok ? '已複製這份交接包' : '這個瀏覽器擋住了一鍵複製，請點一下交接包全文，按 Ctrl＋A 全選、Ctrl＋C 複製', ok ? 'ok' : 'warn');
}

// ============================================================
// 渲染：貼回還原
// ============================================================
/**
 * 還原結果（已還原：淡底色；查無此代號：原樣保留並標示）。一律用文字節點，不解析任何內容。
 * 當下還原和回看貼回還原紀錄都用這一個函式，所以兩邊長得一樣。
 * 「查無此代號」標籤照存下的寫法帶括號：畫面上的文字（看到的、選取複製的、讀螢幕軟體唸的）
 * 和存下的 restoredText／「複製還原後文字」逐字相同，都是「C-ZZZ9（查無此代號）」。
 */
function restoredNode(result, label = '還原後的回覆') {
  const out = el('div', { class: 'restore-out', tabindex: '0', 'aria-label': label });
  for (const seg of result.segments) {
    if (seg.type === 'text') out.append(document.createTextNode(seg.text));
    else if (seg.type === 'restored') out.append(el('mark', { class: 'rs', title: `原代號 ${seg.original}`, tabindex: '0', 'data-code': seg.code }, seg.name));
    else out.append(el('span', { class: 'unk', title: '這筆紀錄的代號對照表裡沒有這個代號，原樣保留' }, seg.original, el('small', {}, RESTORE_MESSAGES.unknownSuffix)));
  }
  return out;
}

/** 這次還原有沒有保存（顯示在還原結果下方） */
let restoreFoot = null;

function renderRestore(result) {
  const slot = $('[data-slot="restore"]');
  if (!result) { slot.replaceChildren(); return; }
  if (!result.ok) {
    fill(slot, el('div', { class: 'callout callout--warn enter' }, el('strong', {}, result.message)));
    return;
  }
  const sm = result.summary;
  fill(slot, el('div', { class: 'restore-result enter' },
    el('div', { class: 'restore-sum' },
      el('p', { class: 'restore-line' },
        el('span', { class: `restore-badge${sm.unknown.length ? ' has-unknown' : ''}` }, sm.restored ? `${sm.restored} 處` : '0 處'),
        summaryText(sm)),
      sm.sensitive ? el('p', { class: 'restore-sens' }, RESTORE_MESSAGES.sensitive) : null,
      el('button', { type: 'button', class: 'btn btn-ghost', 'data-copy-restore': '' }, '複製還原後文字')),
    restoredNode(result),
    el('p', { class: `hint restore-foot${restoreFoot?.tone === 'warn' ? ' is-warn' : ''}` },
      '已還原的地方以淡底色標示，滑過或點一下可以看原本的代號。', restoreFoot ? restoreFoot.text : '')));
}

/** 按「還原」：還原只用這筆紀錄的代號快照；能存就存一筆貼回還原紀錄（第六節） */
async function onRestore() {
  const text = $('[data-reply]').value;
  const r = session.restore(text);
  restoreFoot = null;
  const s = session.state;
  if (r.ok) {
    const rec = s.record;
    if (persist.mode !== 'idb') restoreFoot = { text: '這次不會保存，關閉分頁就會消失。', tone: 'warn' };
    else if (!rec?.persisted) restoreFoot = { text: STORE_MESSAGES.restoreUnsavedUpload, tone: 'warn' };
    else if (rec.deleted) restoreFoot = { text: STORE_MESSAGES.recordDeletedRestore, tone: 'warn' };
    else {
      try {
        const res = await persist.store.addDecision(rec.id, decisionData(s, text, r));
        if (res.status === 'saved') {
          persist.decisions.push(res.record);
          restoreFoot = { text: '這次還原已保存在這筆紀錄下，之後可以在「貼回還原紀錄」回看。' };
          broadcast('decided', rec.id);
        } else if (res.status === 'duplicate') {
          restoreFoot = { text: STORE_MESSAGES.duplicate };
        } else {
          markRecordDeleted();
          restoreFoot = { text: STORE_MESSAGES.recordDeletedRestore, tone: 'warn' };
        }
      } catch {
        restoreFoot = { text: STORE_MESSAGES.restoreNotSaved, tone: 'warn' };
      }
    }
    if (restoreFoot) toast(restoreFoot.text, restoreFoot.tone || 'ok');
  }
  renderRestore(r);
  renderDecisions();
  renderSteps();
  refreshMeta();
}

/** 這筆紀錄下的貼回還原紀錄（第六節）：最新在最上面；展開看還原後內容與 AI 回覆原文 */
function renderDecisions() {
  const slot = $('[data-slot="decisions"]');
  const s = session.state;
  const list = s && !s.failed ? persist.decisions : [];
  if (!list.length) { slot.replaceChildren(); return; }
  const items = list.map((d, i) => ({ d, i })).reverse().map(({ d, i }) => {
    const rp = replayDecision(d, s.nameByCode);
    if (!rp.same && !persist.replayMismatch.includes(d.id)) persist.replayMismatch.push(d.id);
    const body = rp.same ? restoredNode(rp.result, '當時還原後的內容') : el('div', { class: 'restore-out', tabindex: '0' }, d.restoredText);
    const reply = el('pre', { class: 'dec-reply' });
    reply.textContent = d.replyText;
    return el('li', { class: 'dec' },
      el('details', {},
        el('summary', {},
          el('span', { class: 'dec-when mono' }, taipeiStamp(new Date(d.createdAt))),
          el('span', { class: 'dec-date' }, `基準日 ${d.closingDate}`),
          el('span', { class: 'dec-count' }, `還原 ${d.restoredCount} 處（${d.restoredClients} 家）`),
          d.unknownCodes.length ? el('span', { class: 'dec-unk' }, `查無此代號：${d.unknownCodes.join('、')}`) : null,
          el('span', { class: 'chev', 'aria-hidden': 'true' })),
        el('div', { class: 'dec-body' },
          el('div', { class: 'dec-actions' }, el('button', { type: 'button', class: 'btn btn-ghost', 'data-copy-decision': String(i) }, '複製還原後文字')),
          body,
          el('details', { class: 'dec-raw' }, el('summary', {}, 'AI 回覆原文'), reply))));
  });
  fill(slot, el('details', { class: 'history-box', open: true },
    el('summary', {}, el('span', {}, `貼回還原紀錄（${list.length} 筆）`), el('span', { class: 'chev', 'aria-hidden': 'true' })),
    el('ul', { class: 'dec-list' }, items)));
}

// ============================================================
// 渲染：提示、歷史紀錄
// ============================================================
function renderNotices() {
  const slot = $('[data-slot="notices"]');
  const list = [];
  if (persist.mode === 'memory') list.push(el('div', { class: 'callout callout--warn notice' }, el('span', {}, STORE_MESSAGES.memoryBanner)));
  for (const n of persist.notices) {
    list.push(el('div', { class: `callout callout--${n.tone} notice enter` },
      el('span', {}, n.text),
      el('button', { type: 'button', class: 'btn btn-quiet notice-x', 'data-dismiss-notice': n.id }, '知道了')));
  }
  fill(slot, list);
}

// ============================================================
// 看舊紀錄時的橫幅（v2.6 第四節）
// ============================================================
function renderViewing() {
  const slot = $('[data-slot="viewing"]');
  const v = persist.viewing;
  const s = session.state;
  const rec = s?.record;
  if (!v || persist.mode !== 'idb' || !s || s.failed || !rec?.persisted || rec.id !== v.id) { slot.replaceChildren(); return; }
  const day = dayLabel(rec.uploadedAt);
  const which = monthTitleWith(s.closingDate, `${day} 上傳`) ?? `${day} 上傳的紀錄`;
  fill(slot, el('div', { class: 'viewing enter', 'data-viewing-banner': '', tabindex: '-1', role: 'region', 'aria-label': '舊紀錄提示' },
    el('span', { class: 'viewing-ico', 'aria-hidden': 'true' }),
    el('div', { class: 'viewing-txt' },
      el('p', {}, el('strong', {}, `你正在看舊紀錄：${which}。`), '在這裡貼回的 AI 回覆，會存在這筆紀錄下。'),
      v.oldCodes ? el('p', { class: 'viewing-old' }, '這筆用的是重置前的代號，請貼回當時那個 AI 對話的回覆。') : null),
    el('button', { type: 'button', class: 'btn btn-quiet viewing-btn', 'data-back-latest': '' }, '回到最新')));
}

/** 「回到最新」：打開上傳時間最新的那一筆；當時最新那一筆已被刪掉就開剩下最新的一筆，照 5-3 提示 */
async function onBackToLatest() {
  const v = persist.viewing;
  if (!v || persist.mode !== 'idb') return;
  await refreshMeta();
  let target = persist.history[0]?.id;
  if (!target) return;
  let notice = !persist.history.some((h) => h.id === v.latestId);
  if (target === session.state?.record?.id) {
    persist.viewing = null;
  } else {
    let ok = await openRecord(target).catch(() => false);
    if (!ok) {
      await refreshMeta();
      target = persist.history[0]?.id;
      ok = target ? await openRecord(target).catch(() => false) : false;
      notice = true;
    }
    if (!ok) { toast('這筆紀錄已經刪除。', 'warn'); return; }
    persist.viewing = null;
  }
  if (notice) addNotice(STORE_MESSAGES.openedLatestInstead, 'warn');
  restoreFoot = null;
  renderAll();
  refreshMeta();
  focusAfterOpen('report');
}

/** 打開紀錄後焦點移到報表最上方的標題；有橫幅時移到橫幅（第五節） */
function focusAfterOpen(where) {
  let target;
  if (where === 'decisions') target = $('#decisions .history-box > summary');
  if (!target) target = $('[data-viewing-banner]');
  if (!target) {
    const has = session.state && !session.state.failed;
    target = has ? $('#rp-h') : $('#up-h');
    target.setAttribute('tabindex', '-1');
  }
  target.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: where === 'decisions' ? 'center' : 'start' });
  target.focus({ preventScroll: true });
}

// ============================================================
// 歷史紀錄抽屜（v2.6 第三節）
// ------------------------------------------------------------
// 原生 <dialog>＋showModal：後面的頁面不能點、不能被 Tab 到。Esc、「關閉」、點遮罩都會關，焦點回到頂列按鈕。
// 清單只讀資料庫，不寫；抽屜開著時別的分頁上傳、刪除、重置，透過 refreshMeta 即時重畫。
// ============================================================
const drawerUi = { menuFor: null, closing: false, returnFocus: true };
const drawerEl = () => $('[data-drawer]');

function openDrawer() {
  const d = drawerEl();
  if (d.open) return;
  drawerUi.menuFor = null;
  drawerUi.returnFocus = true;
  renderDrawer(true);
  d.classList.remove('is-closing');
  d.showModal();
  document.documentElement.classList.add('drawer-open');
  d.append($('[data-toast]')); // 抽屜在最上層，提示要跟著放進抽屜才看得到
  $('[data-hist-open]').setAttribute('aria-expanded', 'true');
  $('[data-slot="drawer"]').scrollTop = 0;
  $('#hist-title').focus();
  if (persist.mode === 'idb') refreshMeta();
}

/** 關抽屜（有滑出動畫；系統開了減少動態效果就直接關） */
function closeDrawer({ returnFocus = true } = {}) {
  const d = drawerEl();
  if (!d.open) return Promise.resolve();
  drawerUi.returnFocus = returnFocus;
  drawerUi.menuFor = null;
  if (drawerUi.closing) return drawerUi.closing;
  if (reduceMotion()) { d.close(); return Promise.resolve(); }
  d.classList.add('is-closing');
  drawerUi.closing = new Promise((resolve) => {
    let done = false;
    const end = (e) => {
      if (e && e.target !== d) return; // 裡面元素的動畫也會冒泡上來
      if (done) return;
      done = true;
      d.removeEventListener('animationend', end);
      d.classList.remove('is-closing');
      if (d.open) d.close();
      resolve();
    };
    d.addEventListener('animationend', end);
    setTimeout(end, 360);
  });
  return drawerUi.closing;
}

/** 抽屜關掉之後（不管是怎麼關的） */
function onDrawerClosed() {
  drawerUi.closing = false;
  drawerUi.menuFor = null;
  document.documentElement.classList.remove('drawer-open');
  document.body.append($('[data-toast]'));
  const btn = $('[data-hist-open]');
  btn.setAttribute('aria-expanded', 'false');
  if (drawerUi.returnFocus) btn.focus();
  drawerUi.returnFocus = true;
}

/** 抽屜裡的「⋯」選單 */
function openMenu(id) {
  closeMenu();
  const menu = document.getElementById(`menu-${id}`);
  const btn = $(`[data-more="${CSS.escape(id)}"]`, drawerEl());
  if (!menu || !btn) return;
  drawerUi.menuFor = id;
  menu.hidden = false;
  btn.setAttribute('aria-expanded', 'true');
  $('[role="menuitem"]', menu)?.focus();
}

function closeMenu({ focusBtn = false } = {}) {
  const id = drawerUi.menuFor;
  drawerUi.menuFor = null;
  for (const m of $$('.rec-menu', drawerEl())) m.hidden = true;
  for (const b of $$('[data-more]', drawerEl())) b.setAttribute('aria-expanded', 'false');
  if (focusBtn && id) $(`[data-more="${CSS.escape(id)}"]`, drawerEl())?.focus();
}

/** Tab／Shift＋Tab 只在抽屜裡循環 */
function trapTab(e) {
  const d = drawerEl();
  const list = $$('button, summary, [href], input, textarea, [tabindex]', d)
    .filter((x) => x.tabIndex >= 0 && !x.disabled && x.getClientRects().length);
  if (!list.length) return;
  const first = list[0];
  const last = list.at(-1);
  const active = document.activeElement;
  if (e.shiftKey && (active === first || active === $('#hist-title') || !d.contains(active))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (active === last || !d.contains(active))) { e.preventDefault(); first.focus(); }
}

/**
 * 重畫抽屜內容。開著時才畫（force 用在打開的那一刻）。
 * 重畫前記住焦點（data-fk）、展開的貼回還原紀錄、捲動位置，畫完放回去；焦點所在的那一筆不見了就移到抽屜標題。
 */
function renderDrawer(force = false) {
  const d = drawerEl();
  if (!d || (!force && !d.open)) return;
  const body = $('[data-slot="drawer"]');
  const active = document.activeElement;
  const focusIn = body.contains(active);
  const focusKey = focusIn ? active.closest('[data-fk]')?.dataset.fk : null;
  const openDecs = new Set($$('details[data-dec-id][open]', body).map((x) => x.dataset.decId));
  const scroll = body.scrollTop;
  if (drawerUi.menuFor && !persist.history.some((h) => h.id === drawerUi.menuFor)) drawerUi.menuFor = null;
  fill(body, drawerContent(openDecs));
  body.scrollTop = scroll;
  if (focusIn) {
    const again = focusKey ? body.querySelector(`[data-fk="${CSS.escape(focusKey)}"]`) : null;
    (again && again.getClientRects().length ? again : $('#hist-title')).focus({ preventScroll: true });
  }
}

function drawerContent(openDecs) {
  if (persist.mode === 'memory') {
    return el('p', { class: 'drawer-msg' }, '這個瀏覽器不允許保存資料（可能是無痕視窗或瀏覽器設定），所以這裡沒有歷史紀錄。現在畫面上的報表、代號和還原結果只留在這個分頁，關閉就會消失。若要保存，請改用一般視窗開啟這個網址。');
  }
  if (persist.mode !== 'idb') return el('p', { class: 'drawer-msg' }, '正在讀取這台電腦保存的紀錄，請稍候。');
  const sm = persist.summary;
  const out = [
    el('p', { class: 'drawer-note' }, el('span', { class: 'drawer-note-ico', 'aria-hidden': 'true' }), STORE_MESSAGES.storageNote),
    // 手機版才看得到（桌機在頂列）
    el('div', { class: 'drawer-codes' },
      el('span', { class: 'drawer-codes-n' }, '目前代號 ', el('b', { class: 'num' }, sm ? String(sm.currentCodes) : '—'), ' 個'),
      el('button', { type: 'button', class: 'btn btn-quiet drawer-reset', 'data-reset-codes': '', 'data-fk': 'reset' }, '重置代號')),
  ];
  const s = session.state;
  const rec = s?.record;
  if (s && !s.failed && rec && !rec.persisted && rec.message) {
    out.push(el('div', { class: 'callout callout--warn drawer-unsaved' },
      el('span', {}, `目前畫面上的「${recordTitle(s.closingDate)}」沒有保存，關閉分頁就會消失。${rec.quota ? '請刪除幾筆舊的紀錄，再上傳一次。' : '請重新整理後再上傳一次；如果還是不行，請改用一般視窗或換一個瀏覽器。'}`)));
  }
  if (persist.listError) {
    out.push(el('p', { class: 'drawer-msg' }, '歷史紀錄暫時讀不出來。請重新整理頁面；如果還是不行，請改用一般視窗或換一個瀏覽器。'));
    return out;
  }
  if (!persist.history.length) {
    out.push(el('div', { class: 'drawer-empty' },
      el('p', {}, '還沒有保存任何紀錄。把 ERP 匯出的 CSV 拖到上傳區，讀完就會保存在這裡。'),
      el('button', { type: 'button', class: 'btn btn-primary', 'data-goto-upload': '', 'data-fk': 'upload' }, '回到上傳區')));
    return out;
  }
  const groups = groupHistory(persist.history, persist.codeSets, sm?.setNo ?? 1);
  out.push(groups.map((g, gi) => el('section', { class: `drawer-group${g.heading ? ` is-${g.heading.kind}` : ''}`, 'aria-labelledby': g.heading ? `hg-${gi}` : null },
    g.heading ? el('div', { class: 'group-head' },
      el('h3', { class: 'group-h', id: `hg-${gi}` }, el('span', { class: 'group-led', 'aria-hidden': 'true' }), g.heading.text),
      g.heading.note ? el('p', { class: 'group-note' }, g.heading.note) : null) : null,
    el('ul', { class: 'rec-list' }, g.items.map((h) => recordItem(h, openDecs))))));
  return out;
}

function recordItem(h, openDecs) {
  const cur = session.state?.record;
  const isCur = !!(cur?.persisted && !cur.deleted && cur.id === h.id);
  const title = recordTitle(h.closingDate);
  const decs = (persist.decsByUpload.get(h.id) || []).slice().reverse(); // 最新在最上面
  const menuOpen = drawerUi.menuFor === h.id;
  const more = decs.length - DECISION_PREVIEW_MAX;
  return el('li', { class: `rec${isCur ? ' is-current' : ''}` },
    el('div', { class: 'rec-row' },
      // 整列是一顆按鈕（打開這筆）；「⋯」和貼回還原紀錄放在按鈕外面
      el('button', { type: 'button', class: 'rec-open', 'data-open-record': h.id, 'data-fk': `open:${h.id}`, 'aria-current': isCur ? 'true' : null },
        el('span', { class: 'rec-title' }, el('span', { class: 'rec-month' }, title), isCur ? el('span', { class: 'tag tag--ok' }, '目前顯示') : null),
        el('span', { class: 'rec-sub' },
          el('span', { class: 'rec-file', title: h.fileName || '' }, middleEllipsis(h.fileName || '（未命名檔案）')),
          el('span', { class: 'rec-dot', 'aria-hidden': 'true' }, '・'),
          el('span', { class: 'rec-time' }, `${timeLabel(h.uploadedAt)} 上傳`))),
      el('div', { class: 'rec-more' },
        el('button', {
          type: 'button', class: 'rec-more-btn', 'data-more': h.id, 'data-fk': `more:${h.id}`,
          'aria-haspopup': 'menu', 'aria-expanded': String(menuOpen), 'aria-controls': `menu-${h.id}`, 'aria-label': `更多動作：${title}`,
        }, el('span', { class: 'rec-more-dots', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'))),
        el('div', { class: 'rec-menu', id: `menu-${h.id}`, role: 'menu', 'aria-label': `更多動作：${title}`, hidden: !menuOpen },
          el('button', { type: 'button', role: 'menuitem', class: 'rec-menu-item', 'data-delete-record': h.id, 'data-fk': `del:${h.id}` }, '刪除這筆紀錄')))),
    decs.length
      ? el('ul', { class: 'rec-decs', 'aria-label': `${title}的貼回還原紀錄` },
        decs.slice(0, DECISION_PREVIEW_MAX).map((d) => decisionItem(d, openDecs)),
        more > 0 ? el('li', {}, el('button', { type: 'button', class: 'rec-decs-more', 'data-open-decisions': h.id, 'data-fk': `moredec:${h.id}` }, `還有 ${more} 筆，打開紀錄查看`)) : null)
      : el('p', { class: 'rec-none' }, '還沒有貼回 AI 回覆'));
}

/** 一筆貼回還原紀錄：時間＋前 24 字，點開看還原後全文（純文字） */
function decisionItem(d, openDecs) {
  return el('li', {},
    el('details', { class: 'rec-dec', 'data-dec-id': d.id, open: openDecs.has(d.id) },
      el('summary', { 'data-fk': `dec:${d.id}` },
        el('span', { class: 'rec-dec-chev', 'aria-hidden': 'true' }),
        el('span', { class: 'rec-dec-when' }, timeLabel(d.createdAt)),
        '　',
        el('span', { class: 'rec-dec-txt' }, previewText(d.restoredText) || '（空白）')),
      el('div', { class: 'rec-dec-body' },
        d.unknownCodes?.length ? el('p', { class: 'rec-dec-unk' }, `有 ${d.unknownCodes.length} 個代號查無對應：${d.unknownCodes.join('、')}`) : null,
        el('div', { class: 'rec-dec-full', tabindex: '0', 'aria-label': '還原後全文' }, d.restoredText))));
}

/** 從抽屜打開一筆紀錄（5-2）：關抽屜，焦點移到報表最上方（有橫幅時移到橫幅）；點的是開著的那一筆就只關抽屜 */
async function onOpenRecord(id, where = 'report') {
  if (persist.mode !== 'idb') return;
  const cur = session.state?.record;
  const isCur = cur?.persisted && !cur.deleted && cur.id === id;
  if (isCur && where !== 'decisions') { await closeDrawer(); return; }
  if (!isCur) {
    const ok = await openRecord(id).catch(() => false);
    if (!ok) { toast('這筆紀錄已經刪除。', 'warn'); await refreshMeta(); return; }
    restoreFoot = null;
    renderAll();
  }
  await closeDrawer({ returnFocus: false });
  focusAfterOpen(where);
  refreshMeta();
}

/** 刪除單筆紀錄（5-6、10-4）：從抽屜的「⋯」選單進來 */
async function onDeleteRecord(id) {
  const h = persist.history.find((x) => x.id === id);
  if (!h) return;
  const order = $$('[data-open-record]', drawerEl()).map((b) => b.dataset.openRecord);
  const moreBtn = () => $(`[data-more="${CSS.escape(id)}"]`, drawerEl());
  const n = h.decisions;
  const ok = await confirmDialog('刪除這筆紀錄？', [
    el('p', {}, `會刪除「${h.fileName}」（${taipeiStamp(new Date(h.uploadedAt))} 上傳）的檔案內容、報表、交接包${n ? `，以及掛在下面的 ${n} 筆貼回還原紀錄` : ''}。`, el('strong', {}, '刪除後無法復原。')),
    el('p', {}, '不會影響其他紀錄，也不會改變客戶代號。'),
  ], '刪除');
  if (!ok) { moreBtn()?.focus(); return; }
  try {
    await persist.store.deleteUpload(id);
  } catch {
    toast('刪除沒有成功，請重新整理後再試一次。', 'bad');
    moreBtn()?.focus();
    return;
  }
  broadcast('deleted', id);
  const cur = session.state?.record;
  if (cur?.persisted && cur.id === id) {
    // 刪的是開著的那一筆：改開剩下最新的一筆；都沒有了就回到上傳區
    const latest = await persist.store.latestUploadId();
    if (!latest || !(await openRecord(latest))) {
      session.clear();
      persist.decisions = [];
      persist.viewing = null;
      setOpenId(null);
    }
    persist.viewing = null; // 開的是最新一筆
    restoreFoot = null;
    renderAll();
  }
  await refreshMeta();
  // 焦點移到下一筆；沒有下一筆就上一筆；一筆都不剩就移到抽屜標題
  const at = order.indexOf(id);
  const rest = order.filter((x) => x !== id && persist.history.some((hh) => hh.id === x));
  const nextId = order.slice(at + 1).find((x) => rest.includes(x)) ?? order.slice(0, at).reverse().find((x) => rest.includes(x));
  if (drawerEl().open) ((nextId && $(`[data-open-record="${CSS.escape(nextId)}"]`, drawerEl())) || $('#hist-title')).focus();
  toast('已刪除這筆紀錄');
}

/** 重置代號（第七節、10-3） */
async function onResetCodes() {
  if (persist.mode !== 'idb') return;
  const ok = await confirmDialog('重置客戶代號？', [
    el('p', {}, '按下後，', el('strong', {}, '之後上傳的檔案'), '會換一套新的客戶代號。'),
    el('p', {}, el('strong', {}, '不會刪除任何資料：'), '已保存的上傳紀錄、報表、交接包和貼回還原紀錄都還在。打開舊紀錄時仍用當時的代號，舊的 AI 回覆貼回去照樣能還原。'),
    el('p', {}, el('strong', {}, '要注意：'), '新舊代號對不起來。之後請開一個新的 AI 對話，再貼新的交接包。'),
  ], '重置代號');
  if (!ok) return;
  try {
    await persist.store.resetCodes();
  } catch {
    toast('重置沒有成功，請重新整理後再試一次。', 'bad');
    return;
  }
  broadcast('reset');
  await refreshMeta();
  toast(STORE_MESSAGES.resetDone);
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
  const tc = persist.tableCounts;
  const est = persist.estimate;
  const kb = (n) => `${fmtInt(Math.round(n / 1024))} KB`;
  const rec = s?.record;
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
    ['儲存方式', persist.mode === 'idb' ? 'IndexedDB（這台電腦的這個瀏覽器，不加密）' : persist.mode === 'memory' ? '只放記憶體（這個瀏覽器不允許保存）' : '準備中', persist.mode === 'memory' ? 'warn' : null],
    ['資料庫', persist.mode === 'idb' ? `${DB_NAME}（版本 ${DB_VERSION}）` : '—'],
    ['各資料表筆數', tc ? Object.entries(tc).map(([k, v]) => `${k} ${v}`).join('、') : '—', null, 'wide'],
    ['瀏覽器儲存用量', est ? (est.usage != null ? `已用 ${kb(est.usage)}／上限 ${kb(est.quota)}` : '讀不到') : '—'],
    ['目前代號組', persist.summary ? `第 ${persist.summary.setNo} 組（已發 ${persist.summary.currentCodes} 個）` : '—'],
    ['代號組', persist.codeSets.length ? persist.codeSets.map((c) => `第 ${c.setNo} 組 ${timeLabel(c.createdAt)} 起`).join('、') : '—', null, 'wide'],
    ['基準日讀不出來的紀錄', persist.mode === 'idb' ? (() => { const n = persist.history.filter((h) => !monthTitle(h.closingDate)).length; return n ? `有 ${n} 筆紀錄的基準日讀不出來` : '0 筆'; })() : '—', persist.history.some((h) => !monthTitle(h.closingDate)) ? 'warn' : null],
    ['這個分頁開著的紀錄', rec?.persisted ? `${rec.id}${rec.deleted ? '（已在另一個分頁刪除）' : ''}` : rec ? '沒有保存' : '—', rec?.deleted ? 'warn' : null, 'wide'],
    ['貼回還原紀錄回看不一致', `${persist.replayMismatch.length} 筆${persist.replayMismatch.length ? '（以存下的文字為準）' : ''}`, persist.replayMismatch.length ? 'warn' : 'ok'],
    ['localStorage 已有資料', localStorageEntries() ? `${localStorageEntries()} 筆（本網站不寫 localStorage，可能來自瀏覽器擴充功能）` : '0 筆', localStorageEntries() ? 'warn' : 'ok'],
    ['統編檢查碼不符', s && !s.failed ? `${s.clean.stats.checksumFail} 家（只計數，不影響計算）` : '—'],
    ['未預期錯誤', m ? `${fmtInt(m.unexpected)} 次` : '—', m?.unexpected ? 'bad' : null],
    ['進階洞察算不出來', insightErrors().length ? insightErrors().join('；') : '0 次', insightErrors().length ? 'bad' : 'ok', insightErrors().length ? 'wide' : null],
    ['代號數', s && !s.failed ? `${s.codes.size} 個${rec?.persisted ? `（第 ${rec.setNo} 組，存在這筆紀錄的代號快照）` : '（只在這個分頁的記憶體）'}` : '—'],
    ['自我檢查比對', s?.check ? `${CHECK_GROUPS.map((g) => `${g.label} ${s.check.counts[g.id]}`).join('、')}、${PRICE_GROUP.label} ${s.check.counts.price} 個值` : '尚未產生交接包'],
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
    el('p', { class: 'tech-note' }, persist.mode === 'memory'
      ? '這次只放記憶體：原始資料、整理後的資料與代號對照表只在這個分頁，關閉就消失。'
      : '原始檔案、代號表、交接包與貼回還原紀錄存在 IndexedDB（不加密）；sessionStorage 只存這個分頁開著的紀錄編號；不寫 localStorage、Cookie。資料不送出瀏覽器。'));
}

/** 技術檢查資訊要的非同步數字（展開時才讀） */
async function refreshTechNumbers() {
  if (persist.mode === 'idb') {
    try { persist.tableCounts = await persist.store.tableCounts(); } catch { persist.tableCounts = null; }
  }
  try {
    const e = await navigator.storage?.estimate?.();
    persist.estimate = e ? { usage: e.usage, quota: e.quota } : { usage: null };
  } catch { persist.estimate = { usage: null }; }
  renderTech();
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
  renderHandoffHistory();
  renderRestore(has ? s.restore : null);
  renderDecisions();
  renderNotices();
  renderViewing();
  renderSaved();
  renderDrawer();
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

  $('[data-closing]').addEventListener('change', (e) => {
    const v = e.target.value;
    if (!v) return;
    changeClosingDate(v);
  });
  $('[data-closing-reset]').addEventListener('click', () => {
    const s = session.state;
    if (!s) return;
    changeClosingDate(s.clean.defaultClosingDate);
  });

  // v3.1 月結報表的收合卡片：點標題列開關；標題列右側「全部展開／全部收合」
  $('[data-slot="report"]').addEventListener('click', (e) => {
    const t = e.target.closest('[data-card-toggle]');
    if (!t) return;
    const card = t.closest('[data-card]');
    setCard(card, t.getAttribute('aria-expanded') !== 'true');
  });
  $('[data-cards-all]').addEventListener('click', () => {
    const cards = reportCards();
    const open = !cards.every((c) => cardState.open.has(c.dataset.card));
    for (const c of cards) setCard(c, open);
  });
  // 列印時全部展開，印完回到原本的開關狀態
  let printClosed = null;
  window.addEventListener('beforeprint', () => {
    printClosed = reportCards().filter((c) => !cardState.open.has(c.dataset.card));
    for (const c of printClosed) setCard(c, true);
  });
  window.addEventListener('afterprint', () => {
    if (printClosed) for (const c of printClosed) if (c.isConnected) setCard(c, false);
    printClosed = null;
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
    const h = session.state.handoff;
    saveToRecord((rec) => { rec.handoffs.push(storableHandoff(h)); });
  });

  document.addEventListener('click', (e) => {
    const t = e.target.closest('[data-copy-handoff],[data-download-handoff],[data-copy-restore],[data-goto-cust],[data-goto-order],[data-copy-old-handoff],[data-download-old-handoff],[data-copy-decision],[data-dismiss-notice],[data-reset-codes],[data-back-latest]');
    if (!t) return;
    const copied = (ok) => toast(ok ? '已複製還原後文字' : '這個瀏覽器擋住了一鍵複製，請自己選取還原後的文字再複製', ok ? 'ok' : 'warn');
    if (t.matches('[data-copy-handoff]')) onCopyHandoff();
    else if (t.matches('[data-download-handoff]')) onDownloadHandoff();
    else if (t.matches('[data-copy-restore]')) {
      const r = session.state?.restore;
      if (r) copyText(r.copyText).then(copied);
    } else if (t.matches('[data-goto-cust]')) gotoCustomer(t.dataset.gotoCust);
    else if (t.matches('[data-goto-order]')) gotoOrder(t.dataset.gotoOrder);
    else if (t.matches('[data-copy-old-handoff]')) onOldHandoff(Number(t.dataset.copyOldHandoff), '複製');
    else if (t.matches('[data-download-old-handoff]')) onOldHandoff(Number(t.dataset.downloadOldHandoff), '下載');
    else if (t.matches('[data-copy-decision]')) {
      const d = persist.decisions[Number(t.dataset.copyDecision)];
      if (d) copyText(d.restoredText).then(copied);
    } else if (t.matches('[data-reset-codes]')) onResetCodes();
    else if (t.matches('[data-back-latest]')) onBackToLatest();
    else if (t.matches('[data-dismiss-notice]')) {
      persist.notices = persist.notices.filter((n) => n.id !== t.dataset.dismissNotice);
      renderNotices();
    }
  });
  document.addEventListener('keydown', (e) => {
    const t = e.target.closest?.('[data-goto-cust]');
    if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); gotoCustomer(t.dataset.gotoCust); }
  });

  const reply = $('[data-reply]');
  reply.addEventListener('input', updateReplyCount);
  $('[data-restore]').addEventListener('click', onRestore);

  bindDrawer();

  $('[data-tech]').addEventListener('toggle', () => { renderTech(); if ($('[data-tech]').open) refreshTechNumbers(); });
}

/** 抽屜的事件（v2.6 第三、五節） */
function bindDrawer() {
  const d = drawerEl();
  $('[data-hist-open]').addEventListener('click', openDrawer);
  $('[data-drawer-close]').addEventListener('click', () => closeDrawer());
  d.addEventListener('close', onDrawerClosed);
  // Esc：「⋯」選單開著時先關選單、焦點回「⋯」；沒開就關抽屜、焦點回頂列按鈕
  d.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (drawerUi.menuFor) closeMenu({ focusBtn: true }); else closeDrawer();
    } else if (e.key === 'Tab') {
      trapTab(e);
    }
  });
  // 有些瀏覽器的 Esc 不經過 keydown 就直接要求關閉：一樣處理
  d.addEventListener('cancel', (e) => {
    e.preventDefault();
    if (drawerUi.menuFor) closeMenu({ focusBtn: true }); else closeDrawer();
  });
  d.addEventListener('click', (e) => {
    if (e.target === d) { closeDrawer(); return; } // 點遮罩
    const t = e.target.closest('[data-more],[data-delete-record],[data-open-record],[data-open-decisions],[data-goto-upload]');
    if (!e.target.closest('.rec-more')) closeMenu();
    if (!t) return;
    if (t.matches('[data-more]')) {
      if (drawerUi.menuFor === t.dataset.more) closeMenu({ focusBtn: true }); else openMenu(t.dataset.more);
    } else if (t.matches('[data-delete-record]')) {
      closeMenu();
      onDeleteRecord(t.dataset.deleteRecord);
    } else if (t.matches('[data-open-record]')) onOpenRecord(t.dataset.openRecord);
    else if (t.matches('[data-open-decisions]')) onOpenRecord(t.dataset.openDecisions, 'decisions');
    else if (t.matches('[data-goto-upload]')) {
      closeDrawer({ returnFocus: false }).then(() => {
        const zone = $('[data-dropzone]');
        zone.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
        zone.focus({ preventScroll: true });
      });
    }
  });
}

/** 改基準日（5-5）：全部重算，代號不變，存進這筆紀錄 */
function changeClosingDate(date) {
  const s = session.state;
  if (!s || s.failed || date === s.closingDate) return;
  session.setClosingDate(date);
  renderAll();
  saveToRecord((rec) => { rec.closingDate = date; });
}

/** 另一個分頁的通知（第八節） */
function listenOtherTabs() {
  if (typeof BroadcastChannel === 'function') {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (e) => {
        const m = e.data || {};
        if (m.type === 'deleted') {
          const cur = session.state?.record;
          if (cur?.persisted && cur.id === m.id) markRecordDeleted();
        } else if (m.type === 'reset') {
          addNotice(STORE_MESSAGES.resetElsewhere, 'warn');
        }
        refreshMeta();
      };
    } catch { channel = null; }
  }
  // 漏掉通知也沒關係：分頁回到前景時再讀一次資料庫，確認開著的紀錄還在
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible' || persist.mode !== 'idb') return;
    const cur = session.state?.record;
    if (cur?.persisted && !cur.deleted) {
      try { if (!(await persist.store.hasUpload(cur.id))) markRecordDeleted(); } catch { /* 略過 */ }
    }
    refreshMeta();
  });
}

/** 打開網頁（5-3）：新分頁開最新一筆；重新整理回到原本開著的那一筆 */
async function startPersistence() {
  const r = await openStore();
  if (!r.ok) {
    persist.mode = 'memory';
    renderAll();
    return;
  }
  persist.mode = 'idb';
  persist.store = r.store;
  listenOtherTabs();
  await refreshMeta();
  if (session.state) { renderAll(); return; } // 資料庫還沒開好前就已經上傳了：不換掉畫面
  const wanted = getOpenId();
  let opened = false;
  if (wanted) {
    opened = await openRecord(wanted).catch(() => false);
    if (!opened) setOpenId(null);
  }
  if (!opened) {
    const latest = persist.history[0]?.id;
    if (latest) {
      opened = await openRecord(latest).catch(() => false);
      if (opened && wanted) addNotice(STORE_MESSAGES.openedLatestInstead, 'warn');
    }
  }
  renderAll();
}

/** 虧損排行點一列：捲到下方明細的那張訂單並短暫標亮 */
function gotoOrder(idx) {
  const box = document.querySelector(`[data-order-idx="${CSS.escape(idx)}"]`);
  if (!box) return;
  openCardOf(box);
  box.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
  box.classList.remove('is-flash');
  void box.offsetWidth;
  box.classList.add('is-flash');
}

function gotoCustomer(key) {
  const row = document.querySelector(`tr[data-cust="${CSS.escape(key)}"]`);
  if (!row) return;
  openCardOf(row); // 熱力圖卡片收著時先打開
  row.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
  row.classList.remove('is-flash');
  void row.offsetWidth;
  row.classList.add('is-flash');
}

export function boot() {
  document.documentElement.classList.add('is-ready');
  watchNetwork();
  bind();
  renderAll();
  updateLive();
  setInterval(updateLive, 3000);
  startPersistence();
}
