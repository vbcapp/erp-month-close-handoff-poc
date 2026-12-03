// ============================================================
// 外流檢查：任何要「離開這個分頁」的文字（交接包畫面、一鍵複製、下載檔）
// 在交出去之前都要先過這一關。
// ------------------------------------------------------------
// 檢查兩類不該出現的內容（計算規格 5-1 規則 5、欄位處理表）：
//   1. 提示內容：讀檔提示、沒有算進報表的資料、建議確認清單裡的
//      發現什麼、原始值、技術細節（只給經理在畫面上看）
//   2. 可識別客戶或交易的原始文字值：客戶名稱、統編、ERP 客戶代號、聯絡人、
//      電話、Email、地址、業務員、訂單單號、品號、品名、備註
// 只比對交接包的「資料片段」（程式算出來的代號與數字）；固定說明文字是寫死的，
// 原始值剛好和固定文字相同屬於巧合，交給自我檢查標示「出現在固定說明文字中」。
// 純數字、日期這類值不在這裡比（千元數字可能剛好相同），價格由自我檢查標黃色。
// 有任何一項出現就回報，呼叫端必須擋下，不得顯示、複製或下載。
// ============================================================

/** 原始值中會識別客戶或交易的欄位（config.js 的 key）。 */
export const SENSITIVE_KEYS = [
  'custName', 'taxId', 'custCode', 'contact', 'phone', 'email', 'address',
  'salesRep', 'orderNo', 'itemNo', 'itemName', 'note',
];

/** 太短的值比對會誤判，略過（交接包規格第六節：至少 2 個字）。 */
const MIN_LEN = 2;

/** 只有數字、符號、日期字樣的值不比（例如「12,000」「2026/06/30」） */
const NUMERIC_LIKE = /^[\s\d０-９,，.．\-－/／()（）$＄%％NTnt年月日:：+＋]+$/;

/** 代碼類欄位：就算全是數字也要比（統編、電話、單號不會以這種長相出現在交接包的數字裡） */
const ID_KEYS = new Set(['taxId', 'custCode', 'phone', 'orderNo', 'itemNo']);
const ID_LABELS = new Set(['統一編號', '客戶代號', '聯絡電話', '訂單單號', '品號']);

function dataText(handoffOrText) {
  if (typeof handoffOrText === 'string') return [handoffOrText];
  return (handoffOrText?.segments || []).filter((s) => s.kind === 'data').map((s) => s.text);
}

function issuesOf(sources) {
  const out = [];
  const read = sources?.read || sources;
  for (const i of read?.issues || []) out.push(i);
  const clean = sources?.clean;
  if (clean) {
    for (const p of clean.pending || []) for (const r of p.reasons) out.push(r);
    for (const r of clean.reminders || []) out.push(r);
    for (const r of clean.fileNotices || []) out.push(r);
  }
  for (const r of sources?.report?.remindersByDate || []) out.push(r);
  for (const row of read?.rows || []) if (row.rowIssue) out.push(row.rowIssue);
  return out;
}

/**
 * 找出交接包資料片段裡出現的提示內容或原始值。
 * @param {string|{segments:{kind:string,text:string}[]}} handoffOrText
 *        交接包物件（只看 data 片段）或純文字（整段都看）
 * @param {object} sources  { read, clean?, report? }；也接受直接傳 readErpCsv 的結果
 * @returns {{ kind: 'issueFound'|'issueRaw'|'issueTech'|'rawValue', excelRow: number|null }[]}
 *          回報裡不帶外流內容本身，避免二次外流到記錄裡
 */
export function findLeaks(handoffOrText, sources) {
  const parts = dataText(handoffOrText);
  const leaks = [];
  const seen = new Set();
  const add = (kind, value, excelRow, isId = false) => {
    const v = String(value ?? '').trim();
    if (v.length < MIN_LEN || (!isId && NUMERIC_LIKE.test(v))) return;
    // 很短的純數字代碼（例如品號「30」）會和交接包的天數、筆數撞在一起，交給自我檢查
    if (isId && /^\d+$/.test(v) && v.length < 6) return;
    const key = `${kind}\u0000${v}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (parts.some((p) => p.includes(v))) leaks.push({ kind, excelRow: excelRow ?? null });
  };

  for (const i of issuesOf(sources)) {
    add('issueFound', i.found, i.excelRow);
    add('issueRaw', i.rawValue, i.excelRow, ID_LABELS.has(i.column));
    add('issueTech', i.techDetail, i.excelRow);
  }
  const read = sources?.read || sources;
  for (const r of read?.rows || []) {
    for (const k of SENSITIVE_KEYS) {
      add('rawValue', r.raw?.[k], r.excelRow, ID_KEYS.has(k));
      if (typeof r.values?.[k] === 'string') add('rawValue', r.values[k], r.excelRow, ID_KEYS.has(k));
    }
  }
  return leaks;
}

/** 有外流就丟錯（錯誤訊息不含外流內容本身）。 */
export function assertNoLeak(handoffOrText, sources) {
  const leaks = findLeaks(handoffOrText, sources);
  if (leaks.length) {
    const err = new Error(`交接內容含有 ${leaks.length} 項不應外流的資料，已擋下。`);
    err.leaks = leaks;
    throw err;
  }
}
