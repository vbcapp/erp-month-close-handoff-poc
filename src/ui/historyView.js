// ============================================================
// 歷史紀錄抽屜要顯示的文字（歷史紀錄 UX 補充規格 v2.6）
// ------------------------------------------------------------
// 這裡只把資料庫讀到的紀錄整理成要顯示的文字，不碰畫面、不寫資料庫，Node 裡也能測。
// 時間一律用台北時間。
// ============================================================

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 台北時間的年、月、日、時、分（字串，月日時分補零） */
export function taipeiParts(date) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d);
  const g = (t) => parts.find((p) => p.type === t).value;
  return { y: g('year'), m: g('month'), d: g('day'), hh: g('hour'), mm: g('minute') };
}

/** MM/DD；不在今年的寫 YYYY/MM/DD（第 3-2、3-3 節） */
export function dayLabel(iso, now = new Date()) {
  const p = taipeiParts(iso);
  if (!p) return '';
  const thisYear = taipeiParts(now)?.y;
  return p.y === thisYear ? `${p.m}/${p.d}` : `${p.y}/${p.m}/${p.d}`;
}

/** MM/DD HH:mm；不在今年的加年份 */
export function timeLabel(iso, now = new Date()) {
  const p = taipeiParts(iso);
  if (!p) return '';
  return `${dayLabel(iso, now)} ${p.hh}:${p.mm}`;
}

/**
 * 結帳月份（第一節）：這筆紀錄目前的結帳基準日所在的月份。
 * 「2026-11-30」→「2026 年 11 月月結」；不是月底就加註「（基準日 11/15）」。
 * 讀不出來（格式不對、不存在的日子）回傳 null，由呼叫端用退路文字。
 */
export function monthTitle(closingDate) {
  const p = monthParts(closingDate);
  if (!p) return null;
  return p.note ? `${p.title}（${p.note}）` : p.title;
}

/** 結帳月份拆成標題與加註：{ title: '2026 年 11 月月結', note: '基準日 11/15' | null }；讀不出來回傳 null */
function monthParts(closingDate) {
  const m = ISO_DAY.exec(String(closingDate ?? ''));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d < 1 || d > last) return null;
  return { title: `${y} 年 ${mo} 月月結`, note: d === last ? null : `基準日 ${m[2]}/${m[3]}` };
}

/**
 * 結帳月份後面再加一段說明（例如「12/04 上傳」），只用一層括號：
 * 月底「2026 年 11 月月結（12/04 上傳）」；不是月底「2026 年 11 月月結（基準日 11/15 · 12/04 上傳）」。
 * 讀不出來回傳 null。
 */
export function monthTitleWith(closingDate, extra) {
  const p = monthParts(closingDate);
  if (!p) return null;
  return `${p.title}（${[p.note, extra].filter(Boolean).join(' · ')}）`;
}

export const UNKNOWN_MONTH = '月份不明的紀錄';

/** 抽屜每筆的標題 */
export function recordTitle(closingDate) {
  return monthTitle(closingDate) ?? UNKNOWN_MONTH;
}

/**
 * 檔名太長從中間省略，保留副檔名（第 3-3 節）。以字（不是位元組）計算。
 */
export function middleEllipsis(name, max = 24) {
  const chars = Array.from(String(name ?? ''));
  if (chars.length <= max) return chars.join('');
  const dot = chars.lastIndexOf('.');
  const ext = dot > 0 && chars.length - dot <= 6 ? chars.slice(dot) : [];
  const keep = max - 1 - ext.length;
  const head = Math.ceil(keep * 0.6);
  const tail = keep - head;
  const stem = chars.slice(0, chars.length - ext.length);
  return [...stem.slice(0, head), '…', ...stem.slice(stem.length - tail), ...ext].join('');
}

/**
 * 貼回還原紀錄的一行預覽（第 3-4 節）：還原後內容的前 24 個字，換行與連續空白壓成一個空白，超過加「…」。
 */
export function previewText(text, limit = 24) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : flat;
}

/** 抽屜每筆紀錄底下最多先列幾筆貼回還原紀錄 */
export const DECISION_PREVIEW_MAX = 3;

/**
 * 依代號組分群（第 3-2 節）。
 * @param {{ id: string, uploadedAt: string, setNo: number }[]} history 上傳紀錄（任何順序）
 * @param {{ setNo: number, createdAt: string }[]} codeSets 所有代號組
 * @param {number} currentSetNo 目前這一組
 * @returns {{ heading: null | { kind: 'current' | 'old', text: string, note: string | null }, setNo: number, items: any[] }[]}
 *   從來沒有重置過（只有一組代號）：只有一群、沒有標題。
 *   重置過：目前這組在最上面，其餘由新到舊；沒有紀錄的組不顯示。群組內照上傳時間由新到舊。
 */
export function groupHistory(history, codeSets, currentSetNo, now = new Date()) {
  const byTime = [...history].sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0));
  const sets = [...(codeSets || [])].sort((a, b) => a.setNo - b.setNo);
  if (sets.length <= 1) return byTime.length ? [{ heading: null, setNo: sets[0]?.setNo ?? currentSetNo, items: byTime }] : [];
  const createdOf = new Map(sets.map((s) => [s.setNo, s.createdAt]));
  const nextOf = (setNo) => sets.find((s) => s.setNo > setNo)?.createdAt ?? null;
  const groups = new Map();
  for (const h of byTime) {
    if (!groups.has(h.setNo)) groups.set(h.setNo, []);
    groups.get(h.setNo).push(h);
  }
  const order = [...groups.keys()].sort((a, b) => (a === currentSetNo ? -1 : b === currentSetNo ? 1 : b - a));
  // 同一天重置兩次以上時，只寫日期會出現兩個一樣的標題：撞到的才加上時間（HH:mm）
  const resetDays = order.filter((n) => n !== currentSetNo).map((n) => dayLabel(nextOf(n) ?? '', now)).filter(Boolean);
  const when = (iso) => {
    const day = dayLabel(iso, now);
    return resetDays.filter((d) => d === day).length > 1 ? timeLabel(iso, now) : day;
  };
  return order.map((setNo) => {
    if (setNo === currentSetNo) {
      const since = createdOf.get(setNo);
      return { setNo, items: groups.get(setNo), heading: { kind: 'current', text: since ? `目前代號（${dayLabel(since, now)} 起使用）` : '目前代號', note: null } };
    }
    const resetAt = nextOf(setNo);
    return {
      setNo,
      items: groups.get(setNo),
      heading: {
        kind: 'old',
        text: resetAt ? `舊代號（${when(resetAt)} 已重置）` : '舊代號',
        note: '這幾筆用的是重置前的代號，和目前的代號對不起來。要貼回這幾筆的 AI 回覆，請打開那一筆再貼。',
      },
    };
  });
}

/**
 * 頂列「目前：…」那一格（第 2-2 節）。
 * @param {{ mode: string, closingDate?: string | null, record?: any } | null} view null＝還沒有打開任何紀錄
 */
export function currentLabel(view, now = new Date()) {
  if (!view) return '目前：還沒有檔案，請先上傳';
  // 結帳月份＋狀態說明，一層括號；月份讀不出來就用退路文字
  const say = (extra, fallback) => `目前：${monthTitleWith(view.closingDate, extra) ?? `${fallback}（${extra}）`}`;
  const rec = view.record;
  if (view.mode === 'memory') return say('這次不會保存', '這次上傳的檔案');
  if (rec?.persisted) {
    if (rec.deleted) return say('已在另一個分頁刪除', '這筆紀錄');
    const day = dayLabel(rec.uploadedAt, now);
    return monthTitle(view.closingDate) ? say(`${day} 上傳`, '') : `目前：${day} 上傳的紀錄`;
  }
  return say('這次沒有保存', '這次上傳的檔案');
}
