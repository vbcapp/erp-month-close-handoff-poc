import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 畫面只有一種外觀（精密儀表），沒有主題切換。
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/ui/main.js', import.meta.url), 'utf8');

test('畫面只有一種外觀，沒有主題切換的按鈕、程式或第二份樣式', () => {
  assert.doesNotMatch(html, /data-theme|theme-switch|本人/);
  assert.doesNotMatch(app, /setTheme|data-theme|dataset\.theme|THEMES/);
  assert.deepEqual(main.match(/import '\.\/[^']+\.css'/g), ["import './base.css'", "import './theme.css'"]);
});
