// ============================================================
// AI 交接包：只有代號和彙總指標，加上給 AI 的固定指示
// ------------------------------------------------------------
// 依據：交接包規格第二～五節。
// - 只產生一次字串；畫面、一鍵複製、下載都用同一個字串（三者逐字相同）
// - 內容由「片段」組成：fixed＝固定說明文字，data＝這次算出來的數字與代號。
//   自我檢查用片段判斷「出現在固定說明文字中」；外流檢查只看 data 片段。
// - 不出現：任何單列的數量、單價、單位成本、未稅金額、日期（只到月份）、
//   客戶名稱、統編、聯絡資料、讀檔與資料問題的提示內容。
// - 與畫面主題無關：主題只換外觀，這裡不讀任何主題設定。
// ============================================================

import { HANDOFF_AMOUNT_UNIT, MARGIN_ALERT, OVERDUE_BUCKETS } from '../config.js';
import { roundHalfAway } from '../calc/util.js';

/** 第四節全文（固定，改字請改這裡） */
export const AI_INSTRUCTIONS = `你是一家台灣螺絲五金零件製造商的月結分析助理。下面是這個月的月結數據，請根據這些數據，寫一份給老闆看的月結摘要和下一步建議。

【規則】
1. 客戶一律用代號表示，格式是 C- 加 4 碼（例如 C-7KQ3）。請原樣寫出代號：不要加空格、不要改寫、不要自己編新的代號，也不要猜測代號是哪一家公司。
2. 所有數字都已經由公司內部的系統算好。請直接引用，不要重新計算、加總、換算或推估新的數字。如果你覺得數字之間有矛盾，請指出來，不要自己修正。
3. 這份資料刻意不含客戶名稱、聯絡方式、地址、單價和成本，請不要要求提供這些原始資料。如果你需要更多資訊才能判斷，請在「五、需要補充的資訊」說明需要哪一類彙總數據。
4. 措辭保持中性：描述數字呈現的狀況，不臆測原因，不評價客戶或業務人員。例如寫「帳款已逾期 75 天，建議確認付款安排」，不要寫「客戶故意拖款」。
5. 請使用繁體中文（台灣用語），而且只用下面的【回覆格式】，不要增加其他段落。

【回覆格式】
一、本月重點（3～5 點，每點一句話）
二、需要優先關注的客戶（最多 5 家，每行一家：代號｜狀況｜建議下一步）
三、逾期帳款跟進（每行一家：代號｜逾期金額（千元）｜最長逾期天數｜建議動作）
四、低於成本的交易（每行一家：代號｜月份｜建議檢查方向）
五、需要補充的資訊（這份資料看不出來、需要經理補充的事；沒有就寫「無」）`;

export const CLOSING_LINE = '請依照最前面的【回覆格式】回覆。';

// ---------- 數字格式（交接包專用：千元、% 一位、百分點一位） ----------

/** 金額 → 千元整數加千分位；不到 500 元寫 0 */
export function k(amount) {
  return roundHalfAway(amount / HANDOFF_AMOUNT_UNIT, 0).toLocaleString('en-US');
}
function pct(ratio) {
  if (ratio == null) return '不適用';
  return `${roundHalfAway(ratio * 100, 1).toFixed(1)}%`;
}
/** 4-8b：收入為負（退貨大於銷貨）時毛利率照公式算，加註僅供參考 */
export const NEG_NOTE = '（收入為負，僅供參考）';
const neg = (text, isNeg) => (isNeg ? `${text}${NEG_NOTE}` : text);
function pts(points) {
  if (points == null) return '—';
  const v = roundHalfAway(points, 1);
  return `${v.toFixed(1)} 個百分點`;
}
const monthNum = (m) => Number(m.slice(5, 7));

/** 台北時間 'YYYY-MM-DD HH:mm' */
export function taipeiStamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const g = (t) => parts.find((p) => p.type === t).value;
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}`;
}

/**
 * @param {object} args
 * @param {ReturnType<import('../calc/report.js').buildReport>} args.report
 * @param {ReturnType<import('../calc/clean.js').cleanRows>} args.clean
 * @param {Map<string,string>} args.codes 統編 → 代號
 * @param {Date} [args.now]
 * @returns {{ text: string, segments: {kind:'fixed'|'data', text:string}[], closingDate: string, stats: object }}
 */
export function buildHandoff({ report, clean, codes, now = new Date() }) {
  if (!report || report.empty) throw new Error('沒有可產生交接包的報表');
  const segs = [];
  const fixed = (t) => segs.push({ kind: 'fixed', text: t });
  const data = (t) => segs.push({ kind: 'data', text: t });
  // 只有日期、列數、家數的資料行：不會含價格，自我檢查不拿來比對單價（避免「納入 400 列」被當成單價 400）
  const meta = (t) => segs.push({ kind: 'data', text: t, noPrice: true });
  const code = (key) => {
    const c = codes.get(key);
    if (!c) throw new Error('有客戶沒有代號');
    return c;
  };
  const row = (cells) => data(`| ${cells.join(' | ')} |`);
  const head = (cells) => { fixed(`| ${cells.join(' | ')} |`); fixed(`|${cells.map(() => '---').join('|')}|`); };
  const ov = report.overview;

  // ---------- 標頭 ----------
  fixed('# 月結 AI 交接包');
  meta(`基準日：${report.closingDate}｜期間：${report.months[0]} ～ ${report.baseMonth}｜納入 ${ov.includedRows} 列｜客戶 ${ov.customers} 家｜產生時間：${taipeiStamp(now)}`);
  fixed('');
  fixed(AI_INSTRUCTIONS);
  fixed('');

  // ---------- 資料說明 ----------
  fixed('## 資料說明');
  fixed('- 金額單位：新台幣千元，未稅，四捨五入取整');
  fixed('- 毛利率＝（收入－成本）÷收入；收入為零寫「不適用」；該月沒有交易寫「無交易」');
  const anyNegative = report.companyMonthly.some((m) => m.negative) || report.custMonthly.some((c) => c.cells.some((x) => x.negative));
  if (anyNegative) fixed(`- 收入為負（退貨大於銷貨）時，毛利率照公式算，表格裡會加註「${NEG_NOTE.slice(1, -1)}」`);
  meta(`- 基準月：${report.baseMonth}；比較期：${report.compMonths[0]}～${report.compMonths[report.compMonths.length - 1]}`);
  fixed(`- 毛利異常：基準月毛利率比比較期低 ${MARGIN_ALERT.dropPoints} 個百分點以上，或基準月毛利率低於 ${MARGIN_ALERT.lowMarginPct}%`);
  fixed('- 逾期：到基準日仍未收款，且帳款到期日早於基準日');
  fixed('');

  // ---------- 一、全公司逐月概況 ----------
  fixed('## 一、全公司逐月概況');
  head(['月份', '收入（千元）', '毛利（千元）', '毛利率']);
  for (const m of report.companyMonthly) {
    row([m.month, m.rows ? k(m.revenue) : '無交易', m.rows ? k(m.profit) : '無交易', m.rows ? neg(pct(m.margin), m.negative) : '無交易']);
  }
  fixed('');

  // ---------- 二、毛利異常客戶 ----------
  fixed('## 二、毛利異常客戶');
  const baseRow = report.companyMonthly.find((m) => m.month === report.baseMonth);
  if (!baseRow || baseRow.rows === 0) {
    fixed('基準月沒有任何交易，無法判斷毛利異常。');
  } else if (report.marginAlerts.length === 0) {
    fixed('本期沒有符合條件的客戶。');
  } else {
    head(['代號', '基準月收入（千元）', '基準月毛利率', '比較期毛利率', '變化', '符合條件']);
    for (const a of report.marginAlerts) {
      const rule = [a.ruleA && '掉幅', a.ruleB && '偏低'].filter(Boolean).join('、');
      row([code(a.key), k(a.baseRevenue), neg(pct(a.baseMargin), a.baseNegative), a.compMargin == null ? '無比較資料' : neg(pct(a.compMargin), a.compNegative), neg(pts(a.change), a.change != null && (a.baseNegative || a.compNegative)), rule]);
    }
  }
  fixed('');

  // ---------- 三、各客戶逐月毛利率 ----------
  fixed('## 三、各客戶逐月毛利率');
  const bm = report.baseMonth;
  const prevLabel = `${monthNum(bm)} 月較 ${monthNum(bm) === 1 ? 12 : monthNum(bm) - 1} 月`;
  head(['代號', '期間收入（千元）', ...report.months, prevLabel]);
  for (const c of report.custMonthly) {
    const cells = c.cells.map((x) => (x.state === 'none' ? '無交易' : x.state === 'na' ? '不適用' : neg(pct(x.margin), x.negative)));
    const last = c.cells[c.cells.length - 1];
    row([code(c.key), k(c.periodRevenue), ...cells, neg(pts(last.change), last.changeNegative)]);
  }
  fixed('');

  // ---------- 四、逾期帳款 ----------
  meta(`## 四、逾期帳款（基準日 ${report.closingDate}）`);
  if (report.overdue.length === 0) {
    fixed('到基準日沒有逾期帳款。');
  } else {
    const labels = [];
    let lo = 1;
    for (const hi of OVERDUE_BUCKETS) { labels.push(`${lo}-${hi} 天`); lo = hi + 1; }
    labels.push(`${OVERDUE_BUCKETS[OVERDUE_BUCKETS.length - 1]} 天以上`);
    head(['代號', '逾期筆數', '逾期金額（千元）', '最長逾期天數', ...labels]);
    for (const g of report.overdue) {
      row([code(g.key), String(g.lines), k(g.amount), String(g.maxDays), ...g.buckets.map(String)]);
    }
  }
  fixed('');

  // ---------- 五、低於成本交易（客戶×月份彙總） ----------
  fixed('## 五、低於成本交易');
  const agg = new Map();
  for (const o of report.belowCost) {
    for (const l of o.lines) {
      const key = `${l.custKey}\u0000${l.month}`;
      const a = agg.get(key) || { custKey: l.custKey, month: l.month, lines: 0, profit: 0, minMargin: null};
      a.lines += 1; a.profit += l.profit;
      if (l.margin != null && (a.minMargin == null || l.margin < a.minMargin)) a.minMargin = l.margin;
      agg.set(key, a);
    }
  }
  const below = [...agg.values()].sort((a, b) => a.profit - b.profit || (a.month < b.month ? -1 : 1));
  if (below.length === 0) {
    fixed('期間內沒有低於成本的交易。');
  } else {
    head(['代號', '月份', '低於成本明細筆數', '這些明細的毛利合計（千元）', '最低毛利率']);
    for (const a of below) row([code(a.custKey), a.month, String(a.lines), k(a.profit), pct(a.minMargin)]);
  }
  fixed('');

  // ---------- 六、資料品質（只放筆數與彙總金額，不放任何提示內容） ----------
  fixed('## 六、資料品質');
  const reminderCount = clean.reminders.length + report.remindersByDate.length;
  let any = false;
  if (ov.pendingAllRows > 0) {
    any = true;
    const known = ov.pendingAllRows - ov.pendingAmountUnknown;
    let line = `- 有 ${ov.pendingAllRows} 列資料有問題，沒有算進以上數字`;
    if (known > 0) line += `（未稅金額合計約 ${k(ov.pendingAmount)} 千元${ov.pendingAmountUnknown ? `；另有 ${ov.pendingAmountUnknown} 列的未稅金額讀不出來，沒有算進這個合計` : ''}）`;
    else line += '（這些列的未稅金額都讀不出來）';
    data(line);
  }
  if (ov.pendingOverdueRows > 0) { any = true; meta(`- 有 ${ov.pendingOverdueRows} 列有算進收入和毛利，但沒有算進逾期判斷`); }
  if (reminderCount > 0) { any = true; meta(`- 另有 ${reminderCount} 筆有算進以上數字，但建議經理到 ERP 確認`); }
  if (ov.afterBase > 0) { any = true; meta(`- 基準日之後的 ${ov.afterBase} 列不在這次的計算範圍`); }
  if (!any) fixed('- 所有資料列都有算進以上數字，沒有需要經理確認的項目');
  fixed('');
  fixed(CLOSING_LINE);

  const text = `${segs.map((s) => s.text).join('\n')}\n`;
  return {
    text,
    segments: segs,
    closingDate: report.closingDate,
    stats: { lines: text.split('\n').length - 1, chars: text.length, customers: codes.size },
  };
}

/** 下載檔名（不含任何客戶資訊） */
export function handoffFileName(closingDate) {
  return `月結AI交接包_基準日${closingDate}.txt`;
}
