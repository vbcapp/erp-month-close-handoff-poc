// ============================================================
// 假名代號：C- ＋ 4 碼（字元表去掉容易看錯的 0、1、I、L、O）
// ------------------------------------------------------------
// 依據：交接包規格、欄位處理表。
// - 用瀏覽器的加密亂數（crypto.getRandomValues），每次上傳都重新產生
// - 指派順序先洗牌，代號和統編、檔案順序、營收排名都沒有關係
// - 只對「有算進報表的列」的客戶發代號；代號跟檔案綁定，改基準日不變
// - 對照表只放在這個分頁的記憶體，不寫入任何瀏覽器儲存空間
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

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i -= 1) {
    const [j] = randomInts(1, i + 1 > 256 ? 256 : i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function newCode() {
  return CODE_PREFIX + randomInts(CODE_LENGTH, CODE_ALPHABET.length).map((i) => CODE_ALPHABET[i]).join('');
}

/**
 * @param {Iterable<string>} custKeys 客戶歸戶鍵（統編）
 * @returns {{ byKey: Map<string,string>, byCode: Map<string,string> }}
 */
export function assignCodes(custKeys) {
  const keys = shuffle([...custKeys]);
  const capacity = CODE_ALPHABET.length ** CODE_LENGTH;
  if (keys.length > capacity / 2) throw new Error('客戶數超過代號容量');
  const byKey = new Map();
  const byCode = new Map();
  for (const k of keys) {
    let code = newCode();
    while (byCode.has(code)) code = newCode();
    byKey.set(k, code);
    byCode.set(code, k);
  }
  return { byKey, byCode };
}

/** 代號格式是否正確（嚴格） */
export function isValidCode(s) {
  const re = new RegExp(`^${CODE_PREFIX.replace(/[-]/g, '\\-')}[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
  return re.test(s);
}
