// ============================================================
// 這一次的工作階段：所有資料只放在這個物件（這個分頁的記憶體）
// ------------------------------------------------------------
// 不寫入 localStorage、sessionStorage、IndexedDB、Cookie，不做跨分頁同步。
// 關閉分頁或按「清除這次資料」就消失。畫面（兩種主題）都只讀這裡的結果，
// 切換主題不會呼叫這裡的任何函式，所以數字、交接包、還原結果不會變。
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

export function createSession() {
  /** @type {any} */
  let s = null;

  return {
    get state() { return s; },

    clear() { s = null; },

    /** 讀一份新檔案（會取代上一份；代號重新產生） */
    load(bytes, fileName = '') {
      try {
        return this.loadInner(bytes, fileName);
      } catch (err) {
        // 程式沒預料到的錯誤：上一份檔案的報表、交接包一律清掉，畫面顯示固定句（計算規格 5-1）
        return this.fail(fileName, err);
      }
    },

    /** 上傳失敗（讀檔前就出錯也用這個）：清掉上一份，只留失敗說明 */
    fail(fileName, err) {
      s = {
        fileName, failed: true,
        read: { ok: false, rows: [], issues: [unexpectedIssue(null, err)], meta: null },
      };
      return s;
    },

    loadInner(bytes, fileName) {
      const t0 = now();
      const read = readErpCsv(bytes);
      if (!read.ok) {
        s = { fileName, read, failed: true };
        return s;
      }
      const t1 = now();
      const clean = cleanRows(read);
      const t2 = now();
      const { byKey, byCode } = assignCodes(clean.customers.keys());
      const nameByCode = new Map([...byCode].map(([code, key]) => [code, clean.customers.get(key).displayName]));
      s = {
        fileName, read, clean, codes: byKey, nameByCode, failed: false,
        closingDate: clean.defaultClosingDate,
        report: null, handoff: null, handoffStale: false, check: null, restore: null,
        timing: { readMs: round(t1 - t0), cleanMs: round(t2 - t1), reportMs: 0 },
      };
      this.recompute();
      return s;
    },

    /** 改基準日 → 全部重算；基準日和交接包不同時標示過期 */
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

    /** 產生交接包：只產生一次字串，畫面／複製／下載都用它 */
    generateHandoff(date = new Date()) {
      if (!s || s.failed || !s.report || s.report.empty) throw new Error('還沒有可用的報表');
      const handoff = buildHandoff({ report: s.report, clean: s.clean, codes: s.codes, now: date });
      assertNoLeak(handoff, { read: s.read, clean: s.clean, report: s.report });
      s.handoff = handoff;
      s.handoffStale = false;
      s.check = selfCheck(handoff, s.read, s.clean);
      return handoff;
    },

    restore(text) {
      const r = restoreReply(text, s && !s.failed ? s.nameByCode : null);
      if (s && !s.failed && r.ok) s.restore = r;
      return r;
    },
  };
}

function now() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
function round(x) { return Math.round(x * 10) / 10; }
