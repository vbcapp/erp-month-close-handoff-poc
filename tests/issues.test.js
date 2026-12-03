// 讀檔提示的三層結構、預設原因、未預期錯誤，以及「提示不得外流」的保證。
// 資料全部是明顯虛構的測試值。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readErpCsv } from '../src/csv/readCsv.js';
import { COLUMNS } from '../src/config.js';
import { ISSUE_TEXT, DEFAULT_CAUSE } from '../src/issueText.js';
import { findLeaks, assertNoLeak } from '../src/export/leakGuard.js';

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
  row({ qty: '約500' }),                                   // 第 2 列：數字讀不懂（有預設原因）
  row({ orderDate: '下週一' }),                            // 第 3 列：日期看不懂（沒有預設原因）
  row({ address: '虛構市草稿路2段,3樓' }),                 // 第 4 列：欄數太多
  row({ taxId: '2345678', custName: '測試乙五金（虛構）' }), // 第 5 列：統編少碼
  row({ qty: '(30)' }),                                    // 第 6 列：括號負數
].join('\n');

test('每則提示都有「發現什麼」：第幾列、欄位、原始值、不符合哪條規則', () => {
  const r = readErpCsv(DIRTY);
  const qty = r.issues.find((i) => i.excelRow === 2);
  assert.equal(qty.found, '第 2 列「數量」，原始值「約500」，不符合規則：這一欄須為數字（可含負號、小數點、千分位逗號）。');
  for (const i of r.issues) {
    assert.ok(i.found && i.found.length > 0, `${i.code} 缺少「發現什麼」`);
    if (i.excelRow) assert.match(i.found, new RegExp(`第 ${i.excelRow} 列`));
    assert.ok(i.cause, `${i.code} 的可能原因不得留白`);
  }
});

test('欄數不對的列也附原始值：多出來的那幾格', () => {
  const r = readErpCsv(DIRTY);
  const c = r.issues.find((i) => i.code === 'columnTooMany');
  assert.equal(c.found, '第 4 列「第 21 欄以後（多出來的欄）」，原始值「」，這一列共 21 欄，不符合規則：每列須剛好 20 欄。'.replace('原始值「」', `原始值「${c.rawValue}」`));
  assert.ok(c.rawValue.length > 0);
});

test('事先寫好的可能原因一律以「可能」開頭', () => {
  for (const [code, t] of Object.entries(ISSUE_TEXT)) {
    if (t.cause) assert.match(t.cause, /^可能/, `${code} 的原因沒有以「可能」開頭`);
    assert.ok(t.rule, `${code} 缺少規則說明`);
  }
});

test('沒有事先寫好原因 → 顯示固定文字，不留白、不硬猜', () => {
  const r = readErpCsv(DIRTY);
  const d = r.issues.find((i) => i.excelRow === 3);
  assert.equal(d.code, 'dateUnreadable');
  assert.equal(d.causeKnown, false);
  assert.equal(d.cause, DEFAULT_CAUSE);
  assert.equal(DEFAULT_CAUSE, '程式沒有預設這種情況的原因，請對照 ERP 原始資料排查。');
  const q = r.issues.find((i) => i.excelRow === 2);
  assert.equal(q.causeKnown, true);
});

test('未預期的錯誤：該列列入待處理、固定說明，技術細節另外放', () => {
  let calls = 0;
  const boom = (raw) => { calls += 1; if (calls === 2) throw new TypeError('模擬的程式例外'); return { value: raw }; };
  const r = readErpCsv(HEADER + '\n' + row() + '\n' + row({ orderNo: 'SO0002' }), { parsers: { text: boom } });
  const u = r.issues.find((i) => i.code === 'unexpectedRow');
  assert.ok(u);
  assert.equal(u.found, `第 ${u.excelRow} 列讀取時發生未預期的問題，這一列已列入待處理。`);
  assert.match(u.techDetail, /TypeError: 模擬的程式例外/);
  assert.doesNotMatch(u.found, /TypeError/);
  const bad = r.rows.find((x) => x.excelRow === u.excelRow);
  assert.equal(bad.unreadable, true);
  assert.equal(r.rows.length, 2); // 其他列照讀
  assert.equal(r.meta.unexpected, 1);
});

test('提示內容與原始值不會進入交接包：外流檢查會擋下', () => {
  const r = readErpCsv(DIRTY);
  // 乾淨的交接內容（只有代號與彙總數字）通過
  const clean = '【月結交接包】\n- 客戶-A01：毛利率 21.4%\n- 客戶-B02：逾期 30 天';
  assert.deepEqual(findLeaks(clean, r), []);
  assert.doesNotThrow(() => assertNoLeak(clean, r));

  // 任何一則提示的「發現什麼」、原始值被放進去都會被抓到
  for (const i of r.issues) {
    assert.ok(findLeaks(clean + '\n' + i.found, r).some((l) => l.kind === 'issueFound'), `${i.code} 的提示沒被抓到`);
    if (i.rawValue && i.rawValue.length >= 3) {
      assert.ok(findLeaks(clean + i.rawValue, r).length > 0, `${i.code} 的原始值沒被抓到`);
    }
  }
  // 客戶原始值（名稱、統編、電話、Email、地址）也會被抓到
  for (const v of ['測試乙五金（虛構）', '01234567', '0212345678', 'buyer@a.example', '虛構市測試路1號']) {
    assert.ok(findLeaks(clean + v, r).some((l) => l.kind === 'rawValue'), `${v} 沒被抓到`);
  }
  // 擋下時錯誤訊息本身不含外流內容
  const err = (() => { try { assertNoLeak(clean + '測試乙五金（虛構）', r); } catch (e) { return e; } })();
  assert.ok(err);
  assert.doesNotMatch(err.message, /測試乙五金/);
});

test('未預期錯誤的技術細節也不會外流', () => {
  const boom = () => { throw new Error('內部細節XYZ'); };
  const r = readErpCsv(HEADER + '\n' + row(), { parsers: { number: boom } });
  assert.ok(findLeaks('交接包 Error: 內部細節XYZ', r).some((l) => l.kind === 'issueTech'));
});

test.todo('第二階段：交接包產生器、一鍵複製、下載檔都必須先通過 assertNoLeak（接上產生器後補這個整合測試）');
