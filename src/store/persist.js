// ============================================================
// 畫面和資料庫之間的規則：存上傳、存不進去時退回記憶體、貼回還原紀錄
// ------------------------------------------------------------
// 依據：儲存與代號規格 v2.5 第五、六、九、十節。畫面用語集中在 STORE_MESSAGES。
// ============================================================

import { assignCodes } from '../pseudo/codes.js';
import { restoreReply } from '../restore/restore.js';
import { customersOf } from '../session.js';
import { isQuotaError } from './db.js';

export const STORE_MESSAGES = {
  /** 第九節：打不開資料庫 */
  memoryTop: '這次不會保存',
  memoryBanner: '這個瀏覽器不允許保存資料（可能是無痕視窗或瀏覽器設定）。這次的報表、代號和還原結果只留在這個分頁，關閉就會消失。若要保存，請改用一般視窗開啟這個網址。',
  quota: '這台電腦的瀏覽器儲存空間已滿，這次上傳沒有保存，關閉分頁就會消失。請刪除幾筆舊的歷史紀錄，再上傳一次。',
  saveFailed: '這次上傳沒有保存成功，關閉分頁就會消失。請重新整理後再上傳一次；如果還是不行，請改用一般視窗或換一個瀏覽器。',
  restoreNotSaved: '這次的還原結果沒有保存。需要留存的話，請先按『複製還原後文字』另外存起來。',
  /** 這筆上傳本來就沒保存（空間已滿等），還原也不會存 */
  restoreUnsavedUpload: '這筆上傳沒有保存，所以這次的還原結果也不會保存，關閉分頁就會消失。',
  /** 第六節 */
  duplicate: '和上一次貼回的內容相同，沒有重複保存。',
  restoreSaved: '已還原，並保存在這筆紀錄的「貼回還原紀錄」。',
  /** 第八節 */
  recordDeletedRestore: '這筆紀錄已刪除，這次的還原沒有保存。',
  recordDeletedElsewhere: '這筆紀錄已在另一個分頁刪除。畫面上的內容還看得到，但之後貼回還原不會保存。請從歷史紀錄打開其他紀錄，或重新上傳。',
  resetElsewhere: '另一個分頁已重置客戶代號。之後上傳的檔案會用新代號；你現在開著的紀錄不受影響，貼回還原照常可用。',
  /** 第七節 */
  resetDone: '已重置。下次上傳的檔案會使用新的客戶代號；之前的紀錄不受影響。',
  /** 5-3 */
  openedLatestInstead: '你原本開著的紀錄已經刪除，現在顯示最近一筆。',
  /** 10-1 */
  storageNote: '資料存在這台電腦的這個瀏覽器裡，沒有加密，也沒有傳到網路上。使用同一台電腦、同一個瀏覽器的人打開這個網址都看得到。',
  /** 紀錄已刪除時改基準日、產生交接包（規格沒寫，照還原的做法：畫面照常，不保存） */
  recordDeletedNotSaved: '這筆紀錄已刪除，這次的變更沒有保存。',
};

/**
 * 存一筆上傳紀錄；存不進去就退回只放記憶體（第九節第 2、3 列）。
 * @param {any} store  openStore 拿到的 store
 * @param {{ parsed: any, fileBytes: ArrayBuffer, appVersion: string }} input
 * @returns {Promise<{ persisted: boolean, record: any, codeSnapshot: any[], message?: string, error?: any }>}
 */
export async function saveUploadOrFallback(store, { parsed, fileBytes, appVersion }) {
  const customers = customersOf(parsed);
  try {
    const record = await store.saveUpload({
      fileName: parsed.fileName,
      fileBytes,
      closingDate: parsed.clean.defaultClosingDate,
      customers,
      appVersion,
    });
    return { persisted: true, record, codeSnapshot: record.codeSnapshot };
  } catch (error) {
    // 空間不足不管是在請求一開始就失敗、還是交易最後才失敗，都顯示「空間已滿」那句（第九節）
    const message = isQuotaError(error) ? STORE_MESSAGES.quota : STORE_MESSAGES.saveFailed;
    // 已有代號的統編照用原代號（讀得到的話）；新統編發臨時代號，避開所有發過的代號，臨時代號不寫入代號表
    let existing;
    let avoid;
    try {
      const codes = await store.readCodes();
      existing = codes.current;
      avoid = codes.used;
    } catch { /* 讀不到就全部用臨時代號 */ }
    const { byKey } = assignCodes(customers.map((c) => c.taxId), { existing, avoid });
    const codeSnapshot = customers.map((c) => ({ code: byKey.get(c.taxId), taxId: c.taxId, displayName: c.displayName }));
    return { persisted: false, record: null, codeSnapshot, message, error };
  }
}

/** 一筆貼回還原紀錄要存的內容（3-4） */
export function decisionData(state, replyText, result) {
  return {
    replyText,
    restoredText: result.copyText,
    restoredCount: result.summary.restored,
    restoredClients: result.summary.customers,
    unknownCodes: result.summary.unknown.slice(),
    closingDate: state.closingDate,
    handoffGeneratedAt: state.handoff?.generatedAt ?? '',
  };
}

/**
 * 回看一筆貼回還原紀錄（第六節）：用存下的回覆原文＋這筆紀錄的代號快照重新還原。
 * 和存下的 restoredText 逐字相同才用重新還原的結果（有淡底色標示）；不同就以存下的文字為準。
 */
export function replayDecision(decision, nameByCode) {
  const result = restoreReply(decision.replyText, nameByCode);
  const same = result.ok && result.copyText === decision.restoredText;
  return { same, result: same ? result : null };
}
