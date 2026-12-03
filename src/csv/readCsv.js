// ============================================================
// CSV 讀檔底層
// ------------------------------------------------------------
// 只負責「把檔案讀成乾淨的欄位值」：解碼、拆欄、日期／數字／代碼正規化，
// 並把讀不懂的地方列成提示。每則提示固定三層（文字在 src/issueText.js）：
//   發現什麼（第幾列、哪個欄位、原始值、不符合哪條規則）／可能原因／建議
// 不做商業判斷（例如哪些列算待處理、怎麼合併客戶），那是下一層依規格決定。
//
// 資料只存在呼叫端拿到的回傳物件裡（分頁記憶體），這裡不寫任何儲存空間。
// 提示內容只給畫面顯示，不得進入交接包或下載檔（見 src/export/leakGuard.js）。
// ============================================================

import { COLUMNS, TAX_ID_LENGTH, DATE_RULES } from '../config.js';
import { ISSUE_TEXT, DEFAULT_CAUSE, UNEXPECTED_ROW, UNEXPECTED_FILE } from '../issueText.js';

const EXPECTED_COLS = COLUMNS.length;

// ---------- 提示物件 ----------

/**
 * @typedef {Object} Issue
 * @property {'fatal'|'error'|'warn'} severity  fatal=整份檔案讀不了；error=這一列或這一格有問題；warn=讀得懂但值得注意
 * @property {string} code          分類代碼（對應 src/issueText.js）
 * @property {number|null} excelRow Excel 裡的第幾列（第 1 列是欄名）；整份檔案的問題為 null
 * @property {string|null} column   欄名
 * @property {string|null} rawValue 原始值（只在畫面顯示）
 * @property {string} found         發現什麼（一定有）
 * @property {string} cause         可能原因（沒有事先寫好時為 DEFAULT_CAUSE）
 * @property {boolean} causeKnown   cause 是否為事先寫好的原因
 * @property {string} suggestion    建議（可能是空字串）
 * @property {string} [techDetail]  未預期錯誤的技術細節，只在技術檢查面板顯示
 */

/** 組出「發現什麼」：第幾列、哪個欄位、原始值、不符合哪條規則。 */
function buildFound({ excelRow, column, rawValue, rule, extra }) {
  const where = excelRow ? `第 ${excelRow} 列` : '整份檔案';
  const col = column ? `「${column}」` : '';
  const raw = rawValue != null ? `原始值「${rawValue}」` : '';
  const head = [where + col, raw].filter(Boolean).join('，');
  return `${head}${extra ? `，${extra}` : ''}，不符合規則：${rule}。`;
}

export function makeIssue({ severity, code, excelRow = null, column = null, rawValue = null, extra = '', found, techDetail }) {
  const text = ISSUE_TEXT[code] || {};
  const issue = {
    severity,
    code,
    excelRow,
    column,
    rawValue,
    found: found || buildFound({ excelRow, column, rawValue, rule: text.rule || '（未定義的規則）', extra }),
    cause: text.cause || DEFAULT_CAUSE,
    causeKnown: Boolean(text.cause),
    suggestion: text.suggestion || '',
  };
  if (techDetail) issue.techDetail = techDetail;
  return issue;
}

function unexpectedIssue(excelRow, err) {
  return {
    severity: excelRow ? 'error' : 'fatal',
    code: excelRow ? 'unexpectedRow' : 'unexpectedFile',
    excelRow: excelRow || null,
    column: null,
    rawValue: null,
    found: excelRow ? UNEXPECTED_ROW.replace('{row}', excelRow) : UNEXPECTED_FILE,
    cause: DEFAULT_CAUSE,
    causeKnown: false,
    suggestion: '',
    techDetail: `${err?.name || 'Error'}: ${err?.message || String(err)}`,
  };
}

// ---------- 1. 解碼 ----------

/**
 * 把上傳檔案的位元組轉成文字。只接受 UTF-8（可帶 BOM）。
 * @param {ArrayBuffer|Uint8Array} bytes
 */
export function decodeBytes(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const hadBom = u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf;
  try {
    // fatal: 遇到不是 UTF-8 的位元組就丟錯，不默默換成亂碼
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(u8);
    return { ok: true, text: stripBom(text), hadBom };
  } catch {
    return { ok: false, error: makeIssue({ severity: 'fatal', code: 'encoding', extra: '用 UTF-8 讀取會出現亂碼' }) };
  }
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

// ---------- 2. 拆欄（RFC 4180：引號、跳脫引號、欄位內換行） ----------

/**
 * 把 CSV 文字拆成「記錄」陣列。每筆記錄附上它在 Excel 裡是第幾列（第一列是欄名）。
 * 欄位內換行不會多算列號，和經理在 Excel 看到的列號一致。
 */
export function splitRecords(text) {
  const records = [];
  let fields = [];
  let field = '';
  let inQuotes = false;
  let recordNo = 1;
  let i = 0;
  const n = text.length;

  const endField = () => { fields.push(field); field = ''; };
  const endRecord = () => {
    endField();
    records.push({ excelRow: recordNo, fields });
    fields = [];
    recordNo += 1;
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
  const unclosedQuoteRow = inQuotes ? recordNo : null;
  if (field !== '' || fields.length > 0) endRecord(); // 檔尾沒有換行時，最後一筆也要收
  return { records, unclosedQuoteRow };
}

// ---------- 3. 欄位值正規化 ----------
// 各函式回傳 { value, ... }；讀不懂時 value 為 null 並附 fail（對應 issueText.js 的 code）。
// 空白回傳 value: null, empty: true（不補零）。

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
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(s)) return { value: null, fail: 'numberNotNumeric' };
  let value = Number(s);
  if (negByParen) value = -value;
  if (Object.is(value, -0)) value = 0;
  return { value, wasFullWidth, negByParen };
}

/** 讀日期：西元（2026/07/03、2026-07-03、20260703）或民國（115/07/03、115年7月3日、1150703）。 */
export function parseDate(rawIn) {
  const raw = trimAll(rawIn ?? '');
  if (raw === '') return { value: null, empty: true };
  let s = toHalfWidth(raw).replace(/^民國\s*/, '');
  s = s.replace(/\s+\d{1,2}:\d{2}(:\d{2})?$/, ''); // Excel 有時會帶時間

  let match;
  if (!((match = /^(\d{1,4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(s))
     || (match = /^(\d{1,4})年(\d{1,2})月(\d{1,2})日?$/.exec(s))
     || (match = /^(\d{4})(\d{2})(\d{2})$/.exec(s))
     || (match = /^(\d{3})(\d{2})(\d{2})$/.exec(s)))) { // 民國 7 碼，例如 1150703
    return { value: null, fail: 'dateUnreadable' };
  }
  const [, y, m, d] = match;
  const isRoc = y.length <= 3;
  const year = Number(y) + (isRoc ? DATE_RULES.rocOffset : 0);
  const month = Number(m);
  const day = Number(d);
  if (year < DATE_RULES.minYear || year > DATE_RULES.maxYear) return { value: null, fail: 'dateYearRange' };
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return { value: null, fail: 'dateNotExist' };
  }
  const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { value: iso, isRoc };
}

/** 代碼類：一律文字、保留前導零。偵測 Excel 轉成科學記號的情況。 */
export function parseId(rawIn) {
  const raw = trimAll(rawIn ?? '');
  if (raw === '') return { value: null, empty: true };
  const s = trimAll(toHalfWidth(unwrapExcelText(raw)));
  if (/^\d(\.\d+)?E\+\d+$/i.test(s)) return { value: null, fail: 'idScientific' };
  return { value: s, wasFullWidth: s !== raw };
}

export function parseText(rawIn) {
  const raw = trimAll(rawIn ?? '');
  return raw === '' ? { value: null, empty: true } : { value: raw };
}

const PARSERS = { date: parseDate, number: parseNumber, id: parseId, text: parseText };

// ---------- 4. 主流程 ----------

function normalizeHeader(s) {
  return toHalfWidth(stripBom(s ?? '')).replace(/[\s　]+/g, '').toLowerCase();
}

/**
 * 讀一份 ERP 訂單明細 CSV。
 * @param {string|ArrayBuffer|Uint8Array} input  檔案文字或位元組
 * @param {{ parsers?: Partial<typeof PARSERS> }} [options]  parsers 只給測試用（模擬未預期錯誤）
 */
export function readErpCsv(input, options = {}) {
  const t0 = now();
  const meta = { hadBom: false, totalRecords: 0, dataRows: 0, blankRows: 0, rocDates: 0, fullWidthValues: 0, unexpected: 0, elapsedMs: 0 };
  const issues = [];
  const rows = [];
  const done = (ok) => { meta.elapsedMs = Math.round((now() - t0) * 10) / 10; return { ok, rows: ok ? rows : [], issues, meta }; };

  try {
    return readInner(input, options, meta, issues, rows, done);
  } catch (err) {
    meta.unexpected += 1;
    issues.push(unexpectedIssue(null, err));
    return done(false);
  }
}

function readInner(input, options, meta, issues, rows, done) {
  const parsers = { ...PARSERS, ...(options.parsers || {}) };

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
    issues.push(makeIssue({ severity: 'fatal', code: 'empty', extra: '沒有任何內容' }));
    return done(false);
  }

  const { records, unclosedQuoteRow } = splitRecords(text);
  meta.totalRecords = records.length;
  if (unclosedQuoteRow) {
    issues.push(makeIssue({ severity: 'error', code: 'unclosedQuote', excelRow: unclosedQuoteRow, extra: '有引號開頭但沒有結束' }));
  }

  // --- 欄名檢查 ---
  const header = records[0].fields;
  // Excel 有時會在每一列尾端多加幾個空欄。記下欄名列的原始寬度：
  // 只有「和欄名列一樣寬、而且多出來的都是空白」的資料列才當成正常，
  // 避免把「地址裡有逗號沒加引號、剛好備註空白」這種錯位列默默吃進來。
  const headerWidth = header.length;
  while (header.length > EXPECTED_COLS && trimAll(header[header.length - 1]) === '') header.pop();
  if (header.length === 1 && header[0].includes('\t')) {
    issues.push(makeIssue({ severity: 'fatal', code: 'delimiter', excelRow: 1, extra: '整列只有一格且含 Tab 字元' }));
    return done(false);
  }
  const mismatches = [];
  for (let c = 0; c < Math.max(EXPECTED_COLS, header.length); c += 1) {
    const want = COLUMNS[c]?.label;
    const got = trimAll(header[c] ?? '');
    if (normalizeHeader(got) !== normalizeHeader(want)) {
      mismatches.push(`第 ${c + 1} 欄原始值「${got || '（空白）'}」應為「${want || '（不應有這一欄）'}」`);
    }
  }
  if (mismatches.length) {
    const list = mismatches.slice(0, 3).join('；') + (mismatches.length > 3 ? `；另有 ${mismatches.length - 3} 欄不同` : '');
    issues.push(makeIssue({
      severity: 'fatal', code: 'header', excelRow: 1, column: '欄名列',
      found: `第 1 列（欄名列）共 ${header.length} 欄，${list}，不符合規則：${ISSUE_TEXT.header.rule}。`,
    }));
    return done(false);
  }

  // --- 逐列讀取 ---
  for (let r = 1; r < records.length; r += 1) {
    const { excelRow, fields } = records[r];
    if (fields.every((f) => trimAll(f) === '')) { meta.blankRows += 1; continue; }
    meta.dataRows += 1;
    try {
      rows.push(readRow(excelRow, fields, headerWidth, parsers, meta, issues));
    } catch (err) {
      // 程式沒預料到的錯誤：這一列列入待處理，技術細節只放技術檢查面板
      meta.unexpected += 1;
      const iss = unexpectedIssue(excelRow, err);
      issues.push(iss);
      const raw = {};
      COLUMNS.forEach((col, c) => { raw[col.key] = fields[c] ?? ''; });
      rows.push({ excelRow, values: Object.fromEntries(COLUMNS.map((col) => [col.key, null])), raw, issues: [iss], unreadable: true });
    }
  }

  if (meta.dataRows === 0) {
    issues.push(makeIssue({ severity: 'fatal', code: 'noData', extra: '只有欄名' }));
    return done(false);
  }
  return done(true);
}

function readRow(excelRow, fieldsIn, headerWidth, parsers, meta, issues) {
  let fields = fieldsIn;
  if (headerWidth > EXPECTED_COLS && fields.length === headerWidth
      && fields.slice(EXPECTED_COLS).every((f) => trimAll(f) === '')) {
    fields = fields.slice(0, EXPECTED_COLS);
  }

  const rowIssues = [];
  const raw = {};
  const values = {};

  if (fields.length !== EXPECTED_COLS) {
    const tooMany = fields.length > EXPECTED_COLS;
    // 原始值：多欄時給多出來的那幾格（看得出錯位從哪裡溢出），少欄時給最後一格（看得出在哪裡被截斷）
    const shownRaw = tooMany
      ? fields.slice(EXPECTED_COLS).map((f) => trimAll(f)).join('，')
      : trimAll(fields[fields.length - 1] ?? '');
    rowIssues.push(makeIssue({
      severity: 'error',
      code: tooMany ? 'columnTooMany' : 'columnTooFew',
      excelRow,
      column: tooMany ? `第 ${EXPECTED_COLS + 1} 欄以後（多出來的欄）` : `第 ${fields.length} 欄（最後一欄）`,
      rawValue: shownRaw || '（空白）',
      extra: `這一列共 ${fields.length} 欄`,
    }));
    COLUMNS.forEach((col, c) => { raw[col.key] = fields[c] ?? ''; values[col.key] = null; });
    issues.push(...rowIssues);
    return { excelRow, values, raw, issues: rowIssues, unreadable: true };
  }

  COLUMNS.forEach((col, c) => {
    const cell = fields[c];
    raw[col.key] = cell;
    const res = parsers[col.type](cell);
    values[col.key] = res.value;
    const shown = trimAll(cell ?? '');
    if (res.fail) {
      rowIssues.push(makeIssue({ severity: 'error', code: res.fail, excelRow, column: col.label, rawValue: shown }));
    }
    if (res.isRoc) meta.rocDates += 1;
    if (res.wasFullWidth) meta.fullWidthValues += 1;
    if (res.negByParen) {
      rowIssues.push(makeIssue({ severity: 'warn', code: 'parenNegative', excelRow, column: col.label, rawValue: shown }));
    }
  });

  // 統編碼數提醒（不刪、不補零）
  const tid = values.taxId;
  if (tid != null && !new RegExp(`^\\d{${TAX_ID_LENGTH}}$`).test(tid)) {
    const lostZero = /^\d+$/.test(tid) && tid.length < TAX_ID_LENGTH;
    rowIssues.push(makeIssue({
      severity: 'warn', code: lostZero ? 'taxIdShort' : 'taxIdFormat', excelRow, column: '統一編號',
      rawValue: trimAll(raw.taxId), extra: `共 ${tid.length} 碼`,
    }));
  }

  issues.push(...rowIssues);
  return { excelRow, values, raw, issues: rowIssues };
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
