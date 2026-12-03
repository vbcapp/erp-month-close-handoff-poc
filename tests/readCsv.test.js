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

// 測試用的 Big5 編碼器：把 Node 內建 Big5 解碼表反過來查（只給測試用）
let big5Map = null;
function toBig5(str) {
  if (!big5Map) {
    big5Map = new Map();
    const dec = new TextDecoder('big5');
    for (let lead = 0x81; lead <= 0xfe; lead += 1) {
      for (const trail of [...Array(0x3f).keys()].map((i) => i + 0x40).concat([...Array(0x5e).keys()].map((i) => i + 0xa1))) {
        const ch = dec.decode(new Uint8Array([lead, trail]));
        if (ch.length === 1 && ch !== '\ufffd' && !big5Map.has(ch)) big5Map.set(ch, [lead, trail]);
      }
    }
  }
  const out = [];
  for (const ch of str) {
    if (ch.charCodeAt(0) < 0x80) out.push(ch.charCodeAt(0));
    else { const b = big5Map.get(ch); if (!b) throw new Error(`測試字元無法轉 Big5：${ch}`); out.push(...b); }
  }
  return new Uint8Array(out);
}

test('Big5 檔：20 個欄名全部對得上 → 照常讀並提示（計算規格第二節 v2.1）', () => {
  const r = readErpCsv(toBig5(HEADER + '\r\n' + row() + '\r\n'));
  assert.equal(r.ok, true);
  assert.equal(r.rows[0].values.custName, '測試甲螺絲（虛構）');
  const n = r.issues.find((i) => i.code === 'encodingBig5');
  assert.ok(n);
  assert.match(n.found, /Big5 編碼，已轉成一般文字讀取/);
  assert.doesNotMatch(n.found, /不符合規則/); // 首頁寫「UTF-8 或 Big5」，提示不能說 Big5 不合規則
});

test('v2.3：Big5 檔只改了一個欄名 → 仍當 Big5 讀，照 H4 處理（不再誤報成編碼問題）', () => {
  const bad = HEADER.replace('客戶名稱', '客戶名字');
  const r = readErpCsv(toBig5(bad + '\r\n' + row() + '\r\n'));
  assert.equal(r.ok, true);
  assert.ok(r.issues.some((i) => i.code === 'encodingBig5'));
  assert.equal(r.meta.headerCase, 'H4');
  assert.equal(r.meta.big5HeaderMatch, 19);
  assert.ok(r.issues.some((i) => i.code === 'headerName' && /客戶名字/.test(i.found)));
});

test('v2.3：Big5 嚴格解碼成功但對得上的欄名不到 10 個 → 整份不讀，「文字編碼無法辨識」', () => {
  const labels = COLUMNS.map((c) => c.label);
  for (let c = 0; c < 11; c += 1) labels[c] = `亂碼欄${c}`; // 只剩 9 個對得上
  const r = readErpCsv(toBig5(labels.join(',') + '\r\n' + row() + '\r\n'));
  assert.equal(r.ok, false);
  assert.equal(r.meta.big5HeaderMatch, 9);
  const f = r.issues.find((i) => i.code === 'encoding');
  assert.equal(f.severity, 'fatal');
  assert.equal(f.found, '這個檔案的文字編碼無法辨識，欄名讀出來是亂碼。');
  assert.equal(f.cause, '可能是匯出時選了其他文字編碼。');
  assert.equal(f.result, '這份檔案沒有算進報表。');
  assert.equal(f.suggestion, '請在 ERP 匯出時選擇 UTF-8，再上傳一次。');
  assert.equal(r.issues.some((i) => i.code === 'encodingBig5'), false);
});

test('v2.3：Big5 剛好 10 個欄名對得上 → 當 Big5 讀，欄數 20 → H4', () => {
  const labels = COLUMNS.map((c) => c.label);
  for (let c = 0; c < 10; c += 1) labels[c] = `亂碼欄${c}`;
  const r = readErpCsv(toBig5(labels.join(',') + '\r\n' + row() + '\r\n'));
  assert.equal(r.meta.big5HeaderMatch, 10);
  assert.ok(r.issues.some((i) => i.code === 'encodingBig5'));
  assert.equal(r.meta.headerCase, 'H4');
});

test('v2.3：Big5 欄名對得上但欄數不是 20 → H3（不是編碼問題）', () => {
  const r = readErpCsv(toBig5(COLUMNS.slice(0, 18).map((c) => c.label).join(',') + '\r\n1,2\r\n'));
  assert.equal(r.ok, false);
  assert.ok(r.issues.some((i) => i.code === 'headerCount'));
  assert.ok(!r.issues.some((i) => i.code === 'encoding'));
});

test('v2.3：英文欄名不分大小寫（EMAIL、email 都等於 Email）', () => {
  for (const e of ['EMAIL', 'email', 'ＥＭＡＩＬ']) {
    const r = readErpCsv(HEADER.replace('Email', e) + '\n' + row());
    assert.equal(r.meta.headerCase, 'H1', e);
    assert.equal(r.issues.length, 0, e);
  }
});

test('UTF-8 檔欄名寫法不同 → 仍只是提示、照順序讀（防呆只針對 Big5）', () => {
  const r = readErpCsv(new TextEncoder().encode(HEADER.replace('客戶名稱', '客戶名字') + '\n' + row()));
  assert.equal(r.ok, true);
  assert.ok(r.issues.some((i) => i.code === 'headerName'));
});

test('UTF-8、Big5 都讀不了 → 整份不讀，給出另存 UTF-8 的建議', () => {
  const r = decodeBytes(new Uint8Array([0x2c, 0xfe, 0x20]));
  assert.equal(r.ok, false);
  assert.equal(r.error.found, '這個檔案的文字編碼無法辨識，欄名讀出來是亂碼。');
  assert.equal(r.error.suggestion, '請在 ERP 匯出時選擇 UTF-8，再上傳一次。');
  assert.equal(r.error.result, '這份檔案沒有算進報表。');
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

// 第二輪驗收問題 2：1410531 把逐列讀取拆出去時漏傳 issues，只有欄名的檔案變成「程式沒有事先寫好原因」
for (const [name, text] of [
  ['只有欄名列', HEADER + '\n'],
  ['欄名列下面只有幾列全空白', HEADER + '\n,,,,\n\n , \n'],
  ['欄位順序調換、只有欄名列', [...HEADER.split(',')].reverse().join(',') + '\n'],
]) {
  test(`${name} → 專門的「只有欄名」提示，不是未預期錯誤`, () => {
    const r = readErpCsv(text);
    assert.equal(r.ok, false);
    assert.equal(r.meta.unexpected, 0);
    assert.ok(!r.issues.some((i) => i.code === 'unexpectedFile' || i.techDetail));
    const f = r.issues.find((i) => i.code === 'noData');
    assert.equal(f.severity, 'fatal');
    assert.equal(f.causeKnown, true);
    // v2.3 5-1b 表格的字句
    assert.equal(f.found, '這個檔案只有欄名，沒有任何訂單資料。');
    assert.equal(f.cause, '可能是匯出時選的日期範圍沒有資料，或匯出到一半中斷。');
    assert.equal(f.result, '沒有資料可以算進報表。');
    assert.equal(f.suggestion, '請確認 ERP 匯出的日期範圍，再上傳一次。');
  });
}

test('splitRecords：CRLF、檔尾無換行', () => {
  const { records } = splitRecords('a,b\r\nc,d');
  assert.deepEqual(records.map((r) => r.fields), [['a', 'b'], ['c', 'd']]);
});

// ---------- 欄名全部對得上、只是順序不同 → 照欄名讀（本人 2026-12-03 決定，計算規格 v2.2） ----------

/** 把一份 CSV 的每一列照同一個順序重排欄位（測試用，資料只在記憶體） */
const shuffleCols = (lines, order) => lines.map((l) => { const f = l.split(','); return order.map((i) => f[i]).join(','); }).join('\n');
const REVERSED = COLUMNS.map((_, i) => COLUMNS.length - 1 - i);

test('欄位順序被調換、欄名都對得上 → 照欄名讀，每一欄的值和原順序完全相同，提示一次', () => {
  const lines = [HEADER, row(), row({ orderNo: 'SO0002', qty: '(5)', unitPrice: '３.５', note: '補單' })];
  const a = readErpCsv(lines.join('\n'));
  const b = readErpCsv(shuffleCols(lines, REVERSED));
  assert.equal(b.ok, true);
  assert.deepEqual(b.rows, a.rows);
  const notes = b.issues.filter((i) => i.code === 'headerOrder');
  assert.equal(notes.length, 1);
  assert.equal(notes[0].severity, 'warn');
  assert.equal(notes[0].found, '這份檔案的欄位順序和平常不同。');
  assert.equal(notes[0].result, '已照欄名對應讀取，數字不受影響。');
  assert.equal(notes[0].suggestion, '不用做任何事。');
  assert.equal(b.meta.headerCase, 'H2');
  assert.equal(a.meta.headerCase, 'H1');
  assert.ok(!b.issues.some((i) => i.code === 'headerName'));
  assert.equal(a.meta.columnOrder, null);
  assert.equal(b.meta.columnOrder.length, 20);
});

test('欄位順序調換＋欄名前後有空白或全形 → 仍照欄名讀', () => {
  const swapped = [...COLUMNS.keys()];
  [swapped[0], swapped[5]] = [swapped[5], swapped[0]];
  const lines = [HEADER, row()];
  const text = shuffleCols(lines, swapped).replace(/^[^,]+/, (h) => ` ${h}　`);
  const r = readErpCsv(text);
  assert.equal(r.ok, true);
  assert.equal(r.rows[0].values.orderDate, readErpCsv(lines.join('\n')).rows[0].values.orderDate);
  assert.ok(r.issues.some((i) => i.code === 'headerOrder'));
});

test('順序調換但有一欄改名 → 不猜對應，照欄位順序讀；20 欄都不同 → 合併成一則（v2.4）', () => {
  const lines = [HEADER.replace('單位成本', '成本'), row()];
  const r = readErpCsv(shuffleCols(lines, REVERSED));
  assert.equal(r.ok, true);
  assert.ok(!r.issues.some((i) => i.code === 'headerOrder'));
  assert.equal(r.meta.columnOrder, null);
  assert.equal(r.meta.headerCase, 'H4');
  // 不再逐欄列出十幾則，只有一則合併提示，明細放在收合區
  assert.equal(r.issues.filter((i) => i.code === 'headerName').length, 0);
  const m = r.issues.filter((i) => i.code === 'headerNames');
  assert.equal(m.length, 1);
  assert.equal(m[0].found, '有 20 個欄名和 ERP 訂單明細不同（第 1、2、3、4、5 欄⋯⋯，點開看明細）。');
  assert.equal(m[0].cause, '可能匯出的不是「訂單明細」報表，或報表格式被改過。');
  assert.equal(m[0].result, '已照欄位順序讀取，數字可能放錯欄位。');
  assert.equal(m[0].suggestion, '請打開檔案確認這幾欄的內容；如果不對，請在 ERP 重新匯出「訂單明細」，再上傳一次。');
  assert.equal(m[0].details.length, 20);
  assert.match(m[0].details[0], /^第 1 欄應該是「單據日期」，檔案裡是「備註」。$/);
});

test('v2.4：H4 只有 2 欄不同 → 每欄一則（H4 句子）；剛好 3 欄 → 合併，欄號全列、不加⋯⋯', () => {
  const two = readErpCsv(HEADER.replace('單價', '售價').replace('單位成本', '成本') + '\n' + row());
  assert.equal(two.issues.filter((i) => i.code === 'headerName').length, 2);
  assert.ok(!two.issues.some((i) => i.code === 'headerNames'));
  const three = readErpCsv(HEADER.replace('單價', '售價').replace('單位成本', '成本').replace('品名', '品項') + '\n' + row());
  const m = three.issues.filter((i) => i.code === 'headerNames');
  assert.equal(m.length, 1);
  assert.equal(three.issues.filter((i) => i.code === 'headerName').length, 0);
  const cols = ['品名', '單價', '單位成本'].map((l) => COLUMNS.findIndex((c) => c.label === l) + 1);
  assert.equal(m[0].found, `有 3 個欄名和 ERP 訂單明細不同（第 ${cols.join('、')} 欄，點開看明細）。`);
  assert.equal(three.meta.headerMismatches.length, 3);
});

test('v2.4 5-1b：空檔（0 位元組）→ 四層寫法照規格', () => {
  for (const input of [new Uint8Array(0), '', '  \r\n ']) {
    const r = readErpCsv(input);
    assert.equal(r.ok, false);
    const f = r.issues.find((i) => i.code === 'empty');
    assert.equal(f.found, '這個檔案是空的，沒有任何內容。');
    assert.equal(f.cause, '可能是匯出到一半中斷，或選錯檔案。');
    assert.equal(f.result, '這份檔案沒有算進報表。');
    assert.equal(f.suggestion, '請重新從 ERP 匯出，再上傳一次。');
  }
});

test('欄名重複（一欄出現兩次、另一欄不見）→ 不猜對應，維持原處理', () => {
  const labels = COLUMNS.map((c) => c.label);
  labels[19] = labels[0];
  const r = readErpCsv([labels.join(','), row()].join('\n'));
  assert.ok(!r.issues.some((i) => i.code === 'headerOrder'));
  assert.ok(r.issues.some((i) => i.code === 'headerName'));
});

test('缺欄（只有 19 欄）→ 仍整份不讀', () => {
  const lines = [HEADER, row()].map((l) => l.split(',').slice(0, 19).reverse().join(','));
  const r = readErpCsv(lines.join('\n'));
  assert.equal(r.ok, false);
  assert.ok(r.issues.some((i) => i.code === 'headerCount'));
});

test('順序調換時，欄數不對的資料列仍照原規則不算進報表', () => {
  const lines = [HEADER, row()];
  const text = shuffleCols(lines, REVERSED) + '\n1,2,3';
  const r = readErpCsv(text);
  assert.equal(r.ok, true);
  assert.equal(r.rows[1].rowIssue.code, 'columnTooFew');
});

test('Big5 檔欄位順序調換、20 個欄名都對得上 → 照欄名讀（通過 v2.1 防呆）', () => {
  const r = readErpCsv(toBig5(shuffleCols([HEADER, row()], REVERSED) + '\r\n'));
  assert.equal(r.ok, true);
  assert.equal(r.rows[0].values.custName, '測試甲螺絲（虛構）');
  assert.ok(r.issues.some((i) => i.code === 'encodingBig5'));
  assert.ok(r.issues.some((i) => i.code === 'headerOrder'));
});

// ---------- 計算規格 v2.2 2-1 的邊界例子 ----------

test('v2.2 邊界：「單價」和「單位成本」兩欄互換、其他 18 欄不動 → H2，數字和原順序完全相同', () => {
  const order = [...COLUMNS.keys()];
  const p = COLUMNS.findIndex((c) => c.label === '單價');
  const q = COLUMNS.findIndex((c) => c.label === '單位成本');
  [order[p], order[q]] = [order[q], order[p]];
  const lines = [HEADER, row(), row({ unitPrice: '3', unitCost: '2.2' })];
  const a = readErpCsv(lines.join('\n'));
  const b = readErpCsv(shuffleCols(lines, order));
  assert.equal(b.meta.headerCase, 'H2');
  assert.deepEqual(b.rows, a.rows);
  assert.equal(b.rows[1].values.unitPrice, 3);
  assert.equal(b.rows[1].values.unitCost, 2.2);
});

test('v2.2 邊界：欄名前後有半形或全形空白 → 正規化後對得上（H1）', () => {
  const r = readErpCsv(HEADER.replace('單價', ' 單價').replace('單位成本', '單位成本　') + '\n' + row());
  assert.equal(r.meta.headerCase, 'H1');
  assert.equal(r.issues.length, 0);
});

test('v2.2 邊界：欄名中間有空白「單 價」→ 視為不同欄名（H4），照欄位順序讀並用規格提示句', () => {
  const r = readErpCsv(HEADER.replace('單價', '單 價') + '\n' + row());
  assert.equal(r.ok, true);
  assert.equal(r.meta.headerCase, 'H4');
  const w = r.issues.find((i) => i.code === 'headerName');
  const c = COLUMNS.findIndex((x) => x.label === '單價') + 1;
  assert.equal(w.found, `第 ${c} 欄應該是「單價」，檔案裡是「單 價」。`);
  assert.equal(w.result, '已照欄位順序讀取。');
  assert.equal(w.suggestion, '請打開檔案確認這一欄的內容就是單價；如果不是，請在 ERP 重新匯出「訂單明細」再上傳。');
  assert.equal(r.rows[0].values.unitPrice, 2.5);
});

test('v2.2 邊界：「單價」出現兩次、「單位成本」沒有 → H4，不猜對應', () => {
  const r = readErpCsv(HEADER.replace('單位成本', '單價') + '\n' + row());
  assert.equal(r.meta.headerCase, 'H4');
  assert.ok(!r.issues.some((i) => i.code === 'headerOrder'));
  assert.equal(r.rows[0].values.unitCost, 1.8); // 照位置讀
});

test('v2.2 H3：欄數不是 20 → 整份不讀，用規格提示句', () => {
  const r = readErpCsv(COLUMNS.slice(0, 18).map((c) => c.label).join(',') + '\n1,2');
  const f = r.issues.find((i) => i.code === 'headerCount');
  assert.equal(r.meta.headerCase, 'H3');
  // v2.3 5-1b 表格的字句
  assert.equal(f.found, '這個檔案有 18 欄，ERP 訂單明細應該有 20 欄。');
  assert.equal(f.cause, '可能匯出的不是「訂單明細」報表。');
  assert.equal(f.result, '這份檔案沒有算進報表。');
  assert.equal(f.suggestion, '請確認匯出的是「訂單明細」，再上傳一次。');
});

test('v2.4：合併提示最多列 5 個欄號 → 互換兩欄位置再改名，不同欄數 3／4／5／6', () => {
  // 第四輪驗收：原本只列 3 個就加「⋯⋯」。規格 2-1：最多列 5 個欄號，其餘用「⋯⋯」
  // 單價、單位成本互換位置（照位置比對 → 這 2 欄不同），再改 1～4 個其他欄名 → 共 3～6 欄不同
  const p = COLUMNS.findIndex((c) => c.label === '單價');
  const q = COLUMNS.findIndex((c) => c.label === '單位成本');
  const order = [...COLUMNS.keys()];
  [order[p], order[q]] = [order[q], order[p]];
  const others = ['業務員', '品名', '單位', '備註'];
  for (const extra of [1, 2, 3, 4]) {
    const labels = order.map((i) => COLUMNS[i].label);
    for (const l of others.slice(0, extra)) labels[labels.indexOf(l)] = `${l}X`;
    const f = row().split(',');
    const r = readErpCsv(labels.join(',') + '\n' + order.map((i) => f[i]).join(','));
    const k = extra + 2;
    const cols = [p, q, ...others.slice(0, extra).map((l) => COLUMNS.findIndex((c) => c.label === l))].map((i) => i + 1).sort((a, b) => a - b);
    const m = r.issues.filter((i) => i.code === 'headerNames');
    assert.equal(m.length, 1, `${k} 欄`);
    assert.equal(m[0].found, k <= 5
      ? `有 ${k} 個欄名和 ERP 訂單明細不同（第 ${cols.join('、')} 欄，點開看明細）。`
      : `有 ${k} 個欄名和 ERP 訂單明細不同（第 ${cols.slice(0, 5).join('、')} 欄⋯⋯，點開看明細）。`, `${k} 欄`);
    assert.equal(m[0].details.length, k);
  }
});

test('v2.4：欄位順序不變、只改 3／4／5／6 個欄名 → 4、5 個全列不加⋯⋯，6 個列前 5 個加⋯⋯', () => {
  const picks = ['業務員', '品名', '單位', '單價', '單位成本', '備註'];
  for (const k of [3, 4, 5, 6]) {
    let header = HEADER;
    for (const l of picks.slice(0, k)) header = header.replace(new RegExp(`(^|,)${l}(,|$)`), `$1${l}X$2`);
    const r = readErpCsv(header + '\n' + row());
    const m = r.issues.filter((i) => i.code === 'headerNames');
    assert.equal(m.length, 1, `${k} 欄`);
    const cols = picks.slice(0, k).map((l) => COLUMNS.findIndex((c) => c.label === l) + 1).sort((a, b) => a - b);
    const expected = k <= 5
      ? `有 ${k} 個欄名和 ERP 訂單明細不同（第 ${cols.join('、')} 欄，點開看明細）。`
      : `有 ${k} 個欄名和 ERP 訂單明細不同（第 ${cols.slice(0, 5).join('、')} 欄⋯⋯，點開看明細）。`;
    assert.equal(m[0].found, expected, `${k} 欄`);
    assert.equal(m[0].details.length, k);
  }
});
