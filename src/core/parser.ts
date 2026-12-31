import type { Action } from './assistant';
import { addDays, fmtTime, isDateStr, toDateStr, weekdayOf } from './time';

/** 內建的中文指令解析,沒有 Gemini 金鑰或離線時使用 */

const DIGIT: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const N = '(\\d+|[零〇一二兩三四五六七八九十]+)';

export function zhNumber(s: string): number {
  if (/^\d+$/.test(s)) return Number(s);
  if (s.includes('十')) {
    const [a, b] = s.split('十');
    return (a ? DIGIT[a] : 1) * 10 + (b ? DIGIT[b] : 0);
  }
  return [...s].reduce((n, c) => n * 10 + DIGIT[c], 0);
}

interface Parts {
  dates?: string[];
  start?: number;
  end?: number;
  duration?: number;
  rest: string;
}

/** 下班後的情境:沒說上午或早上時,1 到 11 點視為晚上 */
function toMinutes(period: string | undefined, h: number, m: number): number {
  if (period && /早上|上午|凌晨|清晨/.test(period)) return h * 60 + m;
  if (h === 12) return (period && /晚|夜/.test(period) ? 24 : 12) * 60 + m;
  return (h < 12 ? h + 12 : h) * 60 + m;
}

function takeDate(text: string, today: string): { dates?: string[]; rest: string } {
  const w = weekdayOf(today);
  const cut = (re: RegExp, f: (m: RegExpExecArray) => string[] | undefined) => {
    const m = re.exec(text);
    if (!m) return null;
    const dates = f(m);
    return dates ? { dates, rest: text.replace(m[0], '') } : null;
  };
  const wd = (c: string) => '日一二三四五六'.indexOf(c === '天' ? '日' : c);
  return (
    cut(/每(?:一)?(?:個)?(?:週|周|星期|禮拜)([一二三四五六日天])/, (m) => {
      const first = addDays(today, (wd(m[1]) - w + 7) % 7);
      return [0, 7, 14, 21].map((n) => addDays(first, n));
    }) ??
    cut(/每(?:一)?天(?:晚上)?|每日|每晚/, () => Array.from({ length: 7 }, (_, n) => addDays(today, n))) ??
    cut(/大後(?:天|晚)/, () => [addDays(today, 3)]) ??
    cut(/後(?:天|晚)/, () => [addDays(today, 2)]) ??
    cut(/明(?:天|日|晚)/, () => [addDays(today, 1)]) ??
    cut(/今(?:天|日|晚)/, () => [today]) ??
    cut(/(下下|下|這|本)?(?:個)?(?:週|周|星期|禮拜)([一二三四五六日天])/, (m) => {
      const target = wd(m[2]);
      // 以星期一為一週的開始
      const monday = addDays(today, -((w + 6) % 7));
      const offset = (target + 6) % 7;
      if (m[1] === '下') return [addDays(monday, 7 + offset)];
      if (m[1] === '下下') return [addDays(monday, 14 + offset)];
      return [addDays(today, (target - w + 7) % 7)];
    }) ??
    cut(/(下)?(?:這|本)?(?:個)?(?:週|周)末/, (m) => [addDays(today, ((6 - w + 7) % 7) + (m[1] ? 7 : 0))]) ??
    cut(new RegExp(`${N}月${N}[日號]?`), (m) => monthDay(zhNumber(m[1]), zhNumber(m[2]), today)) ??
    cut(/(\d{1,2})\/(\d{1,2})/, (m) => monthDay(Number(m[1]), Number(m[2]), today)) ?? { rest: text }
  );
}

function monthDay(mo: number, d: number, today: string): string[] | undefined {
  const y = Number(today.slice(0, 4));
  for (const year of [y, y + 1]) {
    const s = toDateStr(new Date(year, mo - 1, d));
    if (isDateStr(s) && Number(s.slice(5, 7)) === mo && s >= today) return [s];
  }
  return undefined;
}

const PERIOD = '(凌晨|清晨|早上|上午|中午|下午|傍晚|晚上|晚間|半夜)?';
const CLOCK = `${PERIOD}(?:的)?(?:${N}[點点時](?!間)鐘?(?:(半)|(\\d+(?=分)|[零〇一二兩三四五六七八九十]+(?=分)|\\d{1,2}|[二三四五]?十[一二三四五六七八九]?|零[一二三四五六七八九])分?|整)?|(\\d{1,2})[:\uFF1A](\\d{2}))`;

function clock(m: (string | undefined)[], o: number, inherit?: string): number {
  const period = m[o] ?? inherit;
  if (m[o + 4]) return toMinutes(period, Number(m[o + 4]), Number(m[o + 5]));
  const min = m[o + 2] ? 30 : m[o + 3] ? zhNumber(m[o + 3]!) : 0;
  return toMinutes(period, zhNumber(m[o + 1]!), min);
}

function takeTime(text: string): { start?: number; end?: number; rest: string } {
  const range = new RegExp(`(?:從)?${CLOCK}(?:到|至|-|~|\uFF5E)${CLOCK}`).exec(text);
  if (range) {
    const start = clock(range, 1);
    let end = clock(range, 7, range[1]);
    if (end <= start) end += 12 * 60;
    return { start, end: Math.min(end, 1440), rest: text.replace(range[0], '') };
  }
  const one = new RegExp(CLOCK).exec(text);
  if (one) return { start: clock(one, 1), rest: text.replace(one[0], '') };
  return { rest: text };
}

function takeDuration(text: string): { duration?: number; rest: string } {
  const H = '(?:個)?(?:小時|鐘頭|h(?:r|our)?s?(?![a-z]))';
  const rules: [RegExp, (m: RegExpExecArray) => number][] = [
    [new RegExp(`${N}個半(?:小時|鐘頭)`), (m) => zhNumber(m[1]) * 60 + 30],
    [new RegExp(`(\\d+)\\.5${H}`, 'i'), (m) => Number(m[1]) * 60 + 30],
    [new RegExp(`${N}${H}半`, 'i'), (m) => zhNumber(m[1]) * 60 + 30],
    [/半(?:個)?(?:小時|鐘頭)/, () => 30],
    [new RegExp(`${N}${H}(?:又)?${N}分鐘?`, 'i'), (m) => zhNumber(m[1]) * 60 + zhNumber(m[2])],
    [new RegExp(`${N}${H}`, 'i'), (m) => zhNumber(m[1]) * 60],
    [new RegExp(`${N}分鐘`), (m) => zhNumber(m[1])],
  ];
  for (const [re, f] of rules) {
    const m = re.exec(text);
    if (m) return { duration: f(m), rest: text.replace(m[0], '') };
  }
  return { rest: text };
}

const LEAD =
  /^(?:嗨|你好|哈囉|麻煩|請|幫我|幫忙|替我|給我|我要|我想要|我想|我會|我得|我需要|想要|要|想|安排|新增|加入|加上|增加|排一個|排個|排(?![球骨隊])|記得|提醒我|預計|打算|去|來|先|再|也|還有|還要|做一下|一個|晚上|傍晚|下午|的|,|\uFF0C|\s)+/;
const TAIL = /(?:的?(?:行程|活動|計畫|時間))?(?:吧|喔|哦|啦|了|謝謝|好嗎|可以嗎|一下|的|,|\uFF0C|。|!|\uFF01|\?|\uFF1F|\s)*$/;

function cleanTitle(s: string): string {
  let t = s.replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) t = t.replace(LEAD, '').replace(TAIL, '').trim();
  return t.replace(/^(.+?)(?:大約|大概|約|共|總共)$/, '$1');
}

function parts(text: string, today: string): Parts {
  // 先取長度,避免「一個半小時」被當成鐘點
  const du = takeDuration(text);
  const da = takeDate(du.rest, today);
  const ti = takeTime(da.rest);
  return {
    dates: da.dates,
    start: ti.start,
    end: ti.end,
    duration: du.duration ?? (ti.end !== undefined && ti.start !== undefined ? ti.end - ti.start : undefined),
    rest: ti.rest,
  };
}

const time = (m?: number) => (m === undefined ? undefined : fmtTime(m));

export function parseCommand(input: string, today: string): Action[] {
  const text = input.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    // 聽寫常見的語助詞、「大概」和數字旁的空格
    .replace(/[嗯呃欸誒]+[,\uFF0C、\s]*/g, '')
    .replace(/(^|[,\uFF0C。]\s*)(?:那個|就是說?)[,\uFF0C、\s]+/g, '$1')
    .replace(/(?:大概|大約|差不多)(?=\s*[\d一二兩三四五六七八九十半])/g, '')
    .replace(/(\d)\s+(?=[^\x00-\x7f])|([^\x00-\x7f])\s+(?=\d)/g, '$1$2')
    .trim();
  if (!text) return [];

  if (/(有什麼|有哪些|有沒有|什麼行程|哪些行程|行程是什麼|查詢|查一下|看一下|告訴我.*行程|行程有)/.test(text)) {
    const { dates } = takeDate(text, today);
    return (dates ?? [today]).map((date) => ({ type: 'query', date }));
  }

  const del = /取消|刪除|刪掉|移除|不要了|不去了|不做了/;
  if (del.test(text)) {
    const p = parts(text.replace(del, '').replace(/全部|所有|把|將/g, ''), today);
    const title = cleanTitle(p.rest) || undefined;
    const all = /全部|所有/.test(text);
    if (!title && p.start === undefined && !(all && p.dates)) return [{ type: 'delete' }];
    return (p.dates ?? [undefined]).map((d) => ({ type: 'delete', title, fromDate: d, fromStart: time(p.start) }));
  }

  const done = /(?:已經)?(?:做完|完成|做好)了?/;
  if (done.test(text)) {
    const p = parts(text.replace(done, '').replace(/把|將|標記(?:為|成)?/g, ''), today);
    return [{ type: 'complete', title: cleanTitle(p.rest) || undefined, fromDate: p.dates?.[0] ?? today, fromStart: time(p.start) }];
  }

  const move = /^(.*?)(?:改到|改成|改為|移到|移至|延到|延後到|提前到|換到|調到|調整到)(.+)$/.exec(text);
  if (move) {
    const from = parts(move[1].replace(/把|將/g, ''), today);
    const to = parts(move[2], today);
    return [{
      type: 'update',
      title: cleanTitle(from.rest) || undefined,
      fromDate: from.dates?.[0],
      fromStart: time(from.start),
      date: to.dates?.[0],
      start: time(to.start),
      durationMin: to.duration,
    }];
  }

  // 新增:一句話可以包含多件事
  const clauses = text.split(/[,\uFF0C。;\uFF1B、!\uFF01]|然後|接著|之後|再來|接下來/).map((s) => s.trim()).filter(Boolean);
  const out: Action[] = [];
  let carry: Partial<Parts> = {};
  let lastDates: string[] | undefined;
  let lastBatch: Action[] = [];
  for (const c of clauses) {
    const p = parts(c, today);
    const title = cleanTitle(p.rest);
    const dates = p.dates ?? carry.dates ?? lastDates;
    const start = p.start ?? carry.start;
    const duration = p.duration ?? carry.duration;
    if (!title) {
      // 只有時間或長度:還沒有項目就留給下一句,否則補到上一個項目
      if (lastBatch.length && p.dates === undefined && (p.start === undefined || !lastBatch[0].start)) {
        for (const a of lastBatch) {
          a.durationMin = p.duration ?? a.durationMin;
          a.start = time(p.start) ?? a.start;
        }
      } else carry = { dates, start, duration };
      continue;
    }
    lastBatch = (dates ?? [today]).map((date) => ({ type: 'add', title, date, start: time(start), durationMin: duration }));
    out.push(...lastBatch);
    lastDates = dates;
    carry = {};
  }
  return out;
}
