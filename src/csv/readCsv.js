// ============================================================
// CSV 讀檔底層
// ------------------------------------------------------------
// 只負責「把檔案讀成乾淨的欄位值」：解碼、拆欄、日期／數字／代碼正規化，
// 並把讀不懂的地方列成問題清單（哪一列、哪一欄、什麼問題、建議怎麼做）。
// 不做商業判斷（例如哪些列算待處理、怎麼合併客戶），那是下一層依規格決定。
//
// 資料只存在呼叫端拿到的回傳物件裡（分頁記憶體），這裡不寫任何儲存空間。
// ============================================================

import { COLUMNS, TAX_ID_LENGTH, DATE_RULES } from '../config.js';

const EXPECTED_COLS = COLUMNS.length;

// ---------- 1. 解碼 ----------

/**
 * 把上傳檔案的位元組轉成文字。只接受 UTF-8（可帶 BOM）。
 * @param {ArrayBuffer|Uint8Array} bytes
 * @returns {{ ok: true, text: string, hadBom: boolean } | { ok: false, error: Issue }}
 */
export function decodeBytes(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const hadBom = u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf;
  try {
    // fatal: 遇到不是 UTF-8 的位元組就丟錯，不默默換成亂碼
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(u8);
    return { ok: true, text: stripBom(text), hadBom };
  } catch {
    return {
      ok: false,
      error: issue({
        severity: 'fatal',
        code: 'encoding',
        message: '檔案不是 UTF-8 編碼，中文會變成亂碼，所以沒有讀取。',
        suggestion: '用 Excel 開啟後「另存新檔」，存檔類型選「CSV UTF-8（逗號分隔）」，再上傳一次。',
      }),
    };
  }
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// ---------- 2. 拆欄（RFC 4180：引號、跳脫引號、欄位內換行） ----------

/**
 * 把 CSV 文字拆成「記錄」陣列。每筆記錄附上它在 Excel 裡是第幾列（第一列是欄名）。
 * @param {string} text
 * @returns {{ records: { excelRow: number, fields: string[] }[], unclosedQuoteRow: number|null }}
 */
export function splitRecords(text) {
  const records = [];
  let fields = [];
  let field = '';
  let inQuotes = false;
  let excelRow = 1;
  let recordStartRow = 1;
  let i = 0;
  const n = text.length;

  const endField = () => { fields.push(field); field = ''; };
  const endRecord = () => {
    endField();
    records.push({ excelRow: recordStartRow, fields });
    fields = [];
    excelRow += 1;
    recordStartRow = excelRow;
  };

  while (i < n) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i += 1; continue;
      }
      field += ch; i += 1; continue;
    }
    if (ch === '"' && field.trim() === '') { field = ''; inQuotes = true; i += 1; continue; }
    if (ch === ',') { endField(); i += 1; continue; }
    if (ch === '\r') { endRecord(); i += text[i + 1] === '\n' ? 2 : 1; continue; }
    if (ch === '\n') { endRecord(); i += 1; continue; }
    field += ch; i += 1;
  }
  const unclosedQuoteRow = inQuotes ? recordStartRow : null;
  // 檔尾沒有換行時，最後一筆也要收
  if (field !== '' || fields.length > 0) endRecord();
  return { records, unclosedQuoteRow };
}

// ---------- 3. 欄位值正規化 ----------

/** 全形英數、全形符號、全形空白 → 半形（NFKC），只用在數字、日期、代碼。 */
function toHalfWidth(s) {
  return s.normalize('NFKC').replace(/[−‒–﹣]/g, '-');
}

/** 去掉前後空白（含全形空白、不換行空白）。 */
function trimAll(s) {
  return s.replace(/^[\s　 ]+|[\s　 ]+$/g, '');
}

/** Excel 為了保留前導零常輸出 ="00123"，把外殼拿掉。 */
function unwrapExcelText(s) {
  const m = /^="(.*)"$/.exec(s);
  return m ? m[1] : s;
}

/**
 * 讀數字。回傳 { value, notes }；讀不懂時 value 為 null 並附 problem。
 * 空白回傳 value: null（不補零）。
 */
export function parseNumber(rawIn) {
  const raw = trimAll(rawIn ?? '');
  if (raw === '') return { value: null, empty: true };
  let s = toHalfWidth(unwrapExcelText(raw));
  const wasFullWidth = s !== raw;
  s = s.replace(/\s+/g, '');
  let negByParen = false;
  const paren = /^\((.*)\)$/.exec(s);
  if (paren) { s = paren[1]; negByParen = true; }
  // 千分位逗號：只在「數字,三位數字」的位置拿掉
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s)) {
    return { value: null, problem: `「${raw}」不是數字` };
  }
  let value = Number(s);
  if (negByParen) value = -value;
  if (Object.is(value, -0)) value = 0;
  return { value, wasFullWidth, negByParen };
}

/**
 * 讀日期：西元（2026/07/03、2026-07-03、20260703）或民國（115/07/03、115年7月3日、1150703）。
 * 回傳 { value: 'YYYY-MM-DD', isRoc } 或 { value: null, problem }。
 */
export function parseDate(rawIn) {
  const raw = trimAll(rawIn ?? '');
  if (raw === '') return { value: null, empty: true };
  let s = toHalfWidth(raw).replace(/^民國\s*/, '');
  // Excel 有時會帶時間：2026/07/03 00:00:00
  s = s.replace(/\s+\d{1,2}:\d{2}(:\d{2})?$/, '');

  let y, m, d;
  let match;
  if ((match = /^(\d{1,4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(s))) {
    [, y, m, d] = match;
  } else if ((match = /^(\d{1,4})年(\d{1,2})月(\d{1,2})日?$/.exec(s))) {
    [, y, m, d] = match;
  } else if ((match = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) {
    [, y, m, d] = match;
  } else if ((match = /^(\d{3})(\d{2})(\d{2})$/.exec(s))) {
    [, y, m, d] = match; // 民國 7 碼，例如 1150703
  } else {
    return { value: null, problem: `「${raw}」看不出是哪一天` };
  }

  const isRoc = y.length <= 3;
  const year = Number(y) + (isRoc ? DATE_RULES.rocOffset : 0);
  const month = Number(m);
  const day = Number(d);
  if (year < DATE_RULES.minYear || year > DATE_RULES.maxYear) {
    return { value: null, problem: `「${raw}」的年份（${year}）不合理` };
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return { value: null, problem: `「${raw}」不是存在的日期` };
  }
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { value: iso, isRoc };
}

/** 代碼類：一律文字、保留前導零。偵測 Excel 轉成科學記號的情況。 */
export function parseId(rawIn) {
  const raw = trimAll(rawIn ?? '');
  if (raw === '') return { value: null, empty: true };
  const s = trimAll(toHalfWidth(unwrapExcelText(raw)));
  if (/^\d(\.\d+)?E\+\d+$/i.test(s)) {
    return { value: null, problem: `「${raw}」被 Excel 轉成科學記號，原本的號碼已經看不出來` };
  }
  return { value: s, wasFullWidth: s !== raw };
}

export function parseText(rawIn) {
  const raw = trimAll(rawIn ?? '');
  return raw === '' ? { value: null, empty: true } : { value: raw };
}

const PARSERS = { date: parseDate, number: parseNumber, id: parseId, text: parseText };

// ---------- 4. 主流程 ----------

/**
 * @typedef {Object} Issue
 * @property {'fatal'|'error'|'warn'|'info'} severity  fatal=整份檔案讀不了；error=這一格讀不懂；warn=讀得懂但值得注意；info=自動轉換紀錄
 * @property {string} code        程式用的分類代碼
 * @property {number|null} excelRow  Excel 裡的第幾列（第 1 列是欄名）
 * @property {string|null} column  欄名
 * @property {string} message     給經理看的說明
 * @property {string} suggestion  建議怎麼處理
 */
function issue({ severity, code, excelRow = null, column = null, message, suggestion = '' }) {
  return { severity, code, excelRow, column, message, suggestion };
}

function normalizeHeader(s) {
  return toHalfWidth(stripBom(s ?? '')).replace(/[\s　]+/g, '').toLowerCase();
}

/**
 * 讀一份 ERP 訂單明細 CSV。
 * @param {string|ArrayBuffer|Uint8Array} input  檔案文字或位元組
 * @returns {{
 *   ok: boolean,
 *   rows: { excelRow: number, values: Record<string, any>, raw: Record<string,string>, issues: Issue[] }[],
 *   issues: Issue[],
 *   meta: { hadBom: boolean, totalRecords: number, dataRows: number, blankRows: number,
 *           rocDates: number, fullWidthValues: number, elapsedMs: number }
 * }}
 */
export function readErpCsv(input) {
  const t0 = now();
  const meta = { hadBom: false, totalRecords: 0, dataRows: 0, blankRows: 0, rocDates: 0, fullWidthValues: 0, elapsedMs: 0 };
  const issues = [];
  const done = (ok, rows = []) => { meta.elapsedMs = Math.round((now() - t0) * 10) / 10; return { ok, rows, issues, meta }; };

  let text;
  if (typeof input === 'string') {
    meta.hadBom = input.charCodeAt(0) === 0xfeff;
    text = stripBom(input);
  } else {
    const dec = decodeBytes(input);
    if (!dec.ok) { issues.push(dec.error); return done(false); }
    text = dec.text; meta.hadBom = dec.hadBom;
  }

  if (text.trim() === '') {
    issues.push(issue({ severity: 'fatal', code: 'empty', message: '檔案是空的。', suggestion: '確認從 ERP 匯出時有選到資料區間。' }));
    return done(false);
  }

  const { records, unclosedQuoteRow } = splitRecords(text);
  meta.totalRecords = records.length;
  if (unclosedQuoteRow) {
    issues.push(issue({
      severity: 'error', code: 'unclosedQuote', excelRow: unclosedQuoteRow,
      message: `第 ${unclosedQuoteRow} 列開頭有引號（"）但沒有結束，後面的內容可能被併進同一格。`,
      suggestion: '在 Excel 檢查這一列的備註或地址是否有單獨一個引號，刪掉後重新匯出。',
    }));
  }

  // --- 欄名檢查 ---
  const header = records[0].fields;
  // Excel 有時會在每一列尾端多加幾個空欄。記下欄名列的原始寬度：
  // 只有「和欄名列一樣寬、而且多出來的都是空白」的資料列才當成正常，
  // 避免把「地址裡有逗號沒加引號、剛好備註空白」這種錯位列默默吃進來。
  const headerWidth = header.length;
  while (header.length > EXPECTED_COLS && trimAll(header[header.length - 1]) === '') header.pop();
  if (header.length === 1 && header[0].includes('\t')) {
    issues.push(issue({ severity: 'fatal', code: 'delimiter', excelRow: 1, message: '這份檔案是用 Tab 分隔，不是逗號分隔的 CSV。', suggestion: '在 Excel 另存為「CSV UTF-8（逗號分隔）」。' }));
    return done(false);
  }
  const mismatches = [];
  for (let c = 0; c < EXPECTED_COLS; c += 1) {
    if (normalizeHeader(header[c]) !== normalizeHeader(COLUMNS[c].label)) {
      mismatches.push(`第 ${c + 1} 欄應為「${COLUMNS[c].label}」，檔案是「${trimAll(header[c] ?? '') || '（空白）'}」`);
    }
  }
  if (header.length !== EXPECTED_COLS || mismatches.length) {
    issues.push(issue({
      severity: 'fatal', code: 'header', excelRow: 1,
      message: `欄名和 ERP 訂單明細的 20 欄格式對不上（檔案有 ${header.length} 欄）。${mismatches.slice(0, 3).join('；')}${mismatches.length > 3 ? `；另有 ${mismatches.length - 3} 欄不同` : ''}`,
      suggestion: '確認匯出的是「訂單明細」報表，且沒有在 Excel 裡新增、刪除或搬動欄位。',
    }));
    return done(false);
  }

  // --- 逐列讀取 ---
  const rows = [];
  for (let r = 1; r < records.length; r += 1) {
    const { excelRow, fields } = records[r];
    if (fields.every((f) => trimAll(f) === '')) { meta.blankRows += 1; continue; }
    if (headerWidth > EXPECTED_COLS && fields.length === headerWidth
        && fields.slice(EXPECTED_COLS).every((f) => trimAll(f) === '')) {
      fields.length = EXPECTED_COLS;
    }

    const rowIssues = [];
    const raw = {};
    const values = {};

    if (fields.length !== EXPECTED_COLS) {
      rowIssues.push(issue({
        severity: 'error', code: 'columnCount', excelRow,
        message: `第 ${excelRow} 列有 ${fields.length} 欄，應該是 ${EXPECTED_COLS} 欄，欄位可能錯位，這一列沒有讀取。`,
        suggestion: fields.length > EXPECTED_COLS
          ? '多半是備註或地址裡有逗號但沒加引號。請在 ERP 重新匯出，或在 Excel 修正這一格。'
          : '這一列可能被截斷，請在 ERP 重新匯出。',
      }));
      COLUMNS.forEach((col, c) => { raw[col.key] = fields[c] ?? ''; values[col.key] = null; });
      rows.push({ excelRow, values, raw, issues: rowIssues, unreadable: true });
      issues.push(...rowIssues);
      meta.dataRows += 1;
      continue;
    }

    COLUMNS.forEach((col, c) => {
      const cell = fields[c];
      raw[col.key] = cell;
      const res = PARSERS[col.type](cell);
      values[col.key] = res.value;
      if (res.problem) {
        rowIssues.push(issue({
          severity: 'error', code: `bad_${col.type}`, excelRow, column: col.label,
          message: `第 ${excelRow} 列「${col.label}」：${res.problem}。`,
          suggestion: suggestionFor(col.type),
        }));
      }
      if (res.isRoc) meta.rocDates += 1;
      if (res.wasFullWidth) meta.fullWidthValues += 1;
      if (res.negByParen) {
        rowIssues.push(issue({ severity: 'warn', code: 'parenNegative', excelRow, column: col.label,
          message: `第 ${excelRow} 列「${col.label}」用括號表示負數（${trimAll(cell)}），已當成負數讀取。`, suggestion: '請確認這筆是退貨或折讓。' }));
      }
    });

    // 統編碼數提醒（不刪、不補零）
    const tid = values.taxId;
    if (tid != null && !new RegExp(`^\\d{${TAX_ID_LENGTH}}$`).test(tid)) {
      const lostZero = /^\d+$/.test(tid) && tid.length < TAX_ID_LENGTH;
      rowIssues.push(issue({
        severity: 'warn', code: 'taxIdFormat', excelRow, column: '統一編號',
        message: `第 ${excelRow} 列統一編號「${tid}」不是 ${TAX_ID_LENGTH} 碼數字${lostZero ? '，可能是 Excel 把開頭的 0 吃掉了' : ''}。`,
        suggestion: lostZero ? '請回 ERP 確認正確統編；本工具不會自動補 0。' : '請回 ERP 確認正確統編。',
      }));
    }

    rows.push({ excelRow, values, raw, issues: rowIssues });
    issues.push(...rowIssues);
    meta.dataRows += 1;
  }

  if (meta.dataRows === 0) {
    issues.push(issue({ severity: 'fatal', code: 'noData', message: '檔案只有欄名，沒有任何訂單資料。', suggestion: '確認匯出時有選到資料區間。' }));
    return done(false);
  }
  return done(true, rows);
}

function suggestionFor(type) {
  switch (type) {
    case 'date': return '請改成 2026/07/03 或民國 115/07/03 這類寫法。';
    case 'number': return '請確認這一格只有數字（可含負號、小數點、千分位逗號）。';
    case 'id': return '在 Excel 把這一欄設成「文字」格式後重新匯出。';
    default: return '';
  }
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
