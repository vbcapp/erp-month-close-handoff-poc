// 提示的三層＋結果、預設原因、未預期錯誤、畫面用語，以及「提示不得外流」的保證。
// 依據：計算規格 5-1、5-2。資料全部是明顯虛構的測試值。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { readErpCsv } from '../src/csv/readCsv.js';
import { cleanRows } from '../src/calc/clean.js';
import { COLUMNS } from '../src/config.js';
import { ISSUE_TEXT, DEFAULT_CAUSE, RESULT, UNEXPECTED_ROW } from '../src/issueText.js';
import { findLeaks, assertNoLeak } from '../src/export/leakGuard.js';
import { createSession } from '../src/session.js';

const HEADER = COLUMNS.map((c) => c.label).join(',');
const BASE = {
  orderDate: '2026/07/03', orderNo: 'SO0001', custCode: 'C001', custName: '測試甲螺絲（虛構）',
  taxId: '01234567', contact: '測試員甲', phone: '0212345678', email: 'buyer@a.example',
  address: '虛構市測試路1號', salesRep: '業務測試', itemNo: 'M6-020', itemName: '六角螺栓 M6',
  qty: '100', unit: 'PCS', unitPrice: '2.5', unitCost: '1.8', amount: '250',
  dueDate: '2026/08/31', paidDate: '', note: '',
};
const row = (o = {}) => COLUMNS.map((c) => (c.key in o ? o[c.key] : BASE[c.key])).join(',');

// 一份刻意包含各種問題的檔案
const DIRTY = [
  HEADER,
  row({ qty: '約500' }),                                    // 第 2 列：數量讀不懂 → 沒有算進報表（有預設原因）
  row({ paidDate: '下週一', orderNo: 'SO0003' }),           // 第 3 列：收款日期讀不懂 → 只沒算進逾期（沒有預設原因）
  row({ address: '虛構市草稿路2段,3樓' }),                  // 第 4 列：欄數太多
  row({ taxId: '2345678', custName: '測試乙五金（虛構）' }),  // 第 5 列：統編少碼
  row({ qty: '(30)', orderNo: 'SO0006' }),                 // 第 6 列：括號負數、正負不一致
  row({ unitPrice: '', orderNo: 'SO0007' }),               // 第 7 列：單價空白 → 回推（沒有預設原因）
].join('\n');

const allIssues = (c) => [...c.pending.flatMap((p) => p.reasons), ...c.reminders, ...c.fileNotices];

test('每則提示都有「發現什麼」：第幾列、欄位、原始值、不符合哪條規則', () => {
  const c = cleanRows(readErpCsv(DIRTY));
  const qty = c.pending.find((p) => p.excelRow === 2).reasons[0];
  assert.equal(qty.found, '第 2 列「數量」，原始值「約500」，不符合規則：數量須有值且為數字。');
  for (const i of allIssues(c)) {
    assert.ok(i.found && i.found.length > 0, `${i.code} 缺少「發現什麼」`);
    if (i.excelRow) assert.match(i.found, new RegExp(`第 ${i.excelRow} 列`));
    assert.ok(i.cause, `${i.code} 的可能原因不得留白`);
  }
});

test('每則提示都有「結果」，而且照 5-2 的固定句', () => {
  const c = cleanRows(readErpCsv(DIRTY));
  const byRow = (n) => c.pending.find((p) => p.excelRow === n);
  assert.equal(byRow(2).scope, 'all');
  assert.equal(byRow(2).reasons[0].result, '這一列沒有算進報表。請到 ERP 修正後重新匯出，再上傳一次。');
  assert.equal(byRow(3).scope, 'overdue');
  assert.equal(byRow(3).reasons[0].result, '這一列有算進收入和毛利，但沒有算進逾期判斷。請到 ERP 補上正確日期後重新匯出。');
  const backfill = c.reminders.find((r) => r.code === 'priceBackfilled');
  assert.equal(backfill.result, '這一列有算進報表，但建議到 ERP 確認。');
  for (const i of allIssues(c)) assert.ok(i.result, `${i.code} 缺少結果`);
});

test('欄數不對的列也附原始值：多出來的那幾格', () => {
  const c = cleanRows(readErpCsv(DIRTY));
  const r = c.pending.find((p) => p.excelRow === 4).reasons[0];
  assert.equal(r.code, 'columnTooMany');
  assert.ok(r.rawValue.length > 0);
  assert.match(r.found, new RegExp(`原始值「${r.rawValue}」`));
  assert.equal(r.result, RESULT.excluded);
});

test('事先寫好的可能原因一律以「可能」開頭', () => {
  for (const [code, t] of Object.entries(ISSUE_TEXT)) {
    if (t.cause) assert.match(t.cause, /^可能/, `${code} 的原因沒有以「可能」開頭`);
    assert.ok(t.rule, `${code} 缺少規則說明`);
  }
});

test('沒有事先寫好原因 → 顯示 5-1 的固定句，不留白、不硬猜', () => {
  const c = cleanRows(readErpCsv(DIRTY));
  assert.equal(DEFAULT_CAUSE, '程式沒有事先寫好這種情況的原因。請對照 ERP 原始資料檢查這一列。');
  const paid = c.pending.find((p) => p.excelRow === 3).reasons[0];
  assert.equal(paid.code, 'paidDateBad');
  assert.equal(paid.causeKnown, false);
  assert.equal(paid.cause, DEFAULT_CAUSE);
  const qty = c.pending.find((p) => p.excelRow === 2).reasons[0];
  assert.equal(qty.causeKnown, true);
});

test('未預期的錯誤：該列沒有算進報表、固定句，技術細節另外放', () => {
  let calls = 0;
  const boom = (raw) => { calls += 1; if (calls === 2) throw new TypeError('模擬的程式例外'); return { value: raw }; };
  const read = readErpCsv(HEADER + '\n' + row() + '\n' + row({ orderNo: 'SO0002' }), { parsers: { text: boom } });
  const bad = read.rows.find((x) => x.rowIssue?.code === 'unexpectedRow');
  assert.ok(bad);
  const u = bad.rowIssue;
  assert.equal(u.found, UNEXPECTED_ROW.replace('{row}', u.excelRow));
  assert.equal(u.found, `第 ${u.excelRow} 列讀不出來，沒有算進報表。請對照 ERP 原始資料檢查這一列。`);
  assert.match(u.techDetail, /TypeError: 模擬的程式例外/);
  assert.doesNotMatch(u.found, /TypeError/);
  assert.equal(read.rows.length, 2); // 其他列照讀
  assert.equal(read.meta.unexpected, 1);
  const c = cleanRows(read);
  assert.equal(c.records.length, 1);
  assert.equal(c.pending[0].scope, 'all');
});

test('畫面用語：程式裡沒有 5-2 的禁用詞', () => {
  // 5-2 禁用詞，加上本人追加：畫面不用「待處理」當字眼，也不出現任何「自動」字樣，避免讓人以為系統會幫忙處理
  const banned = ['已列入待處理', '系統將處理', '系統已處理', '自動修正', '自動處理', '處理中', '待處理', '自動'];
  const root = path.join(import.meta.dirname, '..');
  const files = [];
  const walk = (d) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) walk(p);
      else if (/\.(js|html|css)$/.test(f.name)) files.push(p);
    }
  };
  walk(path.join(root, 'src'));
  files.push(path.join(root, 'index.html'));
  for (const f of files) {
    const lines = fs.readFileSync(f, 'utf8').split('\n')
      .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)); // 註解不算畫面
    for (const w of banned) {
      const hit = lines.find((l) => l.includes(w));
      assert.equal(hit, undefined, `${path.relative(root, f)} 出現禁用詞「${w}」`);
    }
  }
});

test('提示內容與原始值不會進入交接包：外流檢查會擋下', () => {
  const read = readErpCsv(DIRTY);
  const c = cleanRows(read);
  const sources = { read, clean: c };
  // 乾淨的交接內容（只有代號與彙總數字）通過
  const ok = '| C-7KQ3 | 386 | 12.4% |\n| C-R9PD | 6 | 214 | 75 |';
  assert.deepEqual(findLeaks(ok, sources), []);
  assert.doesNotThrow(() => assertNoLeak(ok, sources));

  // 任何一則提示的「發現什麼」被放進去都會被抓到
  for (const i of allIssues(c)) {
    assert.ok(findLeaks(`${ok}\n${i.found}`, sources).some((l) => l.kind === 'issueFound'), `${i.code} 的提示沒被抓到`);
  }
  // 文字類原始值（客戶名稱、單號、品名…）也會被抓到
  for (const v of ['測試乙五金（虛構）', '01234567', '0212345678', 'buyer@a.example', '虛構市測試路1號', 'SO0006', '六角螺栓 M6', '業務測試', '約500']) {
    assert.ok(findLeaks(ok + v, sources).length > 0, `${v} 沒被抓到`);
  }
  // 擋下時錯誤訊息本身與回報內容都不含外流內容
  const err = (() => { try { assertNoLeak(`${ok}測試乙五金（虛構）`, sources); } catch (e) { return e; } })();
  assert.ok(err);
  assert.doesNotMatch(err.message, /測試乙五金/);
  assert.doesNotMatch(JSON.stringify(err.leaks), /測試乙五金/);
});

test('未預期錯誤的技術細節也不會外流', () => {
  const boom = () => { throw new Error('內部細節XYZ'); };
  const read = readErpCsv(HEADER + '\n' + row(), { parsers: { number: boom } });
  assert.ok(findLeaks('交接包 Error: 內部細節XYZ', { read, clean: cleanRows(read) }).some((l) => l.kind === 'issueTech'));
});

test('整合：真的產生交接包，裡面沒有任何提示內容或原始文字值；複製與下載用同一個字串', () => {
  const s = createSession();
  s.load(DIRTY, 'dirty.csv');
  const h = s.generateHandoff(new Date('2026-12-03T10:00:00Z'));
  const st = s.state;
  for (const i of allIssues(st.clean)) {
    assert.ok(!h.text.includes(i.found), `${i.code} 的提示進了交接包`);
    if (i.rawValue && String(i.rawValue).length >= 3 && !/^[\d,./\-()]+$/.test(i.rawValue)) {
      assert.ok(!h.text.includes(i.rawValue), `${i.code} 的原始值進了交接包`);
    }
  }
  for (const v of ['測試甲螺絲', '測試乙五金', '01234567', 'SO0001', '六角螺栓', 'buyer@a.example', '業務測試', '虛構市']) {
    assert.ok(!h.text.includes(v), `${v} 進了交接包`);
  }
  // 資料品質段只有筆數與彙總金額
  assert.match(h.text, /## 六、資料品質\n- 有 2 列資料有問題，沒有算進以上數字/);
  // 畫面、複製、下載都用同一個字串：session 只保存一份
  assert.equal(st.handoff.text, h.text);
  assert.equal(h.text, h.segments.map((x) => x.text).join('\n') + '\n');
});
