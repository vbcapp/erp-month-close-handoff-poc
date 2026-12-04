// ============================================================
// 假名代號：C- ＋ 4 碼（字元表去掉容易看錯的 0、1、I、L、O）
// ------------------------------------------------------------
// 依據：交接包規格、欄位處理表。
// - 用瀏覽器的加密亂數（crypto.getRandomValues）產生；代號和統編沒有任何計算關係
// - 指派順序先洗牌，代號和統編、檔案順序、營收排名都沒有關係
// - 只對「有算進報表的列」的客戶發代號；改基準日不變
// - v2.5：平常由 src/store/db.js 依統編固定發代號並存在這台電腦的瀏覽器；
//   assignCodes 只用在瀏覽器不讓存、只放記憶體的時候（儲存與代號規格第九節）
// ============================================================

import { CODE_PREFIX, CODE_LENGTH, CODE_ALPHABET } from '../config.js';

function randomInts(n, max) {
  // 拒絕取樣，避免取餘數造成的偏差
  const out = [];
  const limit = Math.floor(256 / max) * max;
  const buf = new Uint8Array(Math.max(16, n * 2));
  while (out.length < n) {
    globalThis.crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < limit) out.push(b % max);
      if (out.length === n) break;
    }
  }
  return out;
}

export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const [j] = randomInts(1, i + 1 > 256 ? 256 : i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function newCode() {
  return CODE_PREFIX + randomInts(CODE_LENGTH, CODE_ALPHABET.length).map((i) => CODE_ALPHABET[i]).join('');
}

/**
 * 只放記憶體時的發代號。
 * @param {Iterable<string>} custKeys 客戶歸戶鍵（統編）
 * @param {{ existing?: Map<string,string>, avoid?: Set<string> }} [opts]
 *   existing：已經有代號的統編（照用）；avoid：不能用的代號（例如資料庫裡已經發過的）
 * @returns {{ byKey: Map<string,string>, byCode: Map<string,string> }}
 */
export function assignCodes(custKeys, opts = {}) {
  const keys = shuffle([...custKeys]);
  const capacity = CODE_ALPHABET.length ** CODE_LENGTH;
  if (keys.length > capacity / 2) throw new Error('客戶數超過代號容量');
  const avoid = opts.avoid ?? new Set();
  const byKey = new Map();
  const byCode = new Map();
  for (const k of keys) {
    let code = opts.existing?.get(k);
    if (!code || byCode.has(code)) {
      code = newCode();
      while (byCode.has(code) || avoid.has(code)) code = newCode();
    }
    byKey.set(k, code);
    byCode.set(code, k);
  }
  return { byKey, byCode };
}

/** 紀錄編號（隨機 UUID） */
export function randomId() {
  if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
  const b = new Uint8Array(16);
  globalThis.crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 代號格式是否正確（嚴格） */
export function isValidCode(s) {
  const re = new RegExp(`^${CODE_PREFIX.replace(/[-]/g, '\\-')}[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
  return re.test(s);
}
