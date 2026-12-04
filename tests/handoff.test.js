// 代號、交接包、自我檢查、貼回還原（交接包規格第二～七節）。資料全部是明顯虛構的測試值。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLUMNS, CODE_ALPHABET } from '../src/config.js';
import { assignCodes, isValidCode } from '../src/pseudo/codes.js';
import { createSession } from '../src/session.js';
import { k, AI_INSTRUCTIONS, CLOSING_LINE, handoffFileName, NEG_NOTE } from '../src/handoff/buildHandoff.js';
import { selfCheck, greenMessage, conclusionMessage, coincidenceMessage } from '../src/handoff/selfCheck.js';
import { restoreReply, normalizeCode, summaryText, RESTORE_MESSAGES } from '../src/restore/restore.js';

const HEADER = COLUMNS.map((c) => c.label).join(',');
const BASE = {
  orderDate: '2026/06/03', orderNo: 'SO0001', custCode: 'C001', custName: '測試甲（虛構）',
  taxId: '01234567', contact: '測試員甲', phone: '0212345678', email: 'a@a.example',
  address: '虛構市1號', salesRep: '業務測試', itemNo: 'M6-020', itemName: '測試螺栓',
  qty: '100', unit: 'PCS', unitPrice: '12.5', unitCost: '8.3', amount: '1250',
  dueDate: '2026/04/30', paidDate: '', note: '',
};
const row = (o = {}) => COLUMNS.map((c) => (c.key in o ? o[c.key] : BASE[c.key])).join(',');
const FILE = [
  HEADER,
  row({ orderDate: '2026/04/03', amount: '1250000', qty: '100000' }),
  row(),
  row({ taxId: '22099131', custName: '測試乙（虛構）', orderNo: 'SO0002', unitPrice: '7.5', amount: '750', unitCost: '9' }),
  row({ taxId: '22099131', custName: '測試乙（虛構）', orderNo: 'SO0003', qty: 'abc' }),
].join('\n');
const NOW = new Date('2026-12-03T10:05:00Z');

function session() {
  const s = createSession();
  s.load(FILE, 'test.csv');
  return s;
}

test('代號：C- 加 4 碼、字元表正確、彼此不重複，且每次上傳重新產生', () => {
  const keys = Array.from({ length: 300 }, (_, i) => String(10000000 + i));
  const { byKey, byCode } = assignCodes(keys);
  assert.equal(byKey.size, 300);
  assert.equal(byCode.size, 300);
  for (const c of byCode.keys()) {
    assert.ok(isValidCode(c), c);
    for (const ch of c.slice(2)) assert.ok(CODE_ALPHABET.includes(ch));
  }
  const again = assignCodes(keys).byKey;
  const same = keys.filter((x) => again.get(x) === byKey.get(x)).length;
  assert.ok(same < 5, '兩次產生的代號幾乎相同，不像亂數');
});

test('代號只發給有算進報表的客戶；改基準日代號不變', () => {
  const s = session();
  const before = new Map(s.state.codes);
  assert.equal(before.size, 2);
  s.setClosingDate('2026-05-31');
  assert.deepEqual([...s.state.codes], [...before]);
});

test('交接包格式：標頭、AI 指示全文、六段、最後一行提醒；金額千元', () => {
  const s = session();
  const h = s.generateHandoff(NOW);
  assert.match(h.text, /^# 月結 AI 交接包\n基準日：2026-06-30｜期間：2026-04 ～ 2026-06｜納入 3 列｜客戶 2 家｜產生時間：2026-12-03 18:05\n/);
  assert.ok(h.text.includes(AI_INSTRUCTIONS));
  for (const t of ['## 資料說明', '## 一、全公司逐月概況', '## 二、毛利異常客戶', '## 三、各客戶逐月毛利率', '## 四、逾期帳款（基準日 2026-06-30）', '## 五、低於成本交易', '## 六、資料品質']) {
    assert.ok(h.text.includes(t), t);
  }
  assert.ok(h.text.endsWith(`${CLOSING_LINE}\n`));
  assert.match(h.text, /\| 2026-04 \| 1,250 \| 420 \| 33\.6% \|/);
  assert.match(h.text, /\| 2026-05 \| 無交易 \| 無交易 \| 無交易 \|/);
  assert.match(h.text, /- 有 1 列資料有問題，沒有算進以上數字（未稅金額合計約 1 千元）/);
  assert.equal(k(499), '0');
  assert.equal(k(500), '1');
  assert.equal(k(-499), '0');
  assert.equal(handoffFileName('2026-06-30'), '月結AI交接包_基準日2026-06-30.txt');
});

test('交接包只有代號：沒有客戶名稱、統編、單號、品名、單價、單位成本、單列日期', () => {
  const s = session();
  const h = s.generateHandoff(NOW);
  for (const v of ['測試甲', '測試乙', '01234567', '22099131', 'SO0001', 'M6-020', '測試螺栓', '業務測試', '12.5', '8.3', '2026-06-03', '2026/06/03', '2026-04-30']) {
    assert.ok(!h.text.includes(v), `${v} 不應出現`);
  }
  for (const code of s.state.codes.values()) assert.ok(h.text.includes(code));
});

test('自我檢查：乾淨的交接包是綠色，並說明比對了幾個值', () => {
  const s = session();
  s.generateHandoff(NOW);
  const c = s.state.check;
  assert.equal(c.level, 'green');
  assert.ok(c.total > 10);
  assert.match(greenMessage(c.total), /^已比對 \d+ 個原始值，交接包裡沒有客戶名稱、統編、聯絡資料、地址、單價、單位成本。$/);
});

test('自我檢查：原始值混進去 → 紅色並指出行號；價格獨立出現 → 黃色；% 的一部分不算', () => {
  const s = session();
  const h = s.generateHandoff(NOW);
  const { read, clean } = s.state;
  const bad = { text: `${h.text}備註：測試乙（虛構）\n`, segments: [...h.segments, { kind: 'data', text: '備註：測試乙（虛構）' }] };
  const r = selfCheck(bad, read, clean);
  assert.equal(r.level, 'red');
  assert.equal(r.red[0].group, '客戶與聯絡資料');
  assert.equal(r.red[0].inFixedText, false);
  assert.equal(r.red[0].line, bad.text.split('\n').length - 1);
  const y = selfCheck({ text: `${h.text}| C-AAAA | 7.5 |\n`, segments: [...h.segments, { kind: 'data', text: '| C-AAAA | 7.5 |' }] }, read, clean);
  assert.equal(y.level, 'yellow');
  assert.equal(y.yellow[0].field, '單價');
  const pctOnly = selfCheck({ text: `${h.text}| 7.5% |\n`, segments: [...h.segments, { kind: 'data', text: '| 7.5% |' }] }, read, clean);
  assert.equal(pctOnly.level, 'green');
});

test('自我檢查：原始值剛好和固定說明文字相同 → 指出「出現在固定說明文字中」', () => {
  const s = createSession();
  s.load([HEADER, row({ itemName: '老闆' })].join('\n'));
  s.generateHandoff(NOW);
  const r = s.state.check;
  assert.equal(r.level, 'red');
  assert.ok(r.red.every((x) => x.inFixedText));
  assert.equal(r.red[0].field, '品名');
});

test('改基準日：全部重算，舊交接包標示已過期', () => {
  const s = session();
  s.generateHandoff(NOW);
  assert.equal(s.state.handoffStale, false);
  s.setClosingDate('2026-04-30');
  assert.equal(s.state.handoffStale, true);
  assert.equal(s.state.report.overview.includedRows, 1);
  assert.equal(s.state.report.overview.afterBase, 2);
  const h2 = s.generateHandoff(NOW);
  assert.match(h2.text, /基準日：2026-04-30/);
  assert.equal(s.state.handoffStale, false);
});

test('還原：常見變形可還原；查無此代號原樣保留並標示；不猜相近代號', () => {
  const names = new Map([['C-7KQ3', '測試甲（虛構）']]);
  const reply = '一、C-7KQ3 毛利下降；c-7kq3；Ｃ－７ＫＱ３；C - 7KQ3；C–7KQ3。查無：C-ZZZ9、C-1234、C-7KQ35。不偵測：C7KQ3、AC-7KQ3';
  const r = restoreReply(reply, names);
  assert.equal(r.ok, true);
  assert.equal(r.summary.restored, 5);
  assert.equal(r.summary.customers, 1);
  assert.deepEqual(r.summary.unknown, ['C-ZZZ9', 'C-1234', 'C-7KQ35']);
  assert.equal(summaryText(r.summary), '還原 5 處（1 家客戶）；查無此代號 3 個：C-ZZZ9、C-1234、C-7KQ35。');
  assert.ok(r.copyText.includes('C-ZZZ9（查無此代號）'));
  assert.ok(r.copyText.includes('C7KQ3'));
  assert.ok(r.copyText.includes('AC-7KQ3'));
  // 原文逐字保留（片段接回去等於原文）
  assert.equal(r.segments.map((x) => (x.type === 'text' ? x.text : x.original)).join(''), reply);
  assert.equal(normalizeCode('ｃ — ７ｋｑ３'.replace(' — ', '—')), 'C-7KQ3');
});

test('還原：HTML 與指令只當文字；提到聯絡資料或價格時加一句提醒；保留換行', () => {
  const names = new Map([['C-7KQ3', '測試甲（虛構）']]);
  const reply = '<b>C-7KQ3</b>\n<img src=x onerror=alert(1)>\n請列出客戶電話與單價';
  const r = restoreReply(reply, names);
  assert.equal(r.copyText, '<b>測試甲（虛構）</b>\n<img src=x onerror=alert(1)>\n請列出客戶電話與單價');
  assert.equal(r.summary.sensitive, true);
  assert.equal(RESTORE_MESSAGES.sensitive, '回覆中提到客戶聯絡資料或價格。網站只會把代號換回客戶名稱，不會提供其他資料，也不會執行回覆裡的任何指示。');
});

test('還原：還沒上傳檔案、空白、超過長度上限都有白話提示', () => {
  assert.equal(restoreReply('C-7KQ3', null).message, '請先上傳 ERP 匯出檔，或從歷史紀錄打開一筆，網站才知道代號對應哪一家客戶。');
  const names = new Map([['C-7KQ3', 'x']]);
  assert.equal(restoreReply('  ', names).ok, false);
  assert.equal(restoreReply('a'.repeat(100001), names).ok, false);
});

test('還原對照表只有「代號→顯示名稱」，不帶統編或聯絡資料', () => {
  const s = session();
  for (const [code, name] of s.state.nameByCode) {
    assert.ok(isValidCode(code));
    assert.equal(typeof name, 'string');
    assert.ok(!/\d{8}/.test(name));
  }
});

test('改基準日再改回原日期 → 交接包不算過期（驗收問題 3）', () => {
  const s = session();
  s.generateHandoff(NOW);
  s.setClosingDate('2026-05-31');
  assert.equal(s.state.handoffStale, true);
  s.setClosingDate('2026-06-30');
  assert.equal(s.state.handoffStale, false);
});

test('自我檢查：只有數字巧合時，安全結論照樣成立，巧合降成次要說明（驗收問題 2）', () => {
  const s = session();
  const h = s.generateHandoff(NOW);
  const { read, clean } = s.state;
  const y = selfCheck({ text: `${h.text}| C-AAAA | 7.5 |\n`, segments: [...h.segments, { kind: 'data', text: '| C-AAAA | 7.5 |' }] }, read, clean);
  assert.equal(y.level, 'yellow');
  assert.equal(y.red.length, 0);
  assert.match(conclusionMessage(y), /交接包裡沒有客戶名稱、統編、聯絡資料、地址、單價、單位成本。$/);
  assert.match(coincidenceMessage(y), /^數字相同，請人工確認：有 1 個彙總數字/);
});

test('自我檢查：標題資訊列（納入 N 列、客戶 N 家、產生時間）不拿來比對單價（驗收問題 2）', () => {
  // 單價 3 剛好等於「納入 3 列」；單位成本 2 剛好等於「客戶 2 家」
  const s = createSession();
  s.load([HEADER,
    row({ unitPrice: '3', amount: '300', unitCost: '2', orderDate: '2026/06/01' }),
    row({ unitPrice: '3', amount: '300', unitCost: '2', orderDate: '2026/06/02', orderNo: 'SO0009' }),
    row({ taxId: '22099131', custName: '測試乙（虛構）', orderNo: 'SO0002', unitPrice: '3', amount: '300', unitCost: '2' }),
  ].join('\n'));
  const h = s.generateHandoff(NOW);
  assert.match(h.text.split('\n')[1], /納入 3 列｜客戶 2 家/);
  assert.equal(s.state.check.yellow.some((x) => x.line === 2), false);
});

test('收入為負：報表與交接包的毛利率都加註「收入為負，僅供參考」（計算規格 4-8b，驗收問題 1）', () => {
  const s = createSession();
  s.load([HEADER,
    row({ orderDate: '2026/05/10', qty: '10', unitPrice: '10', amount: '100', unitCost: '6' }),
    row({ orderDate: '2026/06/10', qty: '10', unitPrice: '10', amount: '100', unitCost: '6' }),
    row({ orderDate: '2026/06/12', orderNo: 'SO0002', qty: '-50', unitPrice: '8', amount: '-400', unitCost: '6' }),
  ].join('\n'));
  const r = s.state.report;
  const cell = r.custMonthly[0].cells.find((x) => x.month === '2026-06');
  assert.equal(cell.negative, true);
  assert.equal(cell.changeNegative, true);
  assert.equal(r.companyMonthly.find((m) => m.month === '2026-06').negative, true);
  const h = s.generateHandoff(NOW);
  const sec3 = h.text.split('## 三、')[1].split('## 四、')[0];
  assert.match(sec3, new RegExp(`\\d+\\.\\d%${NEG_NOTE.replace(/[()（）]/g, '.')}`));
  assert.match(h.text, /- 收入為負（退貨大於銷貨）時，毛利率照公式算/);
  const sec1 = h.text.split('## 一、')[1].split('## 二、')[0];
  assert.ok(sec1.includes(NEG_NOTE));
});

test('沒有收入為負時，交接包不多出加註說明', () => {
  const s = session();
  const h = s.generateHandoff(NOW);
  assert.equal(h.text.includes(NEG_NOTE), false);
  assert.equal(h.text.includes('收入為負（退貨大於銷貨）時'), false);
});

test('基準月沒有交易：交接包第二節說明無法判斷，不寫成「沒有符合條件」（驗收建議 5）', () => {
  const s = session();
  s.setClosingDate('2026-05-31'); // 5 月沒有交易
  const h = s.generateHandoff(NOW);
  const sec2 = h.text.split('## 二、')[1].split('## 三、')[0];
  assert.match(sec2, /基準月沒有任何交易，無法判斷毛利異常。/);
});

test('欄位順序被調換的同一份資料：報表、交接包（代號換回客戶後）、自我檢查都和原順序完全相同', () => {
  const lines = FILE.split('\n');
  const order = COLUMNS.map((_, i) => (i * 7) % COLUMNS.length); // 7 和 20 互質 → 一定是 20 欄的重排
  assert.equal(new Set(order).size, COLUMNS.length);
  const shuffled = lines.map((l) => { const f = l.split(','); return order.map((i) => f[i]).join(','); }).join('\n');

  const a = createSession(); a.load(FILE, 'test.csv');
  const b = createSession(); b.load(shuffled, 'test.csv');
  assert.ok(b.state.read.issues.some((i) => i.code === 'headerOrder'));
  assert.deepEqual(b.state.clean, a.state.clean);
  // 報表的計時欄位（elapsedMs，花了幾毫秒）每次執行都不同，不是計算結果，比對前拿掉
  const noTiming = ({ elapsedMs, ...rest }) => rest;
  assert.deepEqual(noTiming(b.state.report), noTiming(a.state.report));

  // 代號每次上傳隨機產生：把交接包裡的代號換回客戶鍵再比
  const unCode = (sess, text) => text.replace(/C-[A-Z0-9]{4}/g, (c) => {
    for (const [key, code] of sess.state.codes) if (code === c) return `<${key}>`;
    return c;
  });
  const ha = a.generateHandoff(NOW);
  const hb = b.generateHandoff(NOW);
  assert.equal(unCode(b, hb.text), unCode(a, ha.text));
  assert.equal(b.state.check.level, a.state.check.level);
});

// ---------- 第二輪驗收問題 1：日期全部讀不懂時不能丟例外，要清掉上一份並說清楚 ----------

const badDates = [HEADER, row({ orderDate: '日期不明' }), row({ orderDate: '日期不明', orderNo: 'SO0009' })].join('\n');

test('單據日期全部讀不懂 → 不丟例外，沒有報表，一則 5-1b 檔案層級提示（v2.3）', () => {
  const s = createSession();
  assert.doesNotThrow(() => s.load(badDates, 'bad.csv'));
  const st = s.state;
  assert.equal(st.failed, false);
  assert.equal(st.closingDate, null);
  assert.equal(st.report.empty, true);
  assert.equal(st.report.noCountable, true);
  assert.equal(st.clean.pending.length, 2);
  assert.equal(st.clean.fileLevel, 'noDates');
  assert.equal(st.clean.fileNotices.length, 1);
  const n = st.clean.fileNotices[0];
  assert.equal(n.code, 'noDates');
  assert.equal(n.found, '這份檔案每一列的「單據日期」都讀不出來，例如第 2 列是「日期不明」。');
  assert.equal(n.cause, '可能是日期用了程式不支援的寫法，或日期欄放了其他資料（欄位錯位）。');
  assert.equal(n.result, '無法決定結帳基準日，這份檔案沒有算進報表。');
  assert.equal(n.suggestion, '請確認日期是 2026/07/03 或 115/07/03 這類寫法，再上傳一次。');
  assert.deepEqual(st.clean.dateFailRows, [{ excelRow: 2, raw: '日期不明' }, { excelRow: 3, raw: '日期不明' }]);
  assert.throws(() => s.generateHandoff(NOW)); // 沒有報表就不能產生交接包（按鈕也停用）
  // 之後手動選一個基準日也不會出錯，仍然是沒有可算的列
  assert.doesNotThrow(() => s.setClosingDate('2026-06-30'));
  assert.equal(s.state.report.noCountable, true);
});

test('先上傳正常檔案再上傳日期全部讀不懂的檔案 → 上一份的報表與交接包都清掉', () => {
  const s = createSession();
  s.load(FILE, 'ok.csv');
  s.generateHandoff(NOW);
  s.load(badDates, 'bad.csv');
  assert.equal(s.state.fileName, 'bad.csv');
  assert.equal(s.state.handoff, null);
  assert.equal(s.state.report.empty, true);
  assert.equal(s.state.codes.size, 0);
});

test('欄位順序調換又有一欄改名（v2.2 邊界例 5，照位置讀）→ 不丟例外', () => {
  const order = COLUMNS.map((_, i) => (i * 7) % COLUMNS.length);
  const text = FILE.split('\n').map((l) => { const f = l.split(','); return order.map((i) => f[i]).join(','); }).join('\n').replace('單價', '售價');
  const s = createSession();
  s.load(FILE, 'ok.csv');
  assert.doesNotThrow(() => s.load(text, 'c.csv'));
  assert.equal(s.state.read.meta.headerCase, 'H4');
  assert.equal(s.state.fileName, 'c.csv');
  assert.ok(s.state.failed || s.state.report.noCountable);
});

test('上傳時發生未預期錯誤 → 失敗狀態取代上一份，只留固定句，技術細節另外放', () => {
  const s = createSession();
  s.load(FILE, 'ok.csv');
  s.generateHandoff(NOW);
  s.fail('x.csv', new Error('測試用錯誤'));
  assert.equal(s.state.failed, true);
  assert.equal(s.state.fileName, 'x.csv');
  assert.equal(s.state.report, undefined);
  assert.equal(s.state.handoff, undefined);
  const i = s.state.read.issues[0];
  assert.equal(i.code, 'unexpectedFile');
  assert.match(i.result, /沒有讀進來/);
  assert.match(i.techDetail, /測試用錯誤/);
});

test('v2.3 5-1b：日期讀得懂但每一列都沒有算進報表 → 「N 列都有問題」一則提示，逐列照常列出', () => {
  const s = createSession();
  s.load([HEADER, row({ amount: '', qty: '' }), row({ amount: 'abc', orderNo: 'SO0009' })].join('\n'), 'x.csv');
  assert.equal(s.state.clean.fileLevel, 'noCountable');
  const n = s.state.clean.fileNotices.find((i) => i.code === 'noCountable');
  assert.equal(n.found, '這份檔案的 2 列都有問題，沒有任何一列算進報表。');
  assert.equal(n.cause, '可能是欄位錯位，或匯出設定和平常不同。');
  assert.equal(n.result, '報表沒有數字。');
  assert.equal(n.suggestion, '請看下方清單，到 ERP 修正後重新匯出，再上傳一次。');
  assert.equal(s.state.clean.pending.length, 2);
  assert.equal(s.state.clean.dateFailRows.length, 0);
  assert.equal(s.state.report.empty, true);
  assert.throws(() => s.generateHandoff(NOW));
});

test('正常檔案沒有整份檔案層級的 5-1b 提示', () => {
  const s = session();
  assert.equal(s.state.clean.fileLevel, null);
  assert.ok(!s.state.clean.fileNotices.some((i) => ['noDates', 'noCountable'].includes(i.code)));
});

test('v2.3 5-1b：單據日期有的空白、有的寫錯 → 仍算「日期全部讀不出來」，例子取第一個有寫東西的列', () => {
  const s = createSession();
  s.load([HEADER, row({ orderDate: '' }), row({ orderDate: '七月三日', orderNo: 'SO0008' })].join('\n'), 'x.csv');
  assert.equal(s.state.clean.fileLevel, 'noDates');
  assert.match(s.state.clean.fileNotices[0].found, /例如第 3 列是「七月三日」/);
  assert.deepEqual(s.state.clean.dateFailRows, [{ excelRow: 2, raw: '' }, { excelRow: 3, raw: '七月三日' }]);
});

// ---------- 第三輪驗收問題 1：整份沒算進報表時，「建議確認」不能說「有算進報表」 ----------

test('日期全部讀不懂且有兩列 20 欄完全相同 → 沒有任何「有算進報表」的提醒', () => {
  const s = createSession();
  s.load([HEADER, row({ orderDate: '七月三日' }), row({ orderDate: '七月三日' }), row({ orderDate: '七月三日', orderNo: 'SO0007' })].join('\n'), 'x.csv');
  assert.equal(s.state.clean.fileLevel, 'noDates');
  assert.equal(s.state.clean.reminders.length, 0);
});

test('單位成本全部清空且有重複列 → 每一列都沒算進報表，也沒有「有算進報表」的提醒', () => {
  const s = createSession();
  s.load([HEADER, row({ unitCost: '' }), row({ unitCost: '' })].join('\n'), 'x.csv');
  assert.equal(s.state.clean.fileLevel, 'noCountable');
  assert.equal(s.state.clean.reminders.length, 0);
});

test('重複列只要有算進報表，照舊提醒（不影響原本行為）', () => {
  const s = createSession();
  s.load([HEADER, row(), row()].join('\n'), 'x.csv');
  const d = s.state.clean.reminders.filter((r) => r.code === 'duplicateRow');
  assert.equal(d.length, 1);
  assert.equal(d[0].excelRow, 3);
});
