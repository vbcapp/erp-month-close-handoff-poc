import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// 內容安全政策（CSP）：只允許載入網站自己的檔案，禁止任何對外連線。
// 開發模式不加（Vite 開發伺服器需要 WebSocket 熱更新），打包後的正式版一律加上。
const CSP = [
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

const cspPlugin = {
  name: 'inject-csp',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace('<meta charset="utf-8" />', `<meta charset="utf-8" />\n  <meta http-equiv="Content-Security-Policy" content="${CSP}" />`);
  },
};

export default defineConfig({
  base: './',
  plugins: [cspPlugin],
  build: {
    assetsInlineLimit: 0, // 字型等資源一律輸出成獨立檔案，不轉成 data: 網址
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, 'index.html'),
        a: resolve(import.meta.dirname, 'design/a/index.html'),
        b: resolve(import.meta.dirname, 'design/b/index.html'),
      },
    },
  },
});
