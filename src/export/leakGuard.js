// ============================================================
// 外流檢查：任何要「離開這個分頁」的文字（交接包畫面、一鍵複製、下載檔）
// 在交出去之前都要先過這一關。
// ------------------------------------------------------------
// 檢查兩類不該出現的內容：
//   1. 讀檔提示：發現什麼、原始值、技術細節（只給經理在畫面上看）
//   2. 可識別客戶的原始值：客戶名稱、統編、聯絡人、電話、Email、地址、備註
// 有任何一項出現就回報，呼叫端必須擋下，不得顯示、複製或下載。
// 第二階段的交接包產生器與下載功能都要呼叫 assertNoLeak()。
// ============================================================

/** 原始值中會識別客戶的欄位（config.js 的 key）。 */
export const SENSITIVE_KEYS = ['custName', 'taxId', 'contact', 'phone', 'email', 'address', 'note'];

/** 太短的值（例如 1～2 個字）比對會誤判，略過。 */
const MIN_LEN = 3;

/**
 * 找出 text 裡出現的讀檔提示或客戶原始值。
 * @param {string} text  準備交出去的文字
 * @param {{ rows: any[], issues: any[] }} readResult  readErpCsv 的回傳值
 * @returns {{ kind: 'issueFound'|'issueRaw'|'issueTech'|'rawValue', sample: string, excelRow: number|null }[]}
 */
export function findLeaks(text, readResult) {
  const leaks = [];
  const seen = new Set();
  const add = (kind, value, excelRow) => {
    const v = String(value ?? '').trim();
    if (v.length < MIN_LEN) return;
    const key = `${kind}\u0000${v}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (text.includes(v)) leaks.push({ kind, sample: v, excelRow: excelRow ?? null });
  };

  for (const i of readResult?.issues || []) {
    add('issueFound', i.found, i.excelRow);
    add('issueRaw', i.rawValue, i.excelRow);
    add('issueTech', i.techDetail, i.excelRow);
  }
  for (const r of readResult?.rows || []) {
    for (const k of SENSITIVE_KEYS) {
      add('rawValue', r.raw?.[k], r.excelRow);
      add('rawValue', r.values?.[k], r.excelRow);
    }
  }
  return leaks;
}

/** 有外流就丟錯（錯誤訊息不含外流內容本身，避免二次外流到記錄裡）。 */
export function assertNoLeak(text, readResult) {
  const leaks = findLeaks(text, readResult);
  if (leaks.length) {
    const err = new Error(`交接內容含有 ${leaks.length} 項不應外流的資料，已擋下。`);
    err.leaks = leaks;
    throw err;
  }
}
