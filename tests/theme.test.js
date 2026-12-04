import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 2026-12-04：畫面一律用儀表（主題 B），不提供切換到帳冊（主題 A）的入口。
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8');
const visibleHtml = html.replace(/<!--[\s\S]*?-->/g, '');

test('index.html 原始碼（含註解）不留切換按鈕和內部說明，公開網頁檢視原始碼也看不到', () => {
  assert.doesNotMatch(html, /theme-switch|data-theme-btn|帳冊|本人/);
});

test('首頁預設儀表主題，畫面上沒有切換主題的按鈕', () => {
  assert.match(visibleHtml, /<html[^>]*data-theme="b"/);
  assert.doesNotMatch(visibleHtml, /data-theme-btn/);
  assert.doesNotMatch(visibleHtml, /theme-switch/);
});

test('程式只開放儀表主題，網址參數或快捷鍵都沒有切換主題的入口', () => {
  assert.match(app, /const ENABLED_THEMES = \['b'\];/);
  assert.match(app, /!ENABLED_THEMES\.includes\(t\)/);
  assert.doesNotMatch(app, /URLSearchParams|location\.(search|hash)/);
  const setThemeCalls = app.match(/setTheme\([^)]*\)/g) || [];
  assert.deepEqual(setThemeCalls.sort(), ['setTheme(DEFAULT_THEME)', 'setTheme(b.dataset.themeBtn)', 'setTheme(t)'].sort());
});
