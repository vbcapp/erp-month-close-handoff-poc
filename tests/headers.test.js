import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CSP } from '../csp.config.js';

const headers = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');

function headerValues(name) {
  const re = new RegExp(`^\\s+${name}:\\s*(.+)$`, 'gim');
  return [...headers.matchAll(re)].map((m) => m[1].trim());
}

test('_headers 的 CSP 和網頁 <meta> 用的是同一份，且禁止對外連線', () => {
  assert.deepEqual(headerValues('Content-Security-Policy'), [CSP]);
  assert.match(CSP, /connect-src 'none'/);
  assert.match(CSP, /default-src 'none'/);
});

test('_headers 有其他基本安全標頭', () => {
  assert.deepEqual(headerValues('X-Content-Type-Options'), ['nosniff']);
  assert.deepEqual(headerValues('Referrer-Policy'), ['no-referrer']);
  assert.equal(headerValues('Permissions-Policy').length, 1);
  assert.match(headerValues('Permissions-Policy')[0], /camera=\(\)/);
  assert.doesNotMatch(headerValues('Permissions-Policy')[0], /clipboard-write/);
  assert.deepEqual(headerValues('X-Frame-Options'), ['DENY']);
});
