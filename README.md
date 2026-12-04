# 月結交接包｜ERP 訂單明細 → 月結報表 → AI 交接包

把 ERP 匯出的訂單明細 CSV 拖進網頁，在**自己的電腦上**完成資料檢查與月結報表，再產生一份**不含客戶名稱與價格**的 AI 交接包。AI 回覆貼回網頁後，可以把假名代號還原成真實名稱。

公開網址：<https://erp-month-close-handoff-poc.pages.dev>

## 能做什麼

1. **上傳匯出檔**：支援 UTF-8（含 BOM）與 Big5；欄位順序不同時照欄名讀，欄名對不上時照位置讀並提示是哪幾欄。
2. **資料檢查**：日期、金額、數量讀不懂或重複的列逐列列出，寫清楚「這一列有沒有算進報表」和「要做什麼」。不靜默補零、不硬合併。
3. **月結報表**：依基準日算出各客戶逐月收入與毛利率、毛利異常客戶、逾期帳款，可改基準日重算。
4. **AI 交接包**：客戶、商品換成假名代號，只放彙總指標。畫面顯示、一鍵複製、下載三者內容完全一致，產生前會自我檢查有沒有漏出原始名稱或單價。
5. **貼回還原**：把 AI 回覆貼回來，假名代號換回真實名稱；回覆一律當純文字顯示。

畫面一律是「儀表」風格（冷灰底、等寬數字，適合會議投影）。

## 資料安全做法

- **不連網**：網站執行時不發出任何網路請求，不呼叫 AI、不載入外部字型或程式庫、沒有分析追蹤。字型與程式全部打包進網站。
- **內容安全政策（CSP）**：網頁 `<meta>` 與伺服器回應標頭都設定 `connect-src 'none'`、`default-src 'none'`，瀏覽器會擋下任何對外連線。兩處用同一份設定（`csp.config.js`），測試會檢查一致。
- **其他回應標頭**：`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Permissions-Policy`（關閉相機、麥克風、定位等）、`X-Frame-Options: DENY`，設定在 `public/_headers`。
- **只放記憶體**：原始資料與假名對照表只存在當下分頁的記憶體，不寫入 localStorage、sessionStorage、IndexedDB，關掉分頁就消失。畫面上方即時顯示對外連線次數與瀏覽器儲存次數。
- **貼回的文字當純文字**：AI 回覆不經過 `innerHTML`，不會執行其中的 HTML 或程式。
- **repo 內沒有金鑰或憑證**，也沒有真實的訂單資料；測試資料都寫在單元測試裡。

## 在本機執行

需要 Node.js 20 以上。

```bash
npm install
npm run build     # 打包到 dist/，會加上 CSP
npm run preview   # 打開 http://localhost:4173
```

開發時可用 `npm run dev`（熱更新；開發模式不加 CSP）。

## 測試

```bash
npm test
```

用 Node 內建的測試工具跑全部單元測試：讀檔與編碼、欄名判斷、清洗與計算、交接包內容與自我檢查、貼回還原、回應標頭與 CSP 一致性。

## 程式結構

| 位置 | 內容 |
| --- | --- |
| `src/csv/` | 讀 CSV、判斷編碼與欄名 |
| `src/calc/` | 清洗、月結報表計算 |
| `src/pseudo/`、`src/handoff/` | 假名代號、交接包與自我檢查 |
| `src/restore/` | 貼回還原 |
| `src/ui/` | 畫面與外觀（目前只用儀表風格；帳冊風格的樣式保留在 `theme-a.css`，畫面上沒有入口） |
| `src/config.js` | 欄位對應、日期判讀、基準日、異常門檻等可調規則 |
| `tests/` | 單元測試 |

## 部署

部署在 Cloudflare Pages，連動這個 GitHub repo：推到 `main` 後，Cloudflare 會自動執行 `npm run build`，把 `dist/`（含 `_headers` 安全標頭）部署到公開網址。
