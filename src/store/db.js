// ============================================================
// 保存在這台電腦的瀏覽器（IndexedDB，不加密）
// ------------------------------------------------------------
// 依據：儲存與代號規格 v2.5 第三、四、五、六、七節。
// - 只用 IndexedDB；不碰 localStorage、Cookie、Service Worker。資料不送出瀏覽器。
// - 代號依統編固定：同一組代號內，同一統編永遠同一個代號；已發出的代號永遠不再發給別人
//   （codes.code 唯一索引，跨所有代號組）。
// - 發代號＋存上傳紀錄在同一個 readwrite 交易裡完成（雙分頁同時上傳也不會重複）。
//   交易裡只等 IndexedDB 自己的請求，亂數用同步的 crypto.getRandomValues。
// - 開不了資料庫時回傳 { ok: false }，呼叫端改成只放記憶體（第九節）。
// ============================================================

import { newCode, shuffle, randomId } from '../pseudo/codes.js';

export const DB_NAME = 'erp-month-close-handoff';
export const DB_VERSION = 1;
export const STORES = ['settings', 'codeSets', 'codes', 'uploads', 'decisions'];
const SAVE_RETRIES = 3;
const CODE_DRAWS = 2000; // 一個代號最多重抽幾次（代號空間約 2,800 萬個，正常一兩次就成功）

function req(r) {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** 交易完成才算存好；放棄（abort）時回傳交易的錯誤（例如 QuotaExceededError） */
function txDone(tx) {
  const p = new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error || new DOMException('交易被放棄', 'AbortError'));
    tx.onerror = (e) => e.preventDefault?.(); // 交給 onabort 統一處理
  });
  p.catch(() => {}); // 由呼叫端 await；避免另一條路徑先丟錯時變成未處理的 rejection
  return p;
}

/**
 * 這個錯誤是不是「儲存空間不足」。各瀏覽器報法不同：
 * 名稱 QuotaExceededError（舊代碼 22）、Firefox 的 NS_ERROR_DOM_QUOTA_REACHED、
 * 或名稱是 UnknownError／AbortError 但訊息寫 quota。
 */
export function isQuotaError(err) {
  if (!err) return false;
  if (err.name === 'QuotaExceededError' || err.name === 'NS_ERROR_DOM_QUOTA_REACHED' || err.code === 22) return true;
  return /quota|空間不足|容量/i.test(String(err.message ?? ''));
}

/**
 * 寫入失敗時挑出真正的原因：請求本身的錯誤常只是 AbortError／UnknownError，
 * 交易的錯誤（tx.error）才是 QuotaExceededError；兩者有一個是空間不足就回傳那一個。
 */
function pickError(reqErr, txErr) {
  if (isQuotaError(reqErr)) return reqErr;
  if (isQuotaError(txErr)) return txErr;
  return reqErr ?? txErr;
}

/** 在交易裡跑 work；work 只能 await 這個交易的請求。work 丟錯就放棄交易。 */
async function inTx(db, names, mode, work) {
  const tx = db.transaction(names, mode);
  const done = txDone(tx);
  let result;
  try {
    result = await work(tx);
  } catch (err) {
    try { tx.abort(); } catch { /* 交易可能已經結束 */ }
    const txErr = await done.then(() => null, (e) => e);
    throw pickError(err, txErr ?? tx.error);
  }
  await done;
  return result;
}

function upgrade(db) {
  db.createObjectStore('settings', { keyPath: 'key' });
  db.createObjectStore('codeSets', { keyPath: 'setNo' });
  const codes = db.createObjectStore('codes', { keyPath: ['setNo', 'taxId'] });
  codes.createIndex('code', 'code', { unique: true });
  const uploads = db.createObjectStore('uploads', { keyPath: 'id' });
  uploads.createIndex('uploadedAt', 'uploadedAt');
  const decisions = db.createObjectStore('decisions', { keyPath: 'id' });
  decisions.createIndex('uploadId', 'uploadId');
}

/**
 * 打開資料庫。
 * @param {{ idb?: IDBFactory, random?: () => string, now?: () => Date, timeoutMs?: number }} [opts]
 * @returns {Promise<{ ok: true, store: ReturnType<typeof makeStore> } | { ok: false, reason: string, error?: any }>}
 */
export async function openStore(opts = {}) {
  const idb = opts.idb ?? globalThis.indexedDB;
  if (!idb || typeof idb.open !== 'function') return { ok: false, reason: 'noIndexedDB' };
  let db;
  try {
    db = await new Promise((resolve, reject) => {
      let r;
      try { r = idb.open(DB_NAME, DB_VERSION); } catch (err) { reject(err); return; }
      const timer = setTimeout(() => reject(new DOMException('打開資料庫逾時', 'TimeoutError')), opts.timeoutMs ?? 5000);
      r.onupgradeneeded = () => upgrade(r.result);
      r.onsuccess = () => { clearTimeout(timer); resolve(r.result); };
      r.onerror = () => { clearTimeout(timer); reject(r.error); };
      r.onblocked = () => { /* 舊版連線還開著：等它關閉；逾時就退回記憶體 */ };
    });
  } catch (error) {
    return { ok: false, reason: 'openFailed', error };
  }
  // 以後升版時，舊分頁要讓路
  db.onversionchange = () => db.close();
  const store = makeStore(db, opts);
  try {
    await store.ensureSettings();
  } catch (error) {
    try { db.close(); } catch { /* 略過 */ }
    return { ok: false, reason: 'openFailed', error };
  }
  return { ok: true, store };
}

function makeStore(db, opts) {
  const random = opts.random ?? newCode;
  const nowIso = () => (opts.now ? opts.now() : new Date()).toISOString();

  /** 在交易裡發一個從沒發過的代號 */
  async function drawCode(codesStore) {
    const idx = codesStore.index('code');
    for (let i = 0; i < CODE_DRAWS; i += 1) {
      const code = random();
      // eslint-disable-next-line no-await-in-loop
      const used = await req(idx.getKey(code));
      if (used === undefined) return code;
    }
    throw new Error('代號用完了');
  }

  async function currentSetNo(settings) {
    const row = await req(settings.get('currentCodeSet'));
    return row?.value ?? 1;
  }

  return {
    db,
    close() { db.close(); },

    /** 第一次使用：第 1 組代號 */
    async ensureSettings() {
      await inTx(db, ['settings', 'codeSets'], 'readwrite', async (tx) => {
        const settings = tx.objectStore('settings');
        const row = await req(settings.get('currentCodeSet'));
        if (row) return;
        await req(settings.put({ key: 'currentCodeSet', value: 1 }));
        await req(tx.objectStore('codeSets').put({ setNo: 1, createdAt: nowIso(), reason: 'first' }));
      });
    },

    /**
     * 發代號＋存上傳紀錄（4-2）。唯一索引衝突（ConstraintError）就整個重來，最多 3 次。
     * @param {{ fileName: string, fileBytes: ArrayBuffer, closingDate: string, customers: {taxId:string, displayName:string}[], appVersion: string }} input
     */
    async saveUpload(input) {
      let lastErr;
      for (let attempt = 1; attempt <= SAVE_RETRIES; attempt += 1) {
        try {
          // eslint-disable-next-line no-await-in-loop
          return await this.saveUploadOnce(input);
        } catch (err) {
          lastErr = err;
          if (err?.name !== 'ConstraintError') throw err;
        }
      }
      throw lastErr;
    },

    async saveUploadOnce({ fileName, fileBytes, closingDate, customers, appVersion }) {
      const issuedAt = nowIso();
      // 指派順序先打亂：代號和統編、檔案順序、營收排名都沒有關係
      const order = shuffle(customers);
      return inTx(db, ['settings', 'codes', 'uploads'], 'readwrite', async (tx) => {
        const setNo = await currentSetNo(tx.objectStore('settings'));
        const codes = tx.objectStore('codes');
        const codeSnapshot = [];
        for (const c of order) {
          // eslint-disable-next-line no-await-in-loop
          const have = await req(codes.get([setNo, c.taxId]));
          let code = have?.code;
          if (!code) {
            // eslint-disable-next-line no-await-in-loop
            code = await drawCode(codes);
            // eslint-disable-next-line no-await-in-loop
            await req(codes.add({ setNo, taxId: c.taxId, code, issuedAt }));
          }
          codeSnapshot.push({ code, taxId: c.taxId, displayName: c.displayName });
        }
        const record = {
          id: randomId(),
          fileName,
          uploadedAt: issuedAt,
          fileBytes,
          closingDate,
          setNo,
          codeSnapshot,
          handoffs: [],
          appVersion,
        };
        await req(tx.objectStore('uploads').add(record));
        return record;
      });
    },

    async getUpload(id) {
      if (!id) return null;
      return (await inTx(db, ['uploads'], 'readonly', (tx) => req(tx.objectStore('uploads').get(id)))) ?? null;
    },

    async hasUpload(id) {
      if (!id) return false;
      const k = await inTx(db, ['uploads'], 'readonly', (tx) => req(tx.objectStore('uploads').getKey(id)));
      return k !== undefined;
    },

    /** 歷史紀錄清單（最新在最上面）；不帶檔案內容 */
    async listUploads() {
      return inTx(db, ['uploads', 'decisions'], 'readonly', async (tx) => {
        const all = await req(tx.objectStore('uploads').getAll());
        const decCount = new Map();
        const ids = await req(tx.objectStore('decisions').getAll());
        for (const d of ids) decCount.set(d.uploadId, (decCount.get(d.uploadId) || 0) + 1);
        return all
          .map((u) => ({
            id: u.id,
            fileName: u.fileName,
            uploadedAt: u.uploadedAt,
            closingDate: u.closingDate,
            setNo: u.setNo,
            customers: u.codeSnapshot.length,
            handoffs: u.handoffs.length,
            decisions: decCount.get(u.id) || 0,
          }))
          .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0));
      });
    },

    async latestUploadId() {
      const list = await this.listUploads();
      return list[0]?.id ?? null;
    },

    /** 改這筆紀錄（基準日、加交接包）。紀錄已被刪除就回傳 null，不會重新建立。 */
    async updateUpload(id, mutate) {
      return inTx(db, ['uploads'], 'readwrite', async (tx) => {
        const s = tx.objectStore('uploads');
        const rec = await req(s.get(id));
        if (!rec) return null;
        mutate(rec);
        await req(s.put(rec));
        return rec;
      });
    },

    /**
     * 存一筆貼回還原紀錄（第六節）。
     * @returns {Promise<{ status: 'saved', record: object } | { status: 'duplicate' } | { status: 'deleted' }>}
     */
    async addDecision(uploadId, data) {
      return inTx(db, ['uploads', 'decisions'], 'readwrite', async (tx) => {
        const exists = await req(tx.objectStore('uploads').getKey(uploadId));
        if (exists === undefined) return { status: 'deleted' };
        const ds = tx.objectStore('decisions');
        const prev = await req(ds.index('uploadId').getAll(uploadId));
        const last = prev.sort(byOrder).at(-1);
        if (last && last.replyText === data.replyText) return { status: 'duplicate' };
        // seq：這筆紀錄下的第幾次還原（在交易裡算，同一毫秒存兩筆也分得出先後）
        const record = { id: randomId(), uploadId, seq: (last?.seq ?? prev.length) + 1, createdAt: nowIso(), ...data };
        await req(ds.add(record));
        return { status: 'saved', record };
      });
    },

    /** 這筆紀錄下的貼回還原紀錄，舊到新 */
    async listDecisions(uploadId) {
      const rows = await inTx(db, ['decisions'], 'readonly', (tx) => req(tx.objectStore('decisions').index('uploadId').getAll(uploadId)));
      return rows.sort(byOrder);
    },

    /** v2.6 歷史紀錄抽屜（唯讀）：多筆上傳紀錄各自的貼回還原紀錄，用 uploadId 索引查，每筆舊到新 */
    async decisionsByUpload(uploadIds) {
      return inTx(db, ['decisions'], 'readonly', async (tx) => {
        const idx = tx.objectStore('decisions').index('uploadId');
        const out = new Map();
        for (const id of uploadIds) {
          // eslint-disable-next-line no-await-in-loop
          out.set(id, (await req(idx.getAll(id))).sort(byOrder));
        }
        return out;
      });
    },

    /** v2.6 歷史紀錄抽屜（唯讀）：所有代號組（編號、建立時間），舊到新 */
    async listCodeSets() {
      const rows = await inTx(db, ['codeSets'], 'readonly', (tx) => req(tx.objectStore('codeSets').getAll()));
      return rows.map((r) => ({ setNo: r.setNo, createdAt: r.createdAt })).sort((a, b) => a.setNo - b.setNo);
    },

    /** 刪除一筆上傳紀錄和掛在下面的貼回還原紀錄（5-6）；不動代號表 */
    async deleteUpload(id) {
      return inTx(db, ['uploads', 'decisions'], 'readwrite', async (tx) => {
        const ds = tx.objectStore('decisions');
        const keys = await req(ds.index('uploadId').getAllKeys(id));
        for (const k of keys) {
          // eslint-disable-next-line no-await-in-loop
          await req(ds.delete(k));
        }
        await req(tx.objectStore('uploads').delete(id));
        return { decisions: keys.length };
      });
    },

    /** 重置代號（第七節）：新增一組，之後的上傳改用新的一組 */
    async resetCodes() {
      return inTx(db, ['settings', 'codeSets'], 'readwrite', async (tx) => {
        const settings = tx.objectStore('settings');
        const next = (await currentSetNo(settings)) + 1;
        await req(tx.objectStore('codeSets').add({ setNo: next, createdAt: nowIso(), reason: 'reset' }));
        await req(settings.put({ key: 'currentCodeSet', value: next }));
        return next;
      });
    },

    /** 頂列數字：已保存幾筆、目前這一組發了幾個代號 */
    async summary() {
      return inTx(db, ['settings', 'codes', 'uploads'], 'readonly', async (tx) => {
        const setNo = await currentSetNo(tx.objectStore('settings'));
        const uploads = await req(tx.objectStore('uploads').count());
        const all = await req(tx.objectStore('codes').getAll());
        return { uploads, setNo, currentCodes: all.filter((c) => c.setNo === setNo).length };
      });
    },

    /** 技術檢查資訊：各資料表筆數 */
    async tableCounts() {
      return inTx(db, STORES, 'readonly', async (tx) => {
        const out = {};
        for (const n of STORES) {
          // eslint-disable-next-line no-await-in-loop
          out[n] = await req(tx.objectStore(n).count());
        }
        return out;
      });
    },

    /** 存不進去時用（第九節）：目前這一組已有的代號，以及所有發過的代號（臨時代號要避開） */
    async readCodes() {
      return inTx(db, ['settings', 'codes'], 'readonly', async (tx) => {
        const setNo = await currentSetNo(tx.objectStore('settings'));
        const all = await req(tx.objectStore('codes').getAll());
        const current = new Map(all.filter((c) => c.setNo === setNo).map((c) => [c.taxId, c.code]));
        return { setNo, current, used: new Set(all.map((c) => c.code)) };
      });
    },

    /** 測試與技術檢查用：整張代號表 */
    async allCodes() {
      return inTx(db, ['codes'], 'readonly', (tx) => req(tx.objectStore('codes').getAll()));
    },
  };
}

/** 貼回還原紀錄的先後：先看 seq，再看時間 */
function byOrder(a, b) {
  return (a.seq ?? 0) - (b.seq ?? 0) || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);
}
