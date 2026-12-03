// ============================================================
// 計算用的小工具：日期（一律當日曆日，不帶時區）、四捨五入、數字格式
// ============================================================

const DAY_MS = 86400000;

/** 'YYYY-MM-DD' → 從 1970-01-01 起算的日數（UTC，避免時區差一天） */
export function dayNum(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

/** b − a 的日數 */
export function daysBetween(a, b) {
  return dayNum(b) - dayNum(a);
}

/** 'YYYY-MM-DD' → 'YYYY-MM' */
export function monthOf(iso) {
  return iso.slice(0, 7);
}

/** 該月最後一天 'YYYY-MM-DD' */
export function lastDayOfMonth(isoOrMonth) {
  const [y, m] = isoOrMonth.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** 'YYYY-MM' 加 n 個月 */
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

/** 兩個 'YYYY-MM' 相差幾個月（b − a） */
export function monthDiff(a, b) {
  const [ya, ma] = a.split('-').map(Number);
  const [yb, mb] = b.split('-').map(Number);
  return (yb * 12 + mb) - (ya * 12 + ma);
}

/** from～to（含）每一個日曆月 */
export function monthRange(from, to) {
  const out = [];
  for (let m = from; monthDiff(m, to) >= 0; m = addMonths(m, 1)) out.push(m);
  return out;
}

/** 四捨五入：0.5 進位、負數對稱（−2.5 → −3），計算規格第八節 */
export function roundHalfAway(x, digits = 0) {
  const f = 10 ** digits;
  const v = Math.sign(x) * Math.round(Math.abs(x) * f + 1e-9) / f;
  return Object.is(v, -0) ? 0 : v;
}

/** 金額：四捨五入到元、加千分位 */
export function fmtMoney(x) {
  return roundHalfAway(x, 0).toLocaleString('en-US');
}

/** 一般整數千分位 */
export function fmtInt(x) {
  return Math.round(x).toLocaleString('en-US');
}

/** 單價等小數：最多 4 位，去掉多餘的 0 */
export function fmtPrice(x) {
  return roundHalfAway(x, 4).toLocaleString('en-US', { maximumFractionDigits: 4 });
}

/** 毛利率（比例）→ '12.3%'；null 回傳 null */
export function fmtPct(ratio) {
  if (ratio == null) return null;
  return `${roundHalfAway(ratio * 100, 1).toFixed(1)}%`;
}

/** 百分點變化 → '+1.2' / '−3.4'（畫面用全形減號比較好讀） */
export function fmtPoints(points, minus = '−') {
  const v = roundHalfAway(points, 1);
  if (v === 0) return '0.0';
  return `${v > 0 ? '+' : minus}${Math.abs(v).toFixed(1)}`;
}
