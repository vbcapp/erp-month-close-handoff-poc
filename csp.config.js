// 內容安全政策（CSP）唯一來源：
// - vite.config.js 打包時把它放進 index.html 的 <meta>
// - public/_headers 的 Content-Security-Policy 標頭必須和它一字不差（tests/headers.test.js 會檢查）
export const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "font-src 'self'",
  "img-src 'self' data:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "object-src 'none'",
].join('; ');
