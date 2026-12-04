// ============================================================
// CSV 讀檔底層
// ------------------------------------------------------------
// 只負責「把檔案讀成乾淨的欄位值」：解碼、拆欄、日期／數字／代碼正規化，
// 並把讀不懂的地方列成提示。每則提示固定三層（文字在 src/issueText.js）：
//   發現什麼（第幾列、哪個欄位、原始值、不符合哪條規則）／可能原因／建議
// 不做商業判斷（例如哪些列算待處理、怎麼合併客戶），那是下一層依規格決定。
//
// 資料只存在呼叫端拿到的回傳物件裡（記憶體），這裡不寫任何儲存空間；要不要保存由畫面那一層決定。
// 提示內容只給畫面顯示，不得進入交接包或下載檔（見 src/export/leakGuard.js）。
// ============================================================

import { COLUMNS, DATE_RULES, FALLBACK_ENCODING, BIG5_MIN_HEADER_MATCH } from '../config.js';
import { ISSUE_TEXT, DEFAULT_CAUSE, UNEXPECTED_ROW, UNEXPECTED_FILE, RESULT } from '../issueText.js';

const EXPECTED_COLS = COLUMNS.length;
/** 幾欄以上欄名不同就合併成一則提示（計算規格 v2.4） */
const HEADER_MERGE_AT = 3;
/** 合併提示最多列幾個欄號，其餘用「⋯⋯」（計算規格 2-1 v2.4） */
const HEADER_MERGE_SHOW = 5;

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

const DEFAULT_RESULT = { fatal: RESULT.fileNotRead, error: RESULT.excluded, warn: RESULT.counted };

export function makeIssue({ severity, code, excelRow = null, column = null, rawValue = null, extra = '', found, techDetail, result }) {
  const text = ISSUE_TEXT[code] || {};
  const issue = {
    severity,
    code,
    excelRow,
    column,
    rawValue,
    found: found || text.found || buildFound({ excelRow, column, rawValue, rule: text.rule || '（未定義的規則）', extra }),
    cause: text.cause || DEFAULT_CAUSE,
    causeKnown: Boolean(text.cause),
    suggestion: text.suggestion || '',
    result: result || text.result || DEFAULT_RESULT[severity] || RESULT.counted,
  };
  if (techDetail) issue.techDetail = techDetail;
  return issue;
}

export function unexpectedIssue(excelRow, err) {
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
    result: excelRow ? RESULT.unexpected : RESULT.fileNotRead,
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
  // Excel（.xlsx）其實是 ZIP 壓縮檔，開頭是 PK
  if (u8.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 0x03 && u8[3] === 0x04) {
    return { ok: false, error: makeIssue({ severity: 'fatal', code: 'notCsv', extra: '內容是壓縮檔格式，不是純文字' }) };
  }
  const hadBom = u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf;
  try {
    // fatal: 遇到不是 UTF-8 的位元組就丟錯，不默默換成亂碼
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(u8);
    return { ok: true, text: stripBom(text), hadBom, encoding: 'UTF-8' };
  } catch { /* 往下試退路編碼 */ }
  if (FALLBACK_ENCODING) {
    try {
      const text = new TextDecoder(FALLBACK_ENCODING, { fatal: true }).decode(u8);
      // 提示要等欄名核對過才加（readInner）：至少 10 個欄名對得上才算 Big5 讀成功（v2.3）
      return {
        ok: true, text: stripBom(text), hadBom: false, encoding: FALLBACK_ENCODING.toUpperCase(),
        notice: makeIssue({ severity: 'warn', code: 'encodingBig5' }),
      };
    } catch { /* 也不是 Big5 */ }
  }
  return { ok: false, error: makeIssue({ severity: 'fatal', code: 'encoding' }) };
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
  // 去掉空白、NT$、$、千分位逗號（計算規格 3-2）
  s = s.replace(/\s+/g, '').replace(/^NT\$/i, '').replace(/^\$/, '').replace(/,/g, '');
  let negByParen = false;
  const paren = /^\((.*)\)$/.exec(s);
  if (paren) { s = paren[1].replace(/^NT\$/i, '').replace(/^\$/, ''); negByParen = true; }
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
  // 只支援計算規格 3-1 列出的寫法；「2026年7月3日」「民國…」預設不支援（可改）
  const s = toHalfWidth(raw).replace(/\s+\d{1,2}:\d{2}(:\d{2})?$/, ''); // Excel 有時會帶時間

  let match;
  if (!((match = /^(\d{2,4})[/\-.](\d{1,2})[/\-.](\d{1,2})$/.exec(s))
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

/** 統一編號：去掉所有空白、全形轉半形；不補零、不刪字、不驗檢查碼（計算規格 3-3）。 */
export function parseTaxId(rawIn) {
  const raw = trimAll(rawIn ?? '');
  if (raw === '') return { value: null, empty: true };
  const s = toHalfWidth(unwrapExcelText(raw)).replace(/[\s\u3000]+/g, '');
  if (/^\d(\.\d+)?E\+\d+$/i.test(s)) return { value: null, fail: 'idScientific' };
  return { value: s, wasFullWidth: s !== raw.replace(/[\s\u3000]+/g, '') };
}

export function parseText(rawIn) {
  const raw = trimAll(rawIn ?? '');
  return raw === '' ? { value: null, empty: true } : { value: raw };
}

const PARSERS = { date: parseDate, number: parseNumber, taxid: parseTaxId, id: parseId, text: parseText };

// ---------- 4. 主流程 ----------

/**
 * 欄名比對前的正規化（計算規格 v2.3「欄名比對」）：只做四件事——
 * 去掉 BOM、去掉前後空白（含全形空白）、全形轉半形、英文字母不分大小寫。
 * 其他差異（中間有空白、同義詞、簡體字、英文欄名）一律視為不同欄名。
 */
function normalizeHeader(s) {
  return trimAll(toHalfWidth(stripBom(s ?? ''))).toLowerCase();
}

/** 第一列有幾個標準欄名對得上（不管位置，每個標準欄名最多算一次） */
function countHeaderMatch(header) {
  const got = new Set(header.map((h) => normalizeHeader(h)));
  return COLUMNS.filter((col) => got.has(normalizeHeader(col.label))).length;
}

/**
 * 讀一份 ERP 訂單明細 CSV。
 * 回傳：
 * - issues：整份檔案層級的提示（編碼、欄名、引號…），fatal 表示整份沒讀
 * - rows：每一筆資料列 { excelRow, raw, values, fails, parenKeys, rowIssue? }
 *     fails：讀不懂的欄位 { key: { code, raw } }（下一層決定要不要列待處理）
 *     rowIssue：整列讀不了（欄數不符、未預期錯誤）
 * @param {string|ArrayBuffer|Uint8Array} input  檔案文字或位元組
 * @param {{ parsers?: object }} [options]  parsers 只給測試用（模擬未預期錯誤）
 */
export function readErpCsv(input, options = {}) {
  const t0 = now();
  const meta = {
    encoding: 'UTF-8', hadBom: false, totalRecords: 0, dataRows: 0, blankRows: 0,
    columnMismatchRows: 0, rocDates: 0, fullWidthValues: 0, unexpected: 0, elapsedMs: 0,
    columnOrder: null, headerCase: null, headerMap: null, headerMismatches: [], big5HeaderMatch: null,
  };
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
  let big5Notice = null;
  if (typeof input === 'string') {
    meta.hadBom = input.charCodeAt(0) === 0xfeff;
    text = stripBom(input);
  } else {
    const dec = decodeBytes(input);
    if (!dec.ok) { issues.push(dec.error); return done(false); }
    text = dec.text; meta.hadBom = dec.hadBom; meta.encoding = dec.encoding;
    big5Notice = dec.notice || null;
  }

  if (text.trim() === '') {
    issues.push(makeIssue({ severity: 'fatal', code: 'empty', extra: '沒有任何內容' }));
    return done(false);
  }

  const { records, unclosedQuoteRow } = splitRecords(text);
  meta.totalRecords = records.length;
  if (unclosedQuoteRow) {
    issues.push(makeIssue({ severity: 'warn', code: 'unclosedQuote', excelRow: unclosedQuoteRow, extra: '有引號開頭但沒有結束' }));
  }

  // --- 欄名檢查（計算規格二：欄數不是 20 → 停止；欄名只是順序不同 → 照欄名讀；欄名不同 → 提示並照順序讀） ---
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
  if (big5Notice) {
    // 計算規格第二節 v2.3 防呆：Big5 嚴格解碼成功（decodeBytes）而且第一列至少 10 個欄名對得上，才當成 Big5 檔，
    // 之後照 H1～H4 處理；欄名對得上的太少 → 多半是其他編碼被誤當 Big5，整份不讀
    meta.big5HeaderMatch = countHeaderMatch(header);
    if (meta.big5HeaderMatch < BIG5_MIN_HEADER_MATCH) {
      issues.push(makeIssue({ severity: 'fatal', code: 'encoding' }));
      return done(false);
    }
    issues.push(big5Notice);
  }
  if (header.length !== EXPECTED_COLS) {
    meta.headerCase = 'H3';
    issues.push(makeIssue({
      severity: 'fatal', code: 'headerCount', excelRow: 1, column: '欄名列',
      found: ISSUE_TEXT.headerCount.found.replace('{n}', header.length).replace('{want}', EXPECTED_COLS),
    }));
    return done(false);
  }
  // 欄名全部對得上、只是順序不同 → 照欄名對應讀取（本人 2026-12-03 決定，計算規格 v2.2）。
  // columnOrder[c] = 第 c 個標準欄位在這份檔案裡的位置；順序相同時為 null。
  // 欄名有缺、多出、重複或改名 → 不猜對應，維持下面「照欄位順序讀並逐欄提示」的處理。
  const columnOrder = matchByName(header);
  if (columnOrder) {
    meta.headerCase = 'H2';
    meta.columnOrder = columnOrder.map((i) => i + 1);
    meta.headerMap = COLUMNS.map((col, c) => ({ label: col.label, filePos: columnOrder[c] + 1, ok: true }));
    issues.push(makeIssue({ severity: 'warn', code: 'headerOrder', excelRow: 1, column: '欄名列' }));
    return readRows(records, headerWidth, parsers, meta, issues, rows, done, columnOrder);
  }

  // H1（順序也相同）或 H4（有欄名缺少、多出、改名或重複）：照欄位順序讀
  const headerIssues = [];
  meta.headerMap = [];
  for (let c = 0; c < EXPECTED_COLS; c += 1) {
    const want = COLUMNS[c].label;
    const got = trimAll(stripBom(header[c] ?? ''));
    const ok = normalizeHeader(got) === normalizeHeader(want);
    meta.headerMap.push({ label: want, filePos: c + 1, ok, got });
    if (!ok) {
      const t = ISSUE_TEXT.headerName;
      const iss = makeIssue({
        severity: 'warn', code: 'headerName', excelRow: 1, column: `第 ${c + 1} 欄`, rawValue: got || '（空白）',
        found: t.found.replace('{c}', c + 1).replace('{want}', want).replace('{got}', got || '（空白）'),
      });
      iss.suggestion = t.suggestion.replace('{want}', want);
      headerIssues.push(iss);
    }
  }
  meta.headerCase = headerIssues.length ? 'H4' : 'H1';
  meta.headerMismatches = headerIssues.map((i) => i.found);
  if (headerIssues.length >= HEADER_MERGE_AT) {
    // 計算規格 v2.4：3 欄以上不同 → 合併成一則，逐欄明細放在這則提示的收合區
    const cols = headerIssues.map((i) => Number(i.column.replace(/\D/g, '')));
    const shown = cols.slice(0, HEADER_MERGE_SHOW).join('、');
    const iss = makeIssue({
      severity: 'warn', code: 'headerNames', excelRow: 1, column: '欄名列',
      found: ISSUE_TEXT.headerNames.found.replace('{n}', headerIssues.length).replace('{cols}', shown).replace('{more}', cols.length > HEADER_MERGE_SHOW ? '⋯⋯' : ''),
    });
    iss.details = meta.headerMismatches;
    issues.push(iss);
  } else {
    issues.push(...headerIssues);
  }
  return readRows(records, headerWidth, parsers, meta, issues, rows, done, null);
}

/**
 * 欄名比對：20 個欄名（去空白、全形轉半形後）剛好是標準欄名各出現一次、只是順序不同，
 * 回傳對應位置；順序本來就對、或有任何一欄對不上／重複，回傳 null。
 */
function matchByName(header) {
  const got = header.slice(0, EXPECTED_COLS).map((h) => normalizeHeader(h));
  const want = COLUMNS.map((col) => normalizeHeader(col.label));
  if (got.every((g, c) => g === want[c])) return null;
  const pos = new Map();
  for (let c = 0; c < got.length; c += 1) {
    if (pos.has(got[c])) return null; // 欄名重複
    pos.set(got[c], c);
  }
  const order = want.map((w) => pos.get(w));
  return order.every((i) => i !== undefined) ? order : null;
}

function readRows(records, headerWidth, parsers, meta, issues, rows, done, columnOrder) {
  // --- 逐列讀取 ---
  for (let r = 1; r < records.length; r += 1) {
    const { excelRow, fields } = records[r];
    if (fields.every((f) => trimAll(f) === '')) { meta.blankRows += 1; continue; }
    meta.dataRows += 1;
    try {
      const row = readRow(excelRow, fields, headerWidth, parsers, meta, columnOrder);
      if (row.rowIssue && row.rowIssue.code.startsWith('column')) meta.columnMismatchRows += 1;
      rows.push(row);
    } catch (err) {
      // 程式沒預料到的錯誤：這一列不算進報表，技術細節只放技術檢查面板
      meta.unexpected += 1;
      rows.push({ excelRow, raw: rawOf(fields), values: emptyValues(), fails: {}, parenKeys: [], rowIssue: unexpectedIssue(excelRow, err) });
    }
  }

  if (meta.dataRows === 0) {
    issues.push(makeIssue({ severity: 'fatal', code: 'noData', extra: '只有欄名' }));
    return done(false);
  }
  return done(true);
}

function rawOf(fields) {
  const raw = {};
  COLUMNS.forEach((col, c) => { raw[col.key] = trimAll(fields[c] ?? ''); });
  return raw;
}
function emptyValues() {
  return Object.fromEntries(COLUMNS.map((col) => [col.key, null]));
}

function readRow(excelRow, fieldsIn, headerWidth, parsers, meta, columnOrder) {
  let fields = fieldsIn;
  if (headerWidth > EXPECTED_COLS && fields.length === headerWidth
      && fields.slice(EXPECTED_COLS).every((f) => trimAll(f) === '')) {
    fields = fields.slice(0, EXPECTED_COLS);
  }
  // 欄位順序不同時，先把這一列排回標準順序，後面的讀取和計算就和正常檔案完全一樣
  if (columnOrder && fields.length === EXPECTED_COLS) fields = columnOrder.map((i) => fields[i]);

  if (fields.length !== EXPECTED_COLS) {
    const tooMany = fields.length > EXPECTED_COLS;
    // 原始值：多欄時給多出來的那幾格（看得出錯位從哪裡溢出），少欄時給最後一格（看得出在哪裡被截斷）
    const shownRaw = tooMany
      ? fields.slice(EXPECTED_COLS).map((f) => trimAll(f)).join('，')
      : trimAll(fields[fields.length - 1] ?? '');
    return {
      excelRow, raw: rawOf(fields), values: emptyValues(), fails: {}, parenKeys: [],
      rowIssue: makeIssue({
        severity: 'error',
        code: tooMany ? 'columnTooMany' : 'columnTooFew',
        excelRow,
        column: tooMany ? `第 ${EXPECTED_COLS + 1} 欄以後（多出來的欄）` : `第 ${fields.length} 欄（最後一欄）`,
        rawValue: shownRaw || '（空白）',
        extra: `這一列共 ${fields.length} 欄`,
      }),
    };
  }

  const raw = {};
  const values = {};
  const fails = {};
  const parenKeys = [];
  COLUMNS.forEach((col, c) => {
    const cell = fields[c];
    raw[col.key] = trimAll(cell ?? '');
    const res = parsers[col.type](cell);
    values[col.key] = res.value ?? null;
    if (res.fail) fails[col.key] = { code: res.fail, raw: raw[col.key] };
    if (res.isRoc) meta.rocDates += 1;
    if (res.wasFullWidth) meta.fullWidthValues += 1;
    if (res.negByParen) parenKeys.push(col.key);
  });
  return { excelRow, raw, values, fails, parenKeys };
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
