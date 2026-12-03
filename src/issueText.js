// ============================================================
// 讀檔提示文字（集中在這裡，改文字不用動程式）
// ------------------------------------------------------------
// 每則提示固定三層：
//   1. 發現什麼（一定有）：程式自動組出「第幾列、哪個欄位、原始值、不符合哪條規則」
//      → 這裡只要寫 rule（不符合哪條規則）
//   2. 可能原因：cause。一律用「可能」開頭；沒有把握就不要寫，
//      程式會自動顯示 DEFAULT_CAUSE，請經理對照 ERP 原始資料排查
//   3. 建議：suggestion，有才寫
// 這些提示只在畫面上給經理看，不會進入交接包或任何下載檔（見 src/export/leakGuard.js）。
// ============================================================

/** 沒有事先寫好原因時的固定文字（本人指定，不要改成猜測）。 */
export const DEFAULT_CAUSE = '程式沒有預設這種情況的原因，請對照 ERP 原始資料排查。';

/** 提示區上方的說明小字。 */
export const RULES_NOTICE = '以下提示由固定規則檢查，不經過 AI';

/** 未預期錯誤（程式例外）的固定說明。{row} 會換成列號。 */
export const UNEXPECTED_ROW = '第 {row} 列讀取時發生未預期的問題，這一列已列入待處理。';
export const UNEXPECTED_FILE = '讀取檔案時發生未預期的問題，整份檔案沒有讀取。';

const SAVE_AS_UTF8 = '用 Excel 開啟後「另存新檔」，存檔類型選「CSV UTF-8（逗號分隔）」，再上傳一次。';
const CHECK_EXPORT_RANGE = '確認從 ERP 匯出時有選到資料區間。';

/**
 * code → { rule, cause?, suggestion? }
 * rule：不符合哪條規則（會接在「不符合規則：」後面）
 */
export const ISSUE_TEXT = {
  // ---- 整份檔案 ----
  encoding: {
    rule: '檔案須為 UTF-8 編碼',
    cause: '可能是 Excel 存檔時選了一般的「CSV（逗號分隔）」，存成了 Big5 編碼。',
    suggestion: SAVE_AS_UTF8,
  },
  empty: { rule: '檔案須有內容', cause: '可能是 ERP 匯出時沒有選到資料區間。', suggestion: CHECK_EXPORT_RANGE },
  noData: { rule: '欄名下方須至少有一列訂單資料', cause: '可能是 ERP 匯出時沒有選到資料區間。', suggestion: CHECK_EXPORT_RANGE },
  delimiter: { rule: '欄位須以逗號分隔', cause: '可能是匯出時選了 Tab 分隔的文字檔。', suggestion: SAVE_AS_UTF8 },
  header: {
    rule: '第 1 列須依序為 ERP 訂單明細的 20 個欄名',
    cause: '可能是匯出了別張報表，或在 Excel 裡新增、刪除、搬動了欄位。',
    suggestion: '請從 ERP 重新匯出「訂單明細」，不要在 Excel 裡調整欄位。',
  },

  // ---- 整列 ----
  unclosedQuote: {
    rule: '引號（"）須成對出現',
    cause: '可能是備註或地址裡有單獨一個引號，後面的內容被併進同一格。',
    suggestion: '在 Excel 找到這一列的引號並刪掉，重新匯出。',
  },
  columnTooMany: {
    rule: '每列須剛好 20 欄',
    cause: '可能是備註或地址裡有逗號沒加引號，欄位往右錯位。',
    suggestion: '請在 ERP 重新匯出，或在 Excel 修正這一格；這一列先列入待處理，不納入計算。',
  },
  columnTooFew: {
    rule: '每列須剛好 20 欄',
    cause: '可能是這一列在匯出或複製時被截斷。',
    suggestion: '請在 ERP 重新匯出；這一列先列入待處理，不納入計算。',
  },

  // ---- 單一欄位 ----
  dateUnreadable: {
    rule: '日期須為 2026/07/03 或民國 115/07/03 這類寫法',
    suggestion: '請在 ERP 確認這一格的日期。',
  },
  dateNotExist: {
    rule: '日期須是真實存在的日期',
    cause: '可能是手動輸入時打錯月或日。',
    suggestion: '請在 ERP 確認正確日期。',
  },
  dateYearRange: {
    rule: '年份須介於西元 2000～2100 年（民國 89～189 年）',
    cause: '可能是年份打錯，或民國年與西元年混淆。',
    suggestion: '請在 ERP 確認正確日期。',
  },
  numberNotNumeric: {
    rule: '這一欄須為數字（可含負號、小數點、千分位逗號）',
    cause: '可能是手動輸入時加了文字或單位（例如「約」「個」）。',
    suggestion: '請在 ERP 改成純數字後重新匯出。',
  },
  idScientific: {
    rule: '代碼須以文字原樣保留',
    cause: '可能是在 Excel 開啟後直接存檔，長號碼被轉成科學記號。',
    suggestion: '從 ERP 重新匯出，不要先用 Excel 開啟再存檔。',
  },
  taxIdShort: {
    rule: '統一編號須為 8 碼數字',
    cause: '可能是 Excel 把開頭的 0 吃掉了。',
    suggestion: '請回 ERP 確認正確統編；本工具不會自動補 0。',
  },
  taxIdFormat: {
    rule: '統一編號須為 8 碼數字',
    suggestion: '請回 ERP 確認正確統編。',
  },
  parenNegative: {
    rule: '負數須以負號表示（這一格已當成負數讀取）',
    cause: '可能是 Excel 的會計格式用括號表示負數。',
    suggestion: '請確認這筆是退貨或折讓。',
  },
};
