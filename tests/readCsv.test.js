// CSV 讀檔底層測試。資料全部是明顯虛構的測試值（公司名含「測試」、Email 用 .example）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readErpCsv, parseDate, parseNumber, parseId, splitRecords, decodeBytes } from '../src/csv/readCsv.js';
import { COLUMNS } from '../src/config.js';

const HEADER = COLUMNS.map((c) => c.label).join(',');
const row = (o = {}) => {
  const base = {
    orderDate: '2026/07/03', orderNo: 'SO0001', custCode: 'C001', custName: '測試甲螺絲（虛構）',
    taxId: '01234567', contact: '測試員甲', phone: '0212345678', email: 'buyer@a.example',
    address: '虛構市測試路1號', salesRep: '業務測試', itemNo: '00M6', itemName: '六角螺栓 M6',
    qty: '100', unit: 'PCS', unitPrice: '2.5', unitCost: '1.8', amount: '250',
    dueDate: '2026/08/31', paidDate: '', note: '',
  };
  return COLUMNS.map((c) => (c.key in o ? o[c.key] : base[c.key])).join(',');
};

test('BOM 會被拿掉，欄名照樣對得上', () => {
  const r = readErpCsv('﻿' + HEADER + '\n' + row());
  assert.equal(r.ok, true);
  assert.equal(r.meta.hadBom, true);
  assert.equal(r.rows.length, 1);
});

test('位元組輸入：UTF-8 帶 BOM', () => {
  const bytes = new TextEncoder().encode('﻿' + HEADER + '\r\n' + row() + '\r\n');
  const r = readErpCsv(bytes);
  assert.equal(r.ok, true);
  assert.equal(r.meta.hadBom, true);
  assert.equal(r.rows[0].values.custName, '測試甲螺絲（虛構）');
});

test('Big5 位元組 → 改用 Big5 讀取並提醒（計算規格第二節）', () => {
  const r = decodeBytes(new Uint8Array([0xb4, 0xfa, 0xb8, 0xd5, 0x2c])); // Big5「測試,」
  assert.equal(r.ok, true);
  assert.equal(r.encoding.toLowerCase(), 'big5');
  assert.equal(r.text, '測試,');
  assert.equal(r.notice.code, 'encodingBig5');
});

test('UTF-8、Big5 都讀不了 → 整份不讀，給出另存 UTF-8 的建議', () => {
  const r = decodeBytes(new Uint8Array([0x2c, 0xfe, 0x20]));
  assert.equal(r.ok, false);
  assert.match(r.error.suggestion, /CSV UTF-8/);
  assert.equal(r.error.result, '這個檔案沒有讀進來，還沒有產生報表。');
});

test('xlsx（壓縮檔開頭 PK）→ 不是 CSV', () => {
  const r = decodeBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]));
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'notCsv');
});

test('民國年與西元混用都轉成 YYYY-MM-DD', () => {
  assert.deepEqual(parseDate('2026/07/03'), { value: '2026-07-03', isRoc: false });
  assert.deepEqual(parseDate('115/07/03'), { value: '2026-07-03', isRoc: true });
  assert.deepEqual(parseDate('115.7.3'), { value: '2026-07-03', isRoc: true });
  assert.deepEqual(parseDate('99/12/31'), { value: '2010-12-31', isRoc: true });
  assert.deepEqual(parseDate('1150703'), { value: '2026-07-03', isRoc: true });
  assert.deepEqual(parseDate('20260703'), { value: '2026-07-03', isRoc: false });
  assert.deepEqual(parseDate('２０２６／０７／０３'), { value: '2026-07-03', isRoc: false });
  assert.deepEqual(parseDate('2026-07-03 00:00:00'), { value: '2026-07-03', isRoc: false });
});

test('不存在或看不懂的日期 → null 並說明，不亂猜', () => {
  assert.equal(parseDate('2026/02/30').value, null);
  assert.equal(parseDate('2026/02/30').fail, 'dateNotExist');
  assert.equal(parseDate('下週一').value, null);
  assert.equal(parseDate('下週一').fail, 'dateUnreadable');
  assert.equal(parseDate('1800/01/01').fail, 'dateYearRange');
  assert.equal(parseDate('1989/12/31').fail, 'dateYearRange'); // 合理年份 1990～2099
  assert.equal(parseDate('2026年7月3日').value, null);         // 規格 3-1 沒列的寫法不猜
  assert.equal(parseDate('115年7月3日').value, null);
  assert.equal(parseDate('').value, null);
  assert.equal(parseDate('').empty, true);
});

test('全形數字、全形負號、千分位、括號負數', () => {
  assert.equal(parseNumber('１２０').value, 120);
  assert.equal(parseNumber('１２０').wasFullWidth, true);
  assert.equal(parseNumber('－５').value, -5);
  assert.equal(parseNumber('1,234.5').value, 1234.5);
  assert.equal(parseNumber('(30)').value, -30);
  assert.equal(parseNumber('NT$1,200').value, 1200);
  assert.equal(parseNumber('$ 1,200').value, 1200);
  assert.equal(parseNumber('  ').value, null);
  assert.equal(parseNumber('約100').value, null);
  assert.equal(parseNumber('約100').fail, 'numberNotNumeric');
});

test('統編、單號、電話保留前導零；Excel ="..." 外殼拿掉；科學記號報錯', () => {
  assert.equal(parseId('01234567').value, '01234567');
  assert.equal(parseId('="00123"').value, '00123');
  assert.equal(parseId('０２１２３４').value, '021234');
  assert.equal(parseId('1.23E+07').value, null);
  assert.equal(parseId('1.23E+07').fail, 'idScientific');
  const r = readErpCsv(HEADER + '\n' + row({ taxId: '01234567', orderNo: '000987', phone: '0912000111' }));
  const v = r.rows[0].values;
  assert.equal(v.taxId, '01234567');
  assert.equal(v.orderNo, '000987');
  assert.equal(v.phone, '0912000111');
});

test('統編只有 7 碼 → 讀檔層不補、不刪（提醒在清洗層，見 calc.test.js）', () => {
  const r = readErpCsv(HEADER + '\n' + row({ taxId: '1234567' }));
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].values.taxId, '1234567');
});

test('統編中間的空白、全形數字都會去掉／轉半形', () => {
  const r = readErpCsv(HEADER + '\n' + row({ taxId: '０１２３ ４５６７' }));
  assert.equal(r.rows[0].values.taxId, '01234567');
});

test('空白欄位是 null，不補零', () => {
  const r = readErpCsv(HEADER + '\n' + row({ unitPrice: '', paidDate: '', taxId: '' }));
  const v = r.rows[0].values;
  assert.equal(v.unitPrice, null);
  assert.equal(v.paidDate, null);
  assert.equal(v.taxId, null);
});

test('引號內的逗號、跳脫引號、換行都留在同一格；列號以 Excel 列計', () => {
  const note = '"急單，請先出貨\n客戶說""明天""要"';
  const r = readErpCsv(HEADER + '\n' + row({ note }) + '\n' + row({ orderNo: 'SO0002', qty: 'abc' }));
  assert.equal(r.rows.length, 2);
  assert.equal(r.rows[0].values.note, '急單，請先出貨\n客戶說"明天"要');
  // 欄位讀不懂只記在該列的 fails，要不要算進報表由清洗層決定
  assert.equal(r.rows[1].excelRow, 3);
  assert.equal(r.rows[1].values.qty, null);
  assert.equal(r.rows[1].fails.qty.code, 'numberNotNumeric');
  assert.equal(r.issues.length, 0);
});

test('欄數不對的列 → 標記讀不了、說明原因，其餘列照讀', () => {
  const broken = row({ address: '虛構市測試路1號,2樓' }); // 地址有逗號沒加引號 → 21 欄
  const r = readErpCsv(HEADER + '\n' + broken + '\n' + row({ orderNo: 'SO0002' }));
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 2);
  const e = r.rows[0].rowIssue;
  assert.equal(e.code, 'columnTooMany');
  assert.equal(e.excelRow, 2);
  assert.match(e.cause, /^可能是備註欄裡有逗號或換行/);
  assert.equal(r.rows[1].values.orderNo, 'SO0002');
});

test('欄名不同但仍是 20 欄 → 照欄位順序讀取，並提醒是哪一欄', () => {
  const badHeader = HEADER.replace('單位成本', '成本');
  const r = readErpCsv(badHeader + '\n' + row());
  assert.equal(r.ok, true);
  assert.equal(r.rows[0].values.unitCost, 1.8);
  const w = r.issues.find((i) => i.code === 'headerName');
  assert.equal(w.severity, 'warn');
  assert.match(w.found, /成本/);
  assert.match(w.found, /單位成本/);
});

test('欄數不是 20 → 整份不讀，說出實際欄數', () => {
  const r = readErpCsv(COLUMNS.slice(0, 18).map((c) => c.label).join(',') + '\n1,2');
  assert.equal(r.ok, false);
  const f = r.issues.find((i) => i.code === 'headerCount');
  assert.equal(f.severity, 'fatal');
  assert.match(f.found, /18 欄/);
});

test('Excel 多出來的空白尾欄、空白列不影響', () => {
  const r = readErpCsv(HEADER + ',,\n' + row() + ',,\n,,,,\n\n' + row({ orderNo: 'SO0002' }) + '\n');
  assert.equal(r.ok, true);
  assert.equal(r.rows.length, 2);
  assert.equal(r.meta.blankRows, 2);
});

test('統計：民國年與全形值的轉換次數會記在 meta', () => {
  const r = readErpCsv(HEADER + '\n' + row({ orderDate: '115/07/03', qty: '１００' }));
  assert.equal(r.meta.rocDates, 1);
  assert.equal(r.meta.fullWidthValues, 1);
});

test('只有欄名、空檔案 → fatal', () => {
  assert.equal(readErpCsv(HEADER + '\n').ok, false);
  assert.equal(readErpCsv('').ok, false);
});

test('splitRecords：CRLF、檔尾無換行', () => {
  const { records } = splitRecords('a,b\r\nc,d');
  assert.deepEqual(records.map((r) => r.fields), [['a', 'b'], ['c', 'd']]);
});
