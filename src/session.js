// ============================================================
// 這個分頁開著的那一筆：讀檔、清洗、計算、交接包、還原的結果
// ------------------------------------------------------------
// v2.5（儲存與代號規格）：
// - 這裡只做計算，不碰儲存；要不要存、存在哪裡由畫面那一層（app.js＋store/db.js）決定。
// - 代號由外面給「代號快照」：[{ code, taxId, displayName }]。打開舊紀錄時用它，
//   所以報表、交接包、還原都和當時一樣。沒給快照（只放記憶體）時才在這裡亂數發代號。
// - 交接包：每份都留著（handoffs），畫面顯示最近一份；字串只產生一次，畫面／複製／下載共用。
// ============================================================

import { readErpCsv, unexpectedIssue } from './csv/readCsv.js';
import { cleanRows } from './calc/clean.js';
import { buildReport } from './calc/report.js';
import { assignCodes } from './pseudo/codes.js';
import { buildHandoff } from './handoff/buildHandoff.js';
import { selfCheck } from './handoff/selfCheck.js';
import { assertNoLeak } from './export/leakGuard.js';
import { restoreReply } from './restore/restore.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** 讀檔＋清洗（不發代號、不算報表）。程式沒預料到的錯誤也變成「讀不了」。 */
export function parseFile(bytes, fileName = '') {
  try {
    const t0 = now();
    const read = readErpCsv(bytes);
    if (!read.ok) return { fileName, read, failed: true };
    const t1 = now();
    const clean = cleanRows(read);
    const t2 = now();
    return { fileName, read, clean, failed: false, timing: { readMs: round(t1 - t0), cleanMs: round(t2 - t1), reportMs: 0 } };
  } catch (err) {
    return failedParse(fileName, err);
  }
}

export function failedParse(fileName, err) {
  return { fileName, failed: true, read: { ok: false, rows: [], issues: [unexpectedIssue(null, err)], meta: null } };
}

/**
 * 這份檔案要不要存（5-1）：整份讀不懂、或一列都沒算進報表（5-1b）就不存、不發代號。
 */
export function isSavable(parsed) {
  return !!parsed && !parsed.failed && !parsed.clean.fileLevel && parsed.clean.customers.size > 0;
}

/** 需要代號的客戶（有算進報表的客戶），給儲存層發代號用 */
export function customersOf(parsed) {
  if (!parsed || parsed.failed) return [];
  return [...parsed.clean.customers].map(([taxId, c]) => ({ taxId, displayName: c.displayName }));
}

export function createSession() {
  /** @type {any} */
  let s = null;

  return {
    get state() { return s; },

    clear() { s = null; },

    /**
     * 打開一份已經讀好的檔案。
     * @param {any} parsed parseFile 的結果
     * @param {{ codeSnapshot?: {code:string,taxId:string,displayName:string}[], codes?: Map<string,string>,
     *           closingDate?: string, handoffs?: any[], record?: object }} [opts]
     */
    open(parsed, opts = {}) {
      if (parsed.failed) {
        s = { fileName: parsed.fileName, read: parsed.read, failed: true, record: null };
        return s;
      }
      try {
        return this.openInner(parsed, opts);
      } catch (err) {
        // 程式沒預料到的錯誤：報表、交接包一律不顯示，畫面顯示固定句（計算規格 5-1）
        return this.fail(parsed.fileName, err);
      }
    },

    openInner(parsed, opts) {
      const { clean } = parsed;
      let codes;
      let nameByCode;
      let codeSnapshot = opts.codeSnapshot;
      if (codeSnapshot) {
        codes = new Map(codeSnapshot.map((c) => [c.taxId, c.code]));
        nameByCode = new Map(codeSnapshot.map((c) => [c.code, c.displayName]));
        for (const k of clean.customers.keys()) if (!codes.has(k)) throw new Error('代號快照少了一家客戶');
      } else {
        // 只放記憶體：亂數發代號（可指定沿用的代號、要避開的代號）
        const { byKey } = opts.codes ? { byKey: opts.codes } : assignCodes(clean.customers.keys());
        codes = byKey;
        codeSnapshot = [...clean.customers].map(([taxId, c]) => ({ code: byKey.get(taxId), taxId, displayName: c.displayName }));
        nameByCode = new Map(codeSnapshot.map((c) => [c.code, c.displayName]));
      }
      const closingDate = opts.closingDate && ISO_DATE.test(opts.closingDate) ? opts.closingDate : clean.defaultClosingDate;
      const handoffs = (opts.handoffs || []).slice();
      s = {
        fileName: parsed.fileName,
        read: parsed.read,
        clean,
        codes,
        nameByCode,
        codeSnapshot,
        failed: false,
        closingDate,
        report: null,
        handoffs,
        handoff: handoffs.at(-1) ?? null,
        handoffStale: false,
        check: null,
        restore: null,
        record: opts.record ?? null,
        timing: { ...parsed.timing },
      };
      this.recompute();
      if (s.handoff) {
        s.handoffStale = s.handoff.closingDate !== s.closingDate;
        s.check = selfCheck(s.handoff, s.read, s.clean);
      }
      return s;
    },

    /** 讀一份新檔案、亂數發代號（只放記憶體的用法；測試也用這個） */
    load(bytes, fileName = '') {
      return this.open(parseFile(bytes, fileName));
    },

    /** 上傳失敗（讀檔前就出錯也用這個）：只留失敗說明 */
    fail(fileName, err) {
      const p = failedParse(fileName, err);
      s = { fileName, read: p.read, failed: true, record: null };
      return s;
    },

    /** 改基準日 → 全部重算；代號不變；基準日和最近一份交接包不同時標示過期 */
    setClosingDate(date) {
      if (!s || s.failed) return s;
      if (!ISO_DATE.test(date)) throw new Error('基準日格式不對');
      if (date === s.closingDate) return s;
      s.closingDate = date;
      this.recompute();
      // 交接包只跟基準日有關（同一份上傳資料）：改回產生時的基準日，交接包就又是對的，不算過期
      if (s.handoff) s.handoffStale = s.handoff.closingDate !== date;
      return s;
    },

    recompute() {
      const t0 = now();
      s.report = buildReport(s.clean, s.closingDate);
      if (!s.report.empty) s.report.overview.readRows = s.read.meta.dataRows;
      s.timing.reportMs = round(now() - t0);
    },

    /** 產生交接包：只產生一次字串，畫面／複製／下載都用它；加到這筆的交接包清單最後面 */
    generateHandoff(date = new Date()) {
      if (!s || s.failed || !s.report || s.report.empty) throw new Error('還沒有可用的報表');
      const built = buildHandoff({ report: s.report, clean: s.clean, codes: s.codes, now: date });
      assertNoLeak(built, { read: s.read, clean: s.clean, report: s.report });
      const handoff = { ...built, generatedAt: date.toISOString() };
      s.handoffs.push(handoff);
      s.handoff = handoff;
      s.handoffStale = false;
      s.check = selfCheck(handoff, s.read, s.clean);
      return handoff;
    },

    /** 貼回還原：只用這筆的代號快照 */
    restore(text) {
      const r = restoreReply(text, s && !s.failed ? s.nameByCode : null);
      if (s && !s.failed && r.ok) s.restore = r;
      return r;
    },
  };
}

/** 存進資料庫的交接包（3-3：generatedAt、closingDate、text；另外存片段與統計，重新打開時自我檢查要用） */
export function storableHandoff(h) {
  return { generatedAt: h.generatedAt, closingDate: h.closingDate, text: h.text, segments: h.segments, stats: h.stats };
}

function now() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
function round(x) { return Math.round(x * 10) / 10; }
