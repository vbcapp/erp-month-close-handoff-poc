// 儲存與代號規格 v2.5：IndexedDB 保存、依統編固定代號、重置、刪除、雙分頁交易、退回記憶體、貼回還原紀錄。
// 用 fake-indexeddb 在 Node 裡模擬瀏覽器的 IndexedDB；資料全部是明顯虛構的測試值，只放在記憶體。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { COLUMNS } from '../src/config.js';
import { openStore, DB_NAME, DB_VERSION, isQuotaError } from '../src/store/db.js';
import { saveUploadOrFallback, decisionData, replayDecision, STORE_MESSAGES } from '../src/store/persist.js';
import { createSession, parseFile, isSavable, customersOf, storableHandoff } from '../src/session.js';
import { isValidCode } from '../src/pseudo/codes.js';

const HEADER = COLUMNS.map((c) => c.label).join(',');
const BASE = {
  orderDate: '2026/06/03', orderNo: 'SO0001', custCode: 'C001', custName: '測試甲（虛構）',
  taxId: '01234567', contact: '測試員甲', phone: '0212345678', email: 'a@a.example',
  address: '虛構市1號', salesRep: '業務測試', itemNo: 'M6-020', itemName: '測試螺栓',
  qty: '100', unit: 'PCS', unitPrice: '12.5', unitCost: '8.3', amount: '1250',
  dueDate: '2026/04/30', paidDate: '', note: '',
};
const row = (o = {}) => COLUMNS.map((c) => (c.key in o ? o[c.key] : BASE[c.key])).join(',');
const cust = (taxId, name, n) => row({ taxId, custName: name, orderNo: `SO${n}` });
const csv = (...rows) => new TextEncoder().encode([HEADER, ...rows].join('\n')).buffer;

const FILE_A = csv(cust('01234567', '測試甲（虛構）', 1), cust('22099131', '測試乙（虛構）', 2), cust('11111111', '測試丙（虛構）', 3));
const FILE_B = csv(cust('01234567', '測試甲（虛構）', 4), cust('33333333', '測試丁（虛構）', 5));

async function fresh(opts = {}) {
  const idb = new IDBFactory();
  const r = await openStore({ idb, ...opts });
  assert.equal(r.ok, true);
  return { idb, store: r.store };
}

async function upload(store, bytes, name = 'x.csv') {
  const parsed = parseFile(new Uint8Array(bytes), name);
  assert.equal(isSavable(parsed), true);
  const saved = await saveUploadOrFallback(store, { parsed, fileBytes: bytes, appVersion: 'test' });
  return { parsed, saved };
}
const codeOf = (snap, taxId) => snap.find((c) => c.taxId === taxId).code;

test('第一次打開：建立資料庫與第 1 組代號，什麼紀錄都沒有', async () => {
  const { store } = await fresh();
  assert.equal(store.db.name, DB_NAME);
  assert.equal(store.db.version, DB_VERSION);
  assert.deepEqual([...store.db.objectStoreNames].sort(), ['codeSets', 'codes', 'decisions', 'settings', 'uploads']);
  assert.deepEqual(await store.summary(), { uploads: 0, setNo: 1, currentCodes: 0 });
  assert.deepEqual(await store.listUploads(), []);
});

test('沒有 IndexedDB 或打不開 → 回報不能存（呼叫端退回只放記憶體）', async () => {
  assert.equal((await openStore({ idb: null })).ok, false);
  const broken = { open() { throw new DOMException('blocked', 'SecurityError'); } };
  const r = await openStore({ idb: broken });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'openFailed');
  const hang = { open() { return {}; } }; // 永遠不回應
  assert.equal((await openStore({ idb: hang, timeoutMs: 20 })).ok, false);
});

test('S2／S3：同一統編沿用原代號；新統編拿新代號、不和既有代號重複', async () => {
  const { store } = await fresh();
  const a = (await upload(store, FILE_A)).saved;
  const a2 = (await upload(store, FILE_A)).saved;
  const b = (await upload(store, FILE_B)).saved;
  assert.equal(a.persisted && a2.persisted && b.persisted, true);
  assert.equal(a.codeSnapshot.length, 3);
  for (const c of a.codeSnapshot) {
    assert.ok(isValidCode(c.code));
    assert.equal(codeOf(a2.codeSnapshot, c.taxId), c.code);
  }
  assert.equal(codeOf(b.codeSnapshot, '01234567'), codeOf(a.codeSnapshot, '01234567'));
  const newCode = codeOf(b.codeSnapshot, '33333333');
  assert.ok(!a.codeSnapshot.some((c) => c.code === newCode));
  assert.deepEqual(await store.summary(), { uploads: 3, setNo: 1, currentCodes: 4 });
  // 同一份檔案上傳兩次 → 存兩筆
  assert.equal((await store.listUploads()).length, 3);
});

test('代號快照只有代號、統編、顯示名稱；統編不在代號裡，指派順序和檔案順序無關', async () => {
  const { store } = await fresh();
  const { saved } = await upload(store, FILE_A);
  for (const c of saved.codeSnapshot) {
    assert.deepEqual(Object.keys(c).sort(), ['code', 'displayName', 'taxId']);
    assert.ok(!c.code.includes(c.taxId.slice(0, 4)));
  }
});

test('S1：關掉再開（重新連線）→ 紀錄、原始位元組、代號快照都還在，重新打開報表與交接包相同', async () => {
  const { idb, store } = await fresh();
  const { parsed, saved } = await upload(store, FILE_A, '主檔.csv');
  const s1 = createSession();
  s1.open(parsed, { codeSnapshot: saved.codeSnapshot, closingDate: saved.record.closingDate, record: saved.record });
  const h = s1.generateHandoff(new Date('2026-12-04T07:20:00Z'));
  await store.updateUpload(saved.record.id, (r) => { r.handoffs.push(storableHandoff(h)); });
  store.close();

  const again = await openStore({ idb });
  assert.equal(again.ok, true);
  const latest = await again.store.latestUploadId();
  assert.equal(latest, saved.record.id);
  const rec = await again.store.getUpload(latest);
  assert.equal(rec.fileName, '主檔.csv');
  assert.match(rec.uploadedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.deepEqual(new Uint8Array(rec.fileBytes), new Uint8Array(FILE_A));
  assert.deepEqual(rec.codeSnapshot, saved.codeSnapshot);

  const s2 = createSession();
  s2.open(parseFile(new Uint8Array(rec.fileBytes), rec.fileName), { codeSnapshot: rec.codeSnapshot, closingDate: rec.closingDate, handoffs: rec.handoffs, record: rec });
  const noTime = (r) => ({ ...r, elapsedMs: 0 }); // 計算花的毫秒數每次不同
  assert.deepEqual(noTime(s2.state.report), noTime(s1.state.report));
  assert.deepEqual([...s2.state.codes], [...s1.state.codes]);
  assert.equal(s2.state.handoff.text, h.text); // 不重新產生：產生時間也一樣
  assert.equal(s2.state.handoffStale, false);
  assert.equal(s2.state.check.level, s1.state.check.level);
});

test('S4／S5：重置後新上傳全部換新代號、不重用任何舊代號；舊紀錄快照不動，舊代號只在舊紀錄還原', async () => {
  const { store } = await fresh();
  const old = await upload(store, FILE_A);
  assert.equal(await store.resetCodes(), 2);
  assert.deepEqual(await store.summary(), { uploads: 1, setNo: 2, currentCodes: 0 });
  const neu = await upload(store, FILE_A);
  assert.equal(neu.saved.record.setNo, 2);
  const oldCodes = new Set(old.saved.codeSnapshot.map((c) => c.code));
  for (const c of neu.saved.codeSnapshot) assert.ok(!oldCodes.has(c.code), `${c.code} 重用了舊代號`);
  const all = await store.allCodes();
  assert.equal(new Set(all.map((c) => c.code)).size, all.length);
  assert.deepEqual((await store.getUpload(old.saved.record.id)).codeSnapshot, old.saved.codeSnapshot);

  const sOld = createSession();
  sOld.open(old.parsed, { codeSnapshot: old.saved.codeSnapshot });
  const sNew = createSession();
  sNew.open(neu.parsed, { codeSnapshot: neu.saved.codeSnapshot });
  const oldCode = codeOf(old.saved.codeSnapshot, '01234567');
  const newCode = codeOf(neu.saved.codeSnapshot, '01234567');
  const reply = `${oldCode} 逾期；${newCode} 正常`;
  const rOld = sOld.restore(reply);
  assert.equal(rOld.copyText, '測試甲（虛構） 逾期；' + `${newCode}（查無此代號） 正常`);
  const rNew = sNew.restore(reply);
  assert.equal(rNew.copyText, `${oldCode}（查無此代號） 逾期；測試甲（虛構） 正常`);
});

test('重抽：亂數撞到已發過的代號（同一次、別組都算）就重抽，兩家不會拿到同一個代號', async () => {
  const seq = ['C-2222', 'C-2222', 'C-3333', 'C-2222', 'C-3333', 'C-4444', 'C-5555', 'C-6666', 'C-7777', 'C-8888'];
  let i = 0;
  const { store } = await fresh({ random: () => seq[i++] });
  const a = (await upload(store, FILE_A)).saved; // 3 家：C-2222、（撞）C-3333、（撞、撞）C-4444
  assert.deepEqual(a.codeSnapshot.map((c) => c.code).sort(), ['C-2222', 'C-3333', 'C-4444']);
  await store.resetCodes();
  const b = (await upload(store, FILE_B)).saved; // 新的一組也不能用 C-2222～C-4444
  assert.deepEqual(b.codeSnapshot.map((c) => c.code).sort(), ['C-5555', 'C-6666']);
});

test('S10：兩個分頁（兩條連線）同時上傳、部分統編相同 → 相同統編同一個代號，代號表沒有重複（多做幾次）', async () => {
  for (let round = 0; round < 8; round += 1) {
    const idb = new IDBFactory();
    const t1 = (await openStore({ idb })).store;
    const t2 = (await openStore({ idb })).store;
    const [x, y] = await Promise.all([upload(t1, FILE_A), upload(t2, FILE_B)]);
    assert.equal(codeOf(x.saved.codeSnapshot, '01234567'), codeOf(y.saved.codeSnapshot, '01234567'));
    const all = await t1.allCodes();
    assert.equal(all.length, 4);
    assert.equal(new Set(all.map((c) => c.code)).size, 4);
    assert.equal(new Set(all.map((c) => `${c.setNo}|${c.taxId}`)).size, 4);
    assert.equal((await t2.listUploads()).length, 2);
  }
});

test('S6：貼回還原紀錄；重複內容不存；紀錄被刪除後不存；回看與存下的逐字相同', async () => {
  const { store } = await fresh();
  const { parsed, saved } = await upload(store, FILE_A);
  const s = createSession();
  s.open(parsed, { codeSnapshot: saved.codeSnapshot, record: saved.record });
  const code = codeOf(saved.codeSnapshot, '22099131');
  const save = (text) => store.addDecision(saved.record.id, decisionData(s.state, text, s.restore(text)));

  const r1 = await save(`${code} 請追款 <script>alert(1)</script>`);
  assert.equal(r1.status, 'saved');
  assert.equal(r1.record.restoredText, '測試乙（虛構） 請追款 <script>alert(1)</script>');
  assert.equal(r1.record.restoredCount, 1);
  assert.equal(r1.record.restoredClients, 1);
  assert.equal(r1.record.closingDate, s.state.closingDate);
  assert.equal(r1.record.handoffGeneratedAt, '');
  assert.equal((await save(`${code} 請追款 <script>alert(1)</script>`)).status, 'duplicate');
  const r3 = await save('C-ZZZ9 不知道是誰\n第二行');
  assert.equal(r3.status, 'saved');
  assert.deepEqual(r3.record.unknownCodes, ['C-ZZZ9']);
  assert.equal(r3.record.replyText, 'C-ZZZ9 不知道是誰\n第二行');

  const list = await store.listDecisions(saved.record.id);
  assert.deepEqual(list.map((d) => d.id), [r1.record.id, r3.record.id]);
  for (const d of list) {
    const rp = replayDecision(d, s.state.nameByCode);
    assert.equal(rp.same, true);
    assert.equal(rp.result.copyText, d.restoredText);
  }
  // 快照不同（例如資料被改過）→ 以存下的文字為準
  assert.equal(replayDecision(list[0], new Map()).same, false);
  assert.equal((await store.listUploads())[0].decisions, 2);

  await store.deleteUpload(saved.record.id);
  assert.equal((await save('C-ZZZ9 之後')).status, 'deleted');
});

test('S8：刪除一筆 → 它和它的還原紀錄都消失，其他紀錄不變，代號表不動，之後同統編沿用原代號', async () => {
  const { store } = await fresh();
  const a = await upload(store, FILE_A);
  const b = await upload(store, FILE_B);
  const s = createSession();
  s.open(a.parsed, { codeSnapshot: a.saved.codeSnapshot });
  await store.addDecision(a.saved.record.id, decisionData(s.state, 'x1', s.restore('x1')));
  await store.addDecision(a.saved.record.id, decisionData(s.state, 'x2', s.restore('x2')));
  await store.addDecision(b.saved.record.id, decisionData(s.state, 'y1', s.restore('y1')));
  const before = await store.allCodes();

  assert.deepEqual(await store.deleteUpload(a.saved.record.id), { decisions: 2 });
  assert.equal(await store.getUpload(a.saved.record.id), null);
  assert.equal(await store.hasUpload(a.saved.record.id), false);
  assert.equal(await store.hasUpload(b.saved.record.id), true);
  assert.deepEqual(await store.listDecisions(a.saved.record.id), []);
  assert.equal((await store.listDecisions(b.saved.record.id)).length, 1);
  assert.deepEqual(await store.allCodes(), before);
  assert.equal(await store.updateUpload(a.saved.record.id, () => { throw new Error('不該被呼叫'); }), null);

  const again = await upload(store, FILE_A);
  assert.deepEqual(again.saved.codeSnapshot.map((c) => c.code).sort(), a.saved.codeSnapshot.map((c) => c.code).sort());
  assert.deepEqual(await store.tableCounts(), { settings: 1, codeSets: 1, codes: 4, uploads: 2, decisions: 1 });
});

test('S7：在舊紀錄改基準日 → 代號不變、存下新基準日、舊交接包留著並標過期、新交接包加在最後', async () => {
  const { store } = await fresh();
  const file = csv(row({ orderDate: '2026/08/10' }), row({ orderDate: '2026/09/10', orderNo: 'SO0009' }));
  const { parsed, saved } = await upload(store, file);
  const s = createSession();
  s.open(parsed, { codeSnapshot: saved.codeSnapshot, closingDate: saved.record.closingDate });
  const h1 = s.generateHandoff(new Date('2026-12-04T01:00:00Z'));
  const codesBefore = [...s.state.codes];
  s.setClosingDate('2026-08-31');
  assert.equal(s.state.handoffStale, true);
  assert.deepEqual([...s.state.codes], codesBefore);
  const h2 = s.generateHandoff(new Date('2026-12-04T02:00:00Z'));
  await store.updateUpload(saved.record.id, (r) => { r.closingDate = s.state.closingDate; r.handoffs = s.state.handoffs.map(storableHandoff); });

  const rec = await store.getUpload(saved.record.id);
  assert.equal(rec.closingDate, '2026-08-31');
  assert.deepEqual(rec.handoffs.map((h) => h.text), [h1.text, h2.text]);
  assert.deepEqual(rec.handoffs.map((h) => h.generatedAt), ['2026-12-04T01:00:00.000Z', '2026-12-04T02:00:00.000Z']);
  const s2 = createSession();
  s2.open(parseFile(new Uint8Array(rec.fileBytes)), { codeSnapshot: rec.codeSnapshot, closingDate: rec.closingDate, handoffs: rec.handoffs });
  assert.equal(s2.state.closingDate, '2026-08-31');
  assert.equal(s2.state.handoff.text, h2.text);
  assert.equal(s2.state.handoffStale, false);
  assert.equal(s2.state.handoffs.length, 2);
  // 舊交接包和新的不同（基準日不同），但代號一樣
  assert.notEqual(h1.text, h2.text);
});

test('存檔失敗（空間已滿）→ 這次只放記憶體：已有代號的統編照用，新統編臨時代號不寫入、不和發過的重複', async () => {
  const { store } = await fresh();
  const a = (await upload(store, FILE_A)).saved;
  const full = Object.create(store);
  full.saveUpload = async () => { throw new DOMException('quota', 'QuotaExceededError'); };
  const parsed = parseFile(new Uint8Array(FILE_B));
  const r = await saveUploadOrFallback(full, { parsed, fileBytes: FILE_B, appVersion: 'test' });
  assert.equal(r.persisted, false);
  assert.equal(r.message, STORE_MESSAGES.quota);
  assert.equal(codeOf(r.codeSnapshot, '01234567'), codeOf(a.codeSnapshot, '01234567'));
  const temp = codeOf(r.codeSnapshot, '33333333');
  assert.ok(isValidCode(temp));
  assert.ok(!(await store.allCodes()).some((c) => c.code === temp));
  assert.equal((await store.listUploads()).length, 1);

  const other = Object.create(store);
  other.saveUpload = async () => { throw new Error('寫不進去'); };
  other.readCodes = async () => { throw new Error('也讀不到'); };
  const r2 = await saveUploadOrFallback(other, { parsed, fileBytes: FILE_B, appVersion: 'test' });
  assert.equal(r2.persisted, false);
  assert.equal(r2.message, STORE_MESSAGES.saveFailed);
  assert.equal(r2.codeSnapshot.length, 2);
});

test('空間不足的各種報法都顯示「空間已滿」：請求只回 AbortError、交易才回 QuotaExceededError；或請求一開始就丟錯', async () => {
  const quota = () => new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  const orig = IDBObjectStore.prototype.add;
  const tryWith = async (patched) => {
    const { store } = await fresh();
    await upload(store, FILE_A);
    IDBObjectStore.prototype.add = patched;
    try {
      const parsed = parseFile(new Uint8Array(FILE_B));
      return { store, r: await saveUploadOrFallback(store, { parsed, fileBytes: FILE_B, appVersion: 'test' }) };
    } finally {
      IDBObjectStore.prototype.add = orig;
    }
  };
  // ① 寫入請求送出後交易被放棄：請求本身的錯誤是 AbortError，原因（tx.error）才是空間不足
  const one = await tryWith(function add(value, key) {
    if (this.name !== 'uploads') return orig.call(this, value, key);
    const tx = this.transaction;
    const r = orig.call(this, value, key);
    tx.abort();
    const err = quota();
    Object.defineProperty(tx, 'error', { configurable: true, get: () => err, set: () => {} });
    return r;
  });
  assert.equal(one.r.persisted, false);
  assert.equal(one.r.message, STORE_MESSAGES.quota);
  assert.equal((await one.store.listUploads()).length, 1);
  // ② 寫入請求一開始就丟出空間不足
  const two = await tryWith(function add(value, key) {
    if (this.name === 'uploads') throw quota();
    return orig.call(this, value, key);
  });
  assert.equal(two.r.message, STORE_MESSAGES.quota);
  assert.equal((await two.store.listUploads()).length, 1);
  // 交易被放棄，這次新發的代號也沒有寫進代號表
  assert.equal((await two.store.allCodes()).length, 3);
  // ③ 其他錯誤仍是「沒有保存成功」那句
  const three = await tryWith(function add(value, key) {
    if (this.name === 'uploads') throw new DOMException('壞了', 'UnknownError');
    return orig.call(this, value, key);
  });
  assert.equal(three.r.message, STORE_MESSAGES.saveFailed);
  // 各瀏覽器的報法
  assert.equal(isQuotaError(quota()), true);
  assert.equal(isQuotaError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' }), true);
  assert.equal(isQuotaError({ name: 'UnknownError', message: 'Quota exceeded' }), true);
  assert.equal(isQuotaError({ name: 'AbortError', message: '' }), false);
  assert.equal(isQuotaError(null), false);
});

test('讀不懂或一列都沒算進報表的檔案不存、不發代號', () => {
  assert.equal(isSavable(parseFile(new TextEncoder().encode('a,b,c\n1,2,3'))), false);
  assert.equal(isSavable(parseFile(new TextEncoder().encode(HEADER))), false);
  assert.equal(isSavable(parseFile(new TextEncoder().encode([HEADER, row({ orderDate: '' })].join('\n')))), false);
  assert.deepEqual(customersOf(parseFile(new TextEncoder().encode(HEADER))), []);
});

test('還原只用這筆紀錄的代號快照：別筆紀錄的代號一律查無此代號', () => {
  const pa = parseFile(new Uint8Array(FILE_A));
  const pb = parseFile(new Uint8Array(FILE_B));
  const snapA = customersOf(pa).map((c, i) => ({ ...c, code: ['C-AAAA', 'C-BBBB', 'C-CCCC'][i] }));
  const snapB = customersOf(pb).map((c, i) => ({ ...c, code: ['C-DDDD', 'C-EEEE'][i] }));
  const sa = createSession(); sa.open(pa, { codeSnapshot: snapA });
  const r = sa.restore(`${snapB[1].code}、${snapA[0].code}`);
  assert.deepEqual(r.summary.unknown, [snapB[1].code]);
  assert.equal(r.summary.restored, 1);
});

test('v2.6 抽屜的唯讀查詢：各筆的貼回還原紀錄（舊到新）、代號組建立時間；只讀不寫、資料庫版本仍是 1', async () => {
  let t = Date.parse('2026-12-04T07:00:00Z');
  const { store } = await fresh({ now: () => new Date((t += 60000)) });
  await store.ensureSettings();
  const a = await upload(store, FILE_A, 'a.csv');
  const b = await upload(store, FILE_B, 'b.csv');
  const s = createSession();
  s.open(a.parsed, { codeSnapshot: a.saved.codeSnapshot, record: a.saved.record });
  for (const x of ['x1', 'x2', 'x3', 'x4']) await store.addDecision(a.saved.record.id, decisionData(s.state, x, s.restore(x)));
  const before = await store.tableCounts();

  const m = await store.decisionsByUpload([a.saved.record.id, b.saved.record.id, '不存在']);
  assert.deepEqual(m.get(a.saved.record.id).map((d) => d.replyText), ['x1', 'x2', 'x3', 'x4']);
  assert.deepEqual(m.get(b.saved.record.id), []);
  assert.deepEqual(m.get('不存在'), []);

  let sets = await store.listCodeSets();
  assert.deepEqual(sets.map((x) => x.setNo), [1]);
  await store.resetCodes();
  sets = await store.listCodeSets();
  assert.deepEqual(sets.map((x) => x.setNo), [1, 2]);
  assert.ok(sets[1].createdAt > sets[0].createdAt);
  assert.deepEqual(Object.keys(sets[0]).sort(), ['createdAt', 'setNo']);

  const after = await store.tableCounts();
  assert.deepEqual({ ...after, codeSets: after.codeSets - 1, settings: after.settings }, before); // 只有重置多了一組
  assert.equal(store.db.version, 1);
});
