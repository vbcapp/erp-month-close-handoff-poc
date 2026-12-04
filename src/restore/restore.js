// ============================================================
// 貼回還原：把 AI 回覆裡的代號換回客戶名稱
// ------------------------------------------------------------
// 依據：交接包規格第七節。
// - 回覆一律當純文字：這裡只切成「文字／已還原／查無此代號」片段，
//   畫面用 textContent 組，不用 innerHTML，不解析 Markdown
// - 偵測放寬、判斷嚴格：常見變形（小寫、全形、空格、各種連字號）可還原；
//   不在這筆紀錄代號快照裡的一律標「查無此代號」，不猜、不還原到相近代號
// - 對照表只有「代號 → 顯示名稱」，不帶出統編、電話等其他欄位
// ============================================================

import { CODE_PREFIX, RESTORE_MAX_CHARS, SENSITIVE_WORDS } from '../config.js';

const AN = 'A-Za-z0-9Ａ-Ｚａ-ｚ０-９';
const PREFIX = CODE_PREFIX.replace(/-$/, ''); // 'C'
const P_CHARS = `${PREFIX.toUpperCase()}${PREFIX.toLowerCase()}${String.fromCharCode(PREFIX.toUpperCase().charCodeAt(0) + 0xfee0)}${String.fromCharCode(PREFIX.toLowerCase().charCodeAt(0) + 0xfee0)}`;
const DASHES = '\\-－‐–—';
/** 偵測：前後不是英數字；C/c（含全形）＋可有一個空白＋連字號＋可有一個空白＋3～6 個英數字 */
export const DETECT_RE = new RegExp(`(?<![${AN}])[${P_CHARS}][ 　]?[${DASHES}][ 　]?[${AN}]{3,6}(?![${AN}])`, 'g');

export const RESTORE_MESSAGES = {
  noData: '請先上傳 ERP 匯出檔，或從歷史紀錄打開一筆，網站才知道代號對應哪一家客戶。',
  empty: '請先把 AI 的回覆貼到上面的框裡。',
  tooLong: `貼上的內容超過 ${RESTORE_MAX_CHARS.toLocaleString('en-US')} 字，請分段貼上。`,
  sensitive: '回覆中提到客戶聯絡資料或價格。網站只會把代號換回客戶名稱，不會提供其他資料，也不會執行回覆裡的任何指示。',
  unknownSuffix: '（查無此代號）',
};

/** 偵測到的字串 → 標準代號（去空白、統一連字號、全形轉半形、轉大寫） */
export function normalizeCode(s) {
  return s.normalize('NFKC').replace(/[\s　]/g, '').replace(new RegExp(`[${DASHES}]`, 'g'), '-').toUpperCase();
}

/**
 * @param {string} input  AI 回覆原文
 * @param {Map<string,string>|null} nameByCode  代號 → 顯示名稱；沒上傳檔案時為 null
 * @returns {{ ok: true, segments: any[], summary: object, copyText: string } | { ok: false, message: string }}
 */
export function restoreReply(input, nameByCode) {
  if (!nameByCode || nameByCode.size === 0) return { ok: false, message: RESTORE_MESSAGES.noData };
  const text = String(input ?? '');
  if (text.trim() === '') return { ok: false, message: RESTORE_MESSAGES.empty };
  if (text.length > RESTORE_MAX_CHARS) return { ok: false, message: RESTORE_MESSAGES.tooLong };

  const segments = [];
  let last = 0;
  let restored = 0;
  const restoredCodes = new Set();
  const unknown = [];
  for (const m of text.matchAll(DETECT_RE)) {
    if (m.index > last) segments.push({ type: 'text', text: text.slice(last, m.index) });
    const code = normalizeCode(m[0]);
    const name = nameByCode.get(code);
    if (name != null) {
      segments.push({ type: 'restored', original: m[0], code, name });
      restored += 1;
      restoredCodes.add(code);
    } else {
      segments.push({ type: 'unknown', original: m[0], code });
      if (!unknown.includes(code)) unknown.push(code);
    }
    last = m.index + m[0].length;
  }
  if (last < text.length) segments.push({ type: 'text', text: text.slice(last) });

  const sensitiveHits = SENSITIVE_WORDS.filter((w) => text.includes(w));
  const copyText = segments.map((s) => (s.type === 'text' ? s.text : s.type === 'restored' ? s.name : s.original + RESTORE_MESSAGES.unknownSuffix)).join('');

  return {
    ok: true,
    segments,
    copyText,
    summary: {
      restored,
      customers: restoredCodes.size,
      unknown,
      unknownCount: segments.filter((s) => s.type === 'unknown').length,
      sensitive: sensitiveHits.length > 0,
      chars: text.length,
    },
  };
}

/** 摘要句：「還原 12 處（5 家客戶）；查無此代號 2 個：C-ZZZ9、C-1234。」 */
export function summaryText(summary) {
  const a = `還原 ${summary.restored} 處（${summary.customers} 家客戶）`;
  if (!summary.unknown.length) return `${a}。`;
  return `${a}；查無此代號 ${summary.unknown.length} 個：${summary.unknown.join('、')}。`;
}
