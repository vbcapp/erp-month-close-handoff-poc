// ============================================================
// 交接包自我檢查：把交接包全文和這次上傳的原始值逐一比對
// ------------------------------------------------------------
// 依據：交接包規格第六節。
//   紅色：客戶與聯絡資料、交易明細的原始值出現在交接包裡
//   黃色：單價、單位成本、回推單價在資料片段「獨立出現」且數值相同（可能只是巧合）；
//         固定說明文字裡的數字（例如指示裡的「75 天」）是寫死的，不算，只附註
//   綠色：都沒有
// - 文字值長度至少 2 個字
// - 若出現在固定說明文字中要指出來，讓人判斷
// - 結果只回報「位置、類別、欄位」，不把原始值放進結果物件以外的地方
//   （技術資訊區只顯示各類比對了幾個值）
// ============================================================

import { COLUMNS } from '../config.js';

const LABEL = Object.fromEntries(COLUMNS.map((c) => [c.key, c.label]));

export const CHECK_GROUPS = [
  { id: 'customer', label: '客戶與聯絡資料', keys: ['custName', 'taxId', 'custCode', 'contact', 'phone', 'email', 'address'] },
  { id: 'detail', label: '交易明細', keys: ['orderNo', 'itemNo', 'itemName', 'salesRep', 'note'] },
];
export const PRICE_GROUP = { id: 'price', label: '價格', keys: ['unitPrice', 'unitCost'] };

const MIN_TEXT_LEN = 2;

/** 交接包裡「獨立出現」的數字：前後不是英數字、小數點、連字號，後面不是 %（排除月份、代號、% 數字的一部分） */
const NUM_RE = /(?<![\p{L}\p{N}.\-])-?\d{1,3}(?:,\d{3})+(?:\.\d+)?(?![\p{L}\p{N}.%\-])|(?<![\p{L}\p{N}.,\-])-?\d+(?:\.\d+)?(?![\p{L}\p{N}.,%\-])/gu;

function lineIndexer(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === '\n') starts.push(i + 1);
  return (pos) => {
    let lo = 0; let hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo + 1;
  };
}

function rangesWhere(segments, pick) {
  const ranges = [];
  let pos = 0;
  for (const s of segments) {
    if (pick(s)) ranges.push([pos, pos + s.text.length]);
    pos += s.text.length + 1;
  }
  return (at) => ranges.some(([a, b]) => at >= a && at < b);
}

function allIndexes(hay, needle) {
  const out = [];
  let i = hay.indexOf(needle);
  while (i !== -1) { out.push(i); i = hay.indexOf(needle, i + 1); }
  return out;
}

/**
 * @param {{ text: string, segments: {kind:string,text:string}[] }} handoff
 * @param {{ rows: any[] }} read   readErpCsv 的結果（含待處理列，全部原始值都比）
 * @param {{ records: any[] }} clean  取回推單價
 */
export function selfCheck(handoff, read, clean) {
  const { text, segments } = handoff;
  const lineOf = lineIndexer(text);
  const inFixed = rangesWhere(segments, (s) => s.kind === 'fixed');
  // 只有日期、列數、家數的資料行（例如第 2 行標題資訊）不會含價格，不拿來比對單價
  const inNoPrice = rangesWhere(segments, (s) => s.noPrice);
  const red = [];
  const yellow = [];
  const notes = []; // 固定說明文字裡的數字剛好等於某個價格：不是這次的資料，只附註
  const counts = {};

  // ---------- 文字值（紅色） ----------
  for (const g of CHECK_GROUPS) {
    const values = new Map(); // value → key
    for (const r of read.rows) {
      for (const key of g.keys) {
        const v = String(r.raw?.[key] ?? '').trim();
        if (v.length >= MIN_TEXT_LEN && !values.has(v)) values.set(v, key);
        const nv = r.values?.[key];
        if (typeof nv === 'string' && nv.length >= MIN_TEXT_LEN && !values.has(nv)) values.set(nv, key);
      }
    }
    counts[g.id] = values.size;
    for (const [v, key] of values) {
      for (const at of allIndexes(text, v)) {
        red.push({ group: g.label, field: LABEL[key], line: lineOf(at), inFixedText: inFixed(at) });
      }
    }
  }

  // ---------- 價格（黃色） ----------
  const prices = new Map(); // number → key
  for (const r of read.rows) {
    for (const key of PRICE_GROUP.keys) {
      const v = r.values?.[key];
      if (typeof v === 'number' && Number.isFinite(v) && v !== 0 && !prices.has(v)) prices.set(v, key);
    }
  }
  for (const rec of clean.records) {
    if (rec.priceBackfilled && Number.isFinite(rec.unitPriceUsed) && rec.unitPriceUsed !== 0 && !prices.has(rec.unitPriceUsed)) {
      prices.set(rec.unitPriceUsed, 'backfilled');
    }
  }
  counts.price = prices.size;
  for (const m of text.matchAll(NUM_RE)) {
    if (inNoPrice(m.index)) continue;
    const n = Number(m[0].replace(/,/g, ''));
    if (prices.has(n)) {
      const key = prices.get(n);
      const hit = { group: PRICE_GROUP.label, field: key === 'backfilled' ? '回推單價' : LABEL[key], line: lineOf(m.index), inFixedText: inFixed(m.index) };
      (hit.inFixedText ? notes : yellow).push(hit);
    }
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const level = red.length ? 'red' : yellow.length ? 'yellow' : 'green';
  return { level, red, yellow, notes, counts, total };
}

/**
 * 文字類檢查（客戶與聯絡資料、交易明細）都沒找到 → 安全結論一定要顯示（POC範圍 第 37、88 行）。
 * 價格只有「數字剛好相同」時，降成次要說明，不蓋掉這句結論。
 */
export function conclusionMessage(check) {
  return greenMessage(check.total);
}

/** 數字巧合的次要說明（交接包規格第六節的黃色「數字相同，請人工確認」，降級顯示） */
export function coincidenceMessage(check) {
  const lines = [...new Set(check.yellow.map((y) => y.line))];
  const shown = lines.slice(0, 12).join('、');
  const more = lines.length > 12 ? ` 等 ${lines.length} 行` : ' 行';
  return `數字相同，請人工確認：有 ${check.yellow.length} 個彙總數字剛好和某個單價或單位成本的數值相同（第 ${shown}${more}）。交接包裡沒有單價、單位成本欄位，這些是網站算出來的千元金額或筆數，多半只是剛好相同。`;
}

/** 綠色時的固定句 */
export function greenMessage(total) {
  return `已比對 ${total.toLocaleString('en-US')} 個原始值，交接包裡沒有客戶名稱、統編、聯絡資料、地址、單價、單位成本。`;
}
