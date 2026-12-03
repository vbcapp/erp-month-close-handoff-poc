// ============================================================
// 提示文字（集中在這裡，改文字不用動程式）
// ------------------------------------------------------------
// 依據：01_規格/計算規格.md 5-1（已確認）。每則提示固定三層：
//   1. 發現什麼（一定有）：程式自動組出「第幾列、哪個欄位、原始值、不符合哪條規則」
//      → 這裡只要寫 rule（不符合哪條規則）
//   2. 可能原因：cause。一律用「可能」開頭；沒有把握就不要寫，
//      程式會自動顯示 DEFAULT_CAUSE，請經理對照 ERP 原始資料排查
//   3. 建議：suggestion，有才寫
//   4. 結果：result，一定有（計算規格 5-2 固定句）。逐列的由清洗層依「這一列有沒有算進報表」決定；
//      整份檔案層級的寫在 ISSUE_TEXT 的 result，沒寫就依嚴重度給預設句
// 這些提示只在畫面上給經理看，不會進入交接包或任何下載檔（見 src/export/leakGuard.js）。
// ============================================================

/** 沒有事先寫好原因時的固定文字（計算規格 5-1 規則 3，v2 白話版；不要改成猜測）。 */
export const DEFAULT_CAUSE = '程式沒有事先寫好這種情況的原因。請對照 ERP 原始資料檢查這一列。';

/**
 * 提示區上方的說明小字。
 * 規格原文為「以上由固定規則檢查，不經過 AI」，但位置在提示區上方，
 * 工程師改成「以下…」並列入規格疑問第 6 題，待本人確認。
 */
export const RULES_NOTICE = '以下提示由固定規則檢查，不經過 AI';

/** 未預期錯誤（程式例外）的固定句（計算規格 5-1 規則 4、5-2）。{row} 會換成列號。 */
export const UNEXPECTED_ROW = '第 {row} 列讀不出來，沒有算進報表。請對照 ERP 原始資料檢查這一列。';
export const UNEXPECTED_FILE = '這個檔案讀不出來，沒有產生報表。請確認上傳的是 ERP 匯出的訂單明細 CSV。';

/**
 * 「結果」那一行的固定句（計算規格 5-2，畫面照用）。
 * 畫面禁用：「已列入待處理」「系統將處理」「系統已處理」「自動修正」「自動處理」「處理中」。
 */
export const RESULT = {
  excluded: '這一列沒有算進報表。請到 ERP 修正後重新匯出，再上傳一次。',
  overdueOnly: '這一列有算進收入和毛利，但沒有算進逾期判斷。請到 ERP 補上正確日期後重新匯出。',
  counted: '這一列有算進報表，但建議到 ERP 確認。',
  customerCounted: '這家客戶的資料有算進報表，但建議到 ERP 確認。',
  unexpected: '這一列沒有算進報表。',
  afterBase: '基準日之後的 {n} 列不在這次的計算範圍。若要算進來，請把基準日往後調。',
  fileNotRead: '這個檔案沒有讀進來，還沒有產生報表。',
};

/** 畫面用詞（計算規格 5-2「規格用詞 → 畫面用詞」） */
export const UI_WORDS = {
  pendingTitle: '沒有算進報表的資料',
  pendingSub: '需要回 ERP 修正',
  reminderTitle: '有算進報表，但建議確認',
};

const REEXPORT_UTF8 = '請在 ERP 匯出訂單明細時選 CSV（UTF-8）；若用 Excel 另存，存檔類型選「CSV UTF-8（逗號分隔）」。';
const CHECK_EXPORT_RANGE = '確認從 ERP 匯出時有選到資料區間。';
const FILL_IN_ERP = '請到 ERP 補齊後重新匯出。';
const NOT_FILLED = '可能是這筆資料在 ERP 還沒填完整。';

/**
 * code → { rule, cause?, suggestion? }
 * rule：不符合哪條規則（會接在「不符合規則：」後面）
 */
export const ISSUE_TEXT = {
  // ======== 整份檔案 ========
  notCsv: {
    rule: '檔案須為 CSV 純文字格式',
    cause: '可能是直接上傳了 Excel（.xlsx）檔。',
    suggestion: '請在 ERP 匯出訂單明細時選擇 CSV 格式。',
  },
  // 計算規格 v2.3 5-1b：整份檔案層級的五種提示（欄數不是 20、編碼無法辨識、只有欄名、
  // 所有單據日期都讀不出來、每一列都沒算進報表），四層文字照規格表格
  encoding: {
    // 不是 UTF-8，也不是能對上至少 10 個欄名的 Big5（v2.3）
    found: '這個檔案的文字編碼無法辨識，欄名讀出來是亂碼。',
    rule: '檔案須為 UTF-8 或 Big5 編碼',
    cause: '可能是匯出時選了其他文字編碼。',
    suggestion: '請在 ERP 匯出時選擇 UTF-8，再上傳一次。',
    result: '這份檔案沒有算進報表。',
  },
  encodingBig5: {
    found: '這個檔案是 Big5 編碼，已轉成一般文字讀取（網站可以讀 UTF-8 或 Big5）。',
    rule: '檔案可以是 UTF-8 或 Big5 編碼',
    cause: '可能是 ERP 或 Excel 存檔時用了 Big5 編碼。',
    suggestion: '若畫面出現亂碼，請在 ERP 匯出時改選 UTF-8。',
    result: '檔案已照常讀取並算進報表，但建議確認畫面上的文字沒有亂碼。',
  },
  empty: {
    // 計算規格 v2.4 5-1b：空檔（0 位元組，或只有空白）
    found: '這個檔案是空的，沒有任何內容。',
    rule: '檔案須有內容',
    cause: '可能是匯出到一半中斷，或選錯檔案。',
    suggestion: '請重新從 ERP 匯出，再上傳一次。',
    result: '這份檔案沒有算進報表。',
  },
  noData: {
    // 只有欄名（含欄名下面只剩空白列）
    found: '這個檔案只有欄名，沒有任何訂單資料。',
    rule: '欄名下方須至少有一列訂單資料',
    cause: '可能是匯出時選的日期範圍沒有資料，或匯出到一半中斷。',
    suggestion: '請確認 ERP 匯出的日期範圍，再上傳一次。',
    result: '沒有資料可以算進報表。',
  },
  noDates: {
    // 所有列的單據日期都讀不出來。{row}{raw} 換成第一個出問題的列與原始值；逐列明細只放技術檢查面板
    found: '這份檔案每一列的「單據日期」都讀不出來，例如第 {row} 列是「{raw}」。',
    rule: '至少要有一列的單據日期讀得懂',
    cause: '可能是日期用了程式不支援的寫法，或日期欄放了其他資料（欄位錯位）。',
    suggestion: '請確認日期是 2026/07/03 或 115/07/03 這類寫法，再上傳一次。',
    result: '無法決定結帳基準日，這份檔案沒有算進報表。',
  },
  noCountable: {
    // 有資料，但每一列都沒有算進報表。{n} 換成資料列數
    found: '這份檔案的 {n} 列都有問題，沒有任何一列算進報表。',
    rule: '至少要有一列可以算進報表',
    cause: '可能是欄位錯位，或匯出設定和平常不同。',
    suggestion: '請看下方清單，到 ERP 修正後重新匯出，再上傳一次。',
    result: '報表沒有數字。',
  },
  delimiter: { rule: '欄位須以逗號分隔', cause: '可能是匯出時選了 Tab 分隔的文字檔。', suggestion: REEXPORT_UTF8 },
  headerCount: {
    // 計算規格 v2.2 H3／v2.3 5-1b：欄數不是 20 → 整份不讀。{n} 換成實際欄數、{want} 換成 20
    found: '這個檔案有 {n} 欄，ERP 訂單明細應該有 {want} 欄。',
    rule: 'ERP 訂單明細須有 20 欄',
    cause: '可能匯出的不是「訂單明細」報表。',
    suggestion: '請確認匯出的是「訂單明細」，再上傳一次。',
    result: '這份檔案沒有算進報表。',
  },
  headerNames: {
    // 計算規格 v2.4：H4 有 3 欄以上不同 → 合併成一則。{n} 欄數、{cols} 最多前五個欄號、{more} 超過五欄時是「⋯⋯」
    found: '有 {n} 個欄名和 ERP 訂單明細不同（第 {cols} 欄{more}，點開看明細）。',
    rule: '欄名須和 ERP 訂單明細的欄名相同',
    cause: '可能匯出的不是「訂單明細」報表，或報表格式被改過。',
    suggestion: '請打開檔案確認這幾欄的內容；如果不對，請在 ERP 重新匯出「訂單明細」，再上傳一次。',
    result: '已照欄位順序讀取，數字可能放錯欄位。',
  },
  headerOrder: {
    // 計算規格 v2.2 H2（本人 2026-12-03 決定）：20 個欄名都對得上、只是順序不同 → 照欄名對應讀取，只提示一次
    found: '這份檔案的欄位順序和平常不同。',
    rule: '欄名須和 ERP 訂單明細的欄名相同（順序可以不同）',
    cause: '可能是在 Excel 裡搬動過欄位，或 ERP 匯出設定的欄位順序不同。',
    suggestion: '不用做任何事。',
    result: '已照欄名對應讀取，數字不受影響。',
  },
  headerName: {
    // 計算規格 v2.2 H4：欄名缺少、多出、改名或重複 → 照欄位順序讀、不猜對應。{c}{want}{got} 由讀檔層換掉
    found: '第 {c} 欄應該是「{want}」，檔案裡是「{got}」。',
    rule: '欄名須和 ERP 訂單明細的欄名相同',
    cause: '可能是 ERP 版本不同，欄名寫法不一樣，或在 Excel 裡改過欄名。',
    suggestion: '請打開檔案確認這一欄的內容就是{want}；如果不是，請在 ERP 重新匯出「訂單明細」再上傳。',
    result: '已照欄位順序讀取。',
  },
  unclosedQuote: {
    rule: '引號（"）須成對出現',
    cause: '可能是備註或地址裡有單獨一個引號，後面的內容被併進同一格。',
    suggestion: '在 Excel 找到這一列的引號並刪掉，重新匯出。',
    result: '從這一列開始的內容可能被併成同一格；被影響的列會出現在「沒有算進報表的資料」。',
  },
  latestDateSuspect: {
    rule: '最晚單據日期決定預設基準日，最晚月份的資料應該不會特別少',
    cause: '可能是某一列的單據日期打錯（例如年份或月份）。',
    suggestion: '請確認畫面上的基準日是否正確；不對的話直接修改基準日。',
    result: '報表的預設基準日是照這個日期抓的，建議確認。',
  },

  // ======== 待處理（整列不納入計算） ========
  columnTooMany: {
    rule: '每列須剛好 20 欄',
    cause: '可能是備註欄裡有逗號或換行，但沒有用雙引號包住。',
    suggestion: '請用 ERP 重新匯出，或在 Excel 打開檢查這一列。',
  },
  columnTooFew: {
    rule: '每列須剛好 20 欄',
    cause: '可能是備註欄裡有逗號或換行，但沒有用雙引號包住。',
    suggestion: '請用 ERP 重新匯出，或在 Excel 打開檢查這一列。',
  },
  orderDateBad: {
    rule: '單據日期須有值，且是看得懂、真實存在的日期（例如 2026/07/03 或 115/07/03，年份 1990～2099）',
    cause: '可能是手動輸入時打錯，或用了程式不支援的日期寫法。',
    suggestion: '請到 ERP 查這張訂單的正確日期。',
  },
  taxIdBlank: {
    rule: '統一編號不可空白（統編是區分客戶的依據）',
    cause: '可能是客戶建檔時沒有填統編。',
    suggestion: '請在 ERP 補上客戶統編後重新匯出。',
  },
  amountBad: { rule: '未稅金額須有值且為數字', cause: NOT_FILLED, suggestion: FILL_IN_ERP },
  qtyBad: { rule: '數量須有值且為數字', cause: NOT_FILLED, suggestion: FILL_IN_ERP },
  unitCostBad: { rule: '單位成本須有值且為數字', cause: NOT_FILLED, suggestion: FILL_IN_ERP },
  qtyZeroNoPrice: {
    rule: '數量為零時須有單價（無法用 未稅金額÷數量 回推單價）',
    cause: '可能是作廢或尚未出貨的明細。',
    suggestion: '請確認這筆明細是否應該存在。',
  },

  // ======== 待處理（只不納入逾期判斷） ========
  dueDateBad: {
    rule: '帳款到期日須有值，且是看得懂、真實存在的日期（這一列只不納入逾期判斷）',
    cause: '可能是客戶沒有設定付款條件。',
    suggestion: '請在 ERP 補上付款條件或到期日。',
  },
  paidDateBad: {
    rule: '收款日期有填時，須是看得懂、真實存在的日期（這一列只不納入逾期判斷）',
    suggestion: '請到 ERP 查這筆帳款的正確收款日期。',
  },

  // ======== 資料提醒（照算＋提示） ========
  sameTaxIdDiffName: {
    rule: '同一個統一編號應只有一種客戶名稱與一個 ERP 客戶代號（已依統編合併成同一家客戶）',
    cause: '可能是同一家客戶在 ERP 重複建檔。',
    suggestion: '可考慮在 ERP 合併客戶資料。',
  },
  sameNameDiffTaxId: {
    rule: '名稱相同的客戶應該是同一個統編（已依統編分成不同客戶，沒有合併）',
    suggestion: '請確認這兩個統編是否都正確。',
  },
  taxIdLostZero: {
    rule: '統一編號須為 8 位數字（已當成另一家客戶，沒有補 0、沒有合併）',
    cause: '可能是用 Excel 開過再存檔，開頭的 0 被去掉了。',
    suggestion: '請直接用 ERP 匯出的 CSV，不要先用 Excel 存檔。',
  },
  taxIdFormat: {
    rule: '統一編號須為 8 位數字（已照常當一個統編歸戶）',
    cause: '可能是用 Excel 開過再存檔，開頭的 0 被去掉了。',
    suggestion: '請直接用 ERP 匯出的 CSV，不要先用 Excel 存檔。',
  },
  priceBackfilled: {
    rule: '單價須有值（已用 未稅金額÷數量 回推，照算）',
    cause: '可能是 ERP 改價或補單時漏填單價。',
    suggestion: '請到 ERP 確認這張訂單的單價。',
  },
  negativeRevenue: {
    rule: '客戶單月收入應為正數（收入為負時毛利率照公式算，僅供參考）',
    cause: '可能是當月退貨大於銷貨。',
  },
  qtyZero: {
    rule: '數量不應為零（已照算）',
  },
  amountMismatch: {
    rule: '未稅金額應等於 數量×單價（收入照用未稅金額；低於成本判斷用單價）',
    cause: '可能有折扣、尾數調整，或單價改過但金額沒更新。',
    suggestion: '請確認這張訂單的實際成交金額。',
  },
  paidBeforeOrder: {
    rule: '收款日期不應早於單據日期（已照算）',
  },
  duplicateRow: {
    rule: '同一筆明細不應重複出現（已照算，沒有刪除）',
    cause: '可能是匯出時重複，或同一張單真的有兩筆相同明細。',
    suggestion: '請到 ERP 確認這張訂單。',
  },
  unitCostZero: {
    rule: '單位成本不應為 0（已照算，毛利率可能偏高）',
  },
  signMismatch: {
    rule: '數量與未稅金額的正負應一致（已照算）',
  },
  parenNegative: {
    rule: '負數須以負號表示（這一格已當成負數讀取）',
    cause: '可能是 Excel 的會計格式用括號表示負數。',
    suggestion: '請確認這筆是退貨或折讓。',
  },
};

/** 待處理原因 → 影響範圍 */
export const PENDING_SCOPE = {
  columnTooMany: 'all', columnTooFew: 'all', unexpectedRow: 'all',
  orderDateBad: 'all', taxIdBlank: 'all', amountBad: 'all', qtyBad: 'all', unitCostBad: 'all', qtyZeroNoPrice: 'all',
  dueDateBad: 'overdue', paidDateBad: 'overdue',
};

/** 畫面上的「這一列有沒有算進報表」（規格內部稱影響範圍） */
export const SCOPE_LABEL = { all: '沒有算進報表', overdue: '有算進毛利，沒有算進逾期判斷' };
export const SCOPE_RESULT = { all: RESULT.excluded, overdue: RESULT.overdueOnly };
