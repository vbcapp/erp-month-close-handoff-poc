// 歷史紀錄 UX 補充規格 v2.6：抽屜與頂列要顯示的文字（結帳月份、日期、分群、預覽、檔名省略）。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  monthTitle, monthTitleWith, recordTitle, dayLabel, timeLabel, middleEllipsis, previewText, groupHistory, currentLabel, UNKNOWN_MONTH,
} from '../src/ui/historyView.js';

const NOW = new Date('2026-12-06T02:00:00Z'); // 台北 2026-12-06 10:00

test('H2 結帳月份：月底寫「某年某月月結」；不是月底加註基準日；讀不出來回傳 null', () => {
  assert.equal(monthTitle('2026-11-30'), '2026 年 11 月月結');
  assert.equal(monthTitle('2026-10-31'), '2026 年 10 月月結');
  assert.equal(monthTitle('2026-09-30'), '2026 年 9 月月結');
  assert.equal(monthTitle('2026-11-15'), '2026 年 11 月月結（基準日 11/15）');
  assert.equal(monthTitle('2028-02-29'), '2028 年 2 月月結');
  assert.equal(monthTitle('2026-02-28'), '2026 年 2 月月結');
  assert.equal(monthTitle('2026-02-27'), '2026 年 2 月月結（基準日 02/27）');
  for (const bad of ['', null, undefined, '2026-02-30', '2026-13-01', '2026/11/30', '11月']) assert.equal(monthTitle(bad), null, String(bad));
  assert.equal(recordTitle('壞掉'), UNKNOWN_MONTH);
  assert.equal(UNKNOWN_MONTH, '月份不明的紀錄');
});

test('H3 日期：台北時間 MM/DD HH:mm；跨日照台北算；不在今年的加年份', () => {
  assert.equal(timeLabel('2026-12-04T07:20:00Z', NOW), '12/04 15:20');
  assert.equal(timeLabel('2026-12-03T16:30:00Z', NOW), '12/04 00:30'); // UTC 還是 3 號，台北已經 4 號
  assert.equal(dayLabel('2026-12-04T07:20:00Z', NOW), '12/04');
  assert.equal(dayLabel('2025-12-31T17:00:00Z', NOW), '01/01'); // 台北已是 2026-01-01 → 今年
  assert.equal(dayLabel('2025-12-31T15:00:00Z', NOW), '2025/12/31');
  assert.equal(timeLabel('2025-06-01T01:05:00Z', NOW), '2025/06/01 09:05');
  assert.equal(timeLabel('不是時間', NOW), '');
});

test('H3 長檔名從中間省略、保留副檔名；短的不動', () => {
  assert.equal(middleEllipsis('ERP訂單明細_11月.csv'), 'ERP訂單明細_11月.csv');
  const long = 'ERP訂單明細_2026年11月_業務部_台北總公司_第二次匯出_最終版.csv';
  const out = middleEllipsis(long);
  assert.equal(Array.from(out).length, 24);
  assert.ok(out.endsWith('.csv'));
  assert.ok(out.includes('…'));
  assert.ok(out.startsWith('ERP訂單明細'));
});

test('H6 貼回還原預覽：前 24 字，換行與連續空白壓成一個空白，超過加「…」；script 只是文字', () => {
  assert.equal(previewText('短的'), '短的');
  assert.equal(previewText('第一行\n\n第二行\t  第三行'), '第一行 第二行 第三行');
  const t = '本月毛利率下降主要因為測試甲（虛構）的出貨單價調降，建議優先追蹤';
  const p = previewText(t);
  assert.equal(Array.from(p).length, 25);
  assert.ok(p.endsWith('…'));
  assert.equal(p.slice(0, -1), Array.from(t).slice(0, 24).join(''));
  assert.equal(previewText('<script>x</script>'), '<script>x</script>'); // 原樣文字，不解析
  assert.equal(previewText('123456789012345678901234'), '123456789012345678901234'); // 剛好 24 字不加
});

const up = (id, uploadedAt, setNo) => ({ id, uploadedAt, setNo });
const SETS = [{ setNo: 1, createdAt: '2026-12-01T01:00:00Z' }, { setNo: 2, createdAt: '2026-12-04T03:00:00Z' }];

test('H4 沒重置過：只有一群、沒有分群標題，照上傳時間新到舊；沒有紀錄就沒有群組', () => {
  const g = groupHistory([up('a', '2026-12-02T00:00:00Z', 1), up('b', '2026-12-03T00:00:00Z', 1)], [SETS[0]], 1, NOW);
  assert.equal(g.length, 1);
  assert.equal(g[0].heading, null);
  assert.deepEqual(g[0].items.map((x) => x.id), ['b', 'a']);
  assert.deepEqual(groupHistory([], [SETS[0]], 1, NOW), []);
});

test('H5 重置後分群：目前這組在最上面「目前代號（MM/DD 起使用）」，舊組「舊代號（MM/DD 已重置）」＋說明；沒紀錄的組不顯示；不出現「第 N 組」', () => {
  const sets = [...SETS, { setNo: 3, createdAt: '2026-12-05T03:00:00Z' }];
  const hist = [up('a', '2026-12-02T00:00:00Z', 1), up('b', '2026-12-03T00:00:00Z', 1), up('c', '2026-12-05T05:00:00Z', 3)];
  const g = groupHistory(hist, sets, 3, NOW);
  assert.equal(g.length, 2); // 第 2 組沒有紀錄（連按兩次重置）不顯示
  assert.equal(g[0].heading.kind, 'current');
  assert.equal(g[0].heading.text, '目前代號（12/05 起使用）');
  assert.deepEqual(g[0].items.map((x) => x.id), ['c']);
  assert.equal(g[1].heading.kind, 'old');
  assert.equal(g[1].heading.text, '舊代號（12/04 已重置）'); // 下一組（第 2 組）的建立時間
  assert.match(g[1].heading.note, /重置前的代號/);
  assert.deepEqual(g[1].items.map((x) => x.id), ['b', 'a']);
  assert.doesNotMatch(JSON.stringify(g.map((x) => x.heading)), /第\s*\d+\s*組|組代號/);
});

test('H5 重置後還沒有新上傳：只有一個舊代號群組；多組舊代號由新到舊', () => {
  const only = groupHistory([up('a', '2026-12-02T00:00:00Z', 1)], SETS, 2, NOW);
  assert.equal(only.length, 1);
  assert.equal(only[0].heading.text, '舊代號（12/04 已重置）');
  const sets = [...SETS, { setNo: 3, createdAt: '2026-12-05T03:00:00Z' }];
  const many = groupHistory([up('a', '2026-12-02T00:00:00Z', 1), up('b', '2026-12-04T05:00:00Z', 2), up('c', '2026-12-05T05:00:00Z', 3)], sets, 3, NOW);
  assert.deepEqual(many.map((x) => x.setNo), [3, 2, 1]);
  assert.equal(many[1].heading.text, '舊代號（12/05 已重置）');
});

test('頂列「目前」：各種狀態的寫法（第 2-2 節）', () => {
  const rec = { persisted: true, deleted: false, uploadedAt: '2026-12-04T07:20:00Z' };
  assert.equal(currentLabel(null, NOW), '目前：還沒有檔案，請先上傳');
  assert.equal(currentLabel({ mode: 'idb', closingDate: '2026-11-30', record: rec }, NOW), '目前：2026 年 11 月月結（12/04 上傳）');
  assert.equal(currentLabel({ mode: 'idb', closingDate: '2026-11-30', record: { persisted: false, message: 'x' } }, NOW), '目前：2026 年 11 月月結（這次沒有保存）');
  assert.equal(currentLabel({ mode: 'idb', closingDate: '2026-11-30', record: { ...rec, deleted: true } }, NOW), '目前：2026 年 11 月月結（已在另一個分頁刪除）');
  assert.equal(currentLabel({ mode: 'memory', closingDate: '2026-11-30', record: { persisted: false } }, NOW), '目前：2026 年 11 月月結（這次不會保存）');
  assert.equal(currentLabel({ mode: 'idb', closingDate: '壞掉', record: rec }, NOW), '目前：12/04 上傳的紀錄');
  assert.equal(currentLabel({ mode: 'idb', closingDate: '2026-10-31', record: rec }, NOW), '目前：2026 年 10 月月結（12/04 上傳）');
});

test('基準日不是月底：頂列與橫幅只用一層括號「（基準日 11/15 · 12/04 上傳）」；月底照舊', () => {
  const rec = { persisted: true, deleted: false, uploadedAt: '2026-12-04T07:20:00Z' };
  assert.equal(currentLabel({ mode: 'idb', closingDate: '2026-11-15', record: rec }, NOW), '目前：2026 年 11 月月結（基準日 11/15 · 12/04 上傳）');
  assert.equal(currentLabel({ mode: 'idb', closingDate: '2026-11-30', record: rec }, NOW), '目前：2026 年 11 月月結（12/04 上傳）');
  assert.equal(currentLabel({ mode: 'memory', closingDate: '2026-11-15', record: { persisted: false } }, NOW), '目前：2026 年 11 月月結（基準日 11/15 · 這次不會保存）');
  assert.equal(currentLabel({ mode: 'idb', closingDate: '2026-11-15', record: { ...rec, deleted: true } }, NOW), '目前：2026 年 11 月月結（基準日 11/15 · 已在另一個分頁刪除）');
  assert.equal(currentLabel({ mode: 'idb', closingDate: '壞掉', record: { persisted: false } }, NOW), '目前：這次上傳的檔案（這次沒有保存）');
  assert.equal(monthTitleWith('2026-08-15', '12/04 上傳'), '2026 年 8 月月結（基準日 08/15 · 12/04 上傳）');
  assert.equal(monthTitleWith('2026-08-31', '12/04 上傳'), '2026 年 8 月月結（12/04 上傳）');
  assert.equal(monthTitleWith('壞掉', '12/04 上傳'), null);
  assert.equal(monthTitle('2026-11-15'), '2026 年 11 月月結（基準日 11/15）'); // 抽屜標題沒有第二段說明，照舊
  for (const s of [currentLabel({ mode: 'idb', closingDate: '2026-11-15', record: rec }, NOW), monthTitleWith('2026-08-15', 'x')]) {
    assert.doesNotMatch(s, /）（/);
  }
});

test('同一天重置兩次：兩個舊代號標題撞在一起時加上時間，分得出來', () => {
  const sets = [{ setNo: 1, createdAt: '2026-12-01T01:00:00Z' }, { setNo: 2, createdAt: '2026-12-04T03:00:00Z' }, { setNo: 3, createdAt: '2026-12-04T06:30:00Z' }];
  const g = groupHistory([up('a', '2026-12-02T00:00:00Z', 1), up('b', '2026-12-04T05:00:00Z', 2)], sets, 3, NOW);
  assert.deepEqual(g.map((x) => x.heading.text), ['舊代號（12/04 14:30 已重置）', '舊代號（12/04 11:00 已重置）']);
});
