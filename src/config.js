// ============================================================
// 設定檔：所有「之後可能要改的規則」都集中在這裡
// ------------------------------------------------------------
// 改這個檔案就能調整：欄位對應、日期怎麼認、基準日預設、異常門檻。
// 程式其他地方不要寫死這些值，一律從這裡讀。
// ============================================================

/**
 * ERP「訂單明細」匯出的 20 個欄位，順序固定（第一列是欄名）。
 * - key：程式內部用的英文代號（不要改，其他程式靠它找欄位）
 * - label：CSV 第一列的欄名（ERP 改欄名時改這裡）
 * - type：
 *     'date'   日期，西元或民國年都吃，轉成 YYYY-MM-DD
 *     'number' 數字，全形數字、千分位逗號都會轉成一般數字
 *     'id'     代碼類文字，一律當文字，保留前導零（統編、單號、電話…）
 *     'text'   一般文字，只去掉前後空白
 */
export const COLUMNS = [
  { key: 'orderDate',   label: '單據日期',   type: 'date' },
  { key: 'orderNo',     label: '訂單單號',   type: 'id' },
  { key: 'custCode',    label: '客戶代號',   type: 'id' },
  { key: 'custName',    label: '客戶名稱',   type: 'text' },
  { key: 'taxId',       label: '統一編號',   type: 'id' },
  { key: 'contact',     label: '聯絡人',     type: 'text' },
  { key: 'phone',       label: '聯絡電話',   type: 'id' },
  { key: 'email',       label: 'Email',      type: 'text' },
  { key: 'address',     label: '送貨地址',   type: 'text' },
  { key: 'salesRep',    label: '業務員',     type: 'text' },
  { key: 'itemNo',      label: '品號',       type: 'id' },
  { key: 'itemName',    label: '品名',       type: 'text' },
  { key: 'qty',         label: '數量',       type: 'number' },
  { key: 'unit',        label: '單位',       type: 'text' },
  { key: 'unitPrice',   label: '單價',       type: 'number' },
  { key: 'unitCost',    label: '單位成本',   type: 'number' },
  { key: 'amount',      label: '未稅金額',   type: 'number' },
  { key: 'dueDate',     label: '帳款到期日', type: 'date' },
  { key: 'paidDate',    label: '收款日期',   type: 'date' },
  { key: 'note',        label: '備註',       type: 'text' },
];

/** 統一編號應有的碼數。只用來「提醒」，不會因為碼數不對就刪資料。 */
export const TAX_ID_LENGTH = 8;

/**
 * 日期判讀規則
 * - 年份 1～3 碼視為民國年（加 1911）；4 碼視為西元年
 * - 合理年份範圍：超出範圍的日期會列進待處理，不自動猜
 */
export const DATE_RULES = {
  rocOffset: 1911,
  minYear: 2000,
  maxYear: 2100,
};

// ------------------------------------------------------------
// 以下等規格（01_規格/）定版後再填，目前只是占位，程式尚未使用
// ------------------------------------------------------------

/** 結帳基準日預設規則（題目預設：檔案中最晚單據日期所在月份的最後一天）。待規格定版。 */
export const CLOSING_DATE_RULE = 'lastDayOfLatestOrderMonth';

/** 異常門檻（毛利率掉多少算異常、逾期幾天算嚴重…）。待規格定版。 */
export const THRESHOLDS = {};
