// ============================================================
// 設定檔：所有「之後可能要改的規則」都集中在這裡
// ------------------------------------------------------------
// 改這個檔案就能調整：欄位對應、日期怎麼認、基準日預設、異常門檻、
// 交接包單位、代號格式。程式其他地方不要寫死這些值，一律從這裡讀。
// 依據：01_規格/計算規格.md 第九節「集中設定」。
// ============================================================

/** 版本號（顯示在技術檢查面板） */
export const APP_VERSION = '0.3.0';

/**
 * ERP「訂單明細」匯出的 20 個欄位，順序固定（第一列是欄名）。
 * - key：程式內部用的英文代號（不要改，其他程式靠它找欄位）
 * - label：CSV 第一列的欄名（ERP 改欄名時改這裡）
 * - type：
 *     'date'   日期，西元或民國年都吃，轉成 YYYY-MM-DD
 *     'number' 數字，全形數字、千分位逗號、NT$ 都會處理
 *     'taxid'  統一編號：去掉所有空白、全形轉半形，不補零、不刪字
 *     'id'     代碼類文字，一律當文字，保留前導零（單號、電話…）
 *     'text'   一般文字，只去掉前後空白
 */
export const COLUMNS = [
  { key: 'orderDate',   label: '單據日期',   type: 'date' },
  { key: 'orderNo',     label: '訂單單號',   type: 'id' },
  { key: 'custCode',    label: '客戶代號',   type: 'id' },
  { key: 'custName',    label: '客戶名稱',   type: 'text' },
  { key: 'taxId',       label: '統一編號',   type: 'taxid' },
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

/** 統一編號應有的碼數。碼數不對只提醒，照常當一個統編歸戶。 */
export const TAX_ID_LENGTH = 8;

/** 讀檔：UTF-8 讀不了時改用這個編碼（台灣 ERP 常見 Big5）。設成 null 就不自動轉碼。 */
export const FALLBACK_ENCODING = 'big5';
/** Big5 嚴格解碼成功後，第一列至少要有幾個欄名對得上，才當成 Big5 檔（計算規格 v2.3 第二節，預設，可改） */
export const BIG5_MIN_HEADER_MATCH = 10;

/**
 * 日期判讀規則（計算規格 3-1）
 * - 年份 2～3 碼視為民國年（加 1911）；4 碼視為西元年；8 碼純數字＝西元 YYYYMMDD；7 碼＝民國 YYYMMDD
 * - 換算後年份不在範圍內 → 無法判斷
 */
export const DATE_RULES = {
  rocOffset: 1911,
  minYear: 1990,
  maxYear: 2099,
};

// ---------------- 計算口徑（計算規格第六節） ----------------

/** 結帳基準日預設：檔案中最晚單據日期所在月份的最後一天（題目規定）。 */
export const CLOSING_DATE_RULE = 'lastDayOfLatestOrderMonth';

/** 毛利異常客戶（計算規格 6-3） */
export const MARGIN_ALERT = {
  dropPoints: 5,        // A 掉幅：基準月比比較期低幾個百分點以上（含）
  compareMonths: 2,     // 比較期：基準月之前幾個日曆月合併計算
  lowMarginPct: 10,     // B 偏低：基準月毛利率低於幾 %
};

/** 逾期天數分級（計算規格 6-4）：1～30、31～60、61～90、90 天以上 */
export const OVERDUE_BUCKETS = [30, 60, 90];

// ---------------- 月結報表圖表（月結報表圖表改版規格 v2.7 1-5，預設，可改） ----------------

/** 結論卡趨勢小線畫幾個月（基準月往前算，含基準月） */
export const TREND_MONTHS = 6;
/** 全公司逐月圖最多畫幾個月（最近的；完整數字看表格） */
export const MONTHLY_CHART_MAX = 12;
/** 虧損排行最多列幾筆 */
export const LOSS_RANK_TOP = 10;

// ---------------- 客戶獲利風險（客戶獲利風險圖規格 v2.9 第三節，預設，可改） ----------------

/** A 四象限：除了「優先處理」以外，影響金額前幾名也要標名稱 */
export const RISK_LABEL_TOP = 5;
/** v3.0 2-1：四象限所有點的半徑（px，不再依影響金額縮放） */
export const RISK_DOT_R = 6;
/** v3.0 2-3：右側「毛利少賺多少」排行列幾名 */
export const RISK_RANK_TOP = 5;
/** B 熱力圖五級的分界（百分點，和起點月比、依顯示值）：±1 內穩定、−1～−3 輕度、−3～−7 明顯、−7 以下嚴重 */
export const HEAT_STEPS = [1, 3, 7];

// ---------------- 進階洞察（進階洞察補充規格 v2.8 第一節，預設，可改；只在本機畫面，不進交接包） ----------------

/** 2 號同品項賣價差：最高價比最低價高幾成以上就標出（0.20＝20%） */
export const PRICE_GAP_ALERT = 0.2;
/** 2 號最多畫幾個品號 */
export const PRICE_GAP_TOP = 10;
/** 3b 越付越晚：看最近幾個有資料的到期月 */
export const LATE_TREND_MONTHS = 3;
/** 3b 越付越晚：最近那個月比最早那個月晚至少幾天才標出 */
export const LATE_TREND_MIN_DAYS = 10;
/** 1 號毛利拆解：下方「影響最大的」各列幾組 */
export const INSIGHT_TOP_DRIVERS = 3;

/** 未稅金額與「數量×單價」差距超過幾元就提醒（計算規格 4-13） */
export const AMOUNT_MISMATCH_TOLERANCE = 1;

/** 最晚日期疑似打錯：最晚月份只有幾列以下，且和前一個有資料的月份隔超過幾個月（計算規格 4-21） */
export const LATEST_DATE_SUSPECT = { maxRows: 3, gapMonths: 1 };

// ---------------- 交接包與代號（交接包規格、欄位處理表） ----------------

/** 交接包金額單位：千元，四捨五入取整 */
export const HANDOFF_AMOUNT_UNIT = 1000;

/** 假名代號：前綴＋幾碼，字元表去掉容易看錯的 0、1、I、L、O */
export const CODE_PREFIX = 'C-';
export const CODE_LENGTH = 4;
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** 貼回還原：AI 回覆長度上限（字） */
export const RESTORE_MAX_CHARS = 100000;

/** 貼回的回覆裡出現這些字眼，就提醒「網站不會提供聯絡資料或價格」 */
export const SENSITIVE_WORDS = ['電話', '手機', 'Email', 'email', '信箱', '地址', '統編', '聯絡人', '單價', '成本'];
