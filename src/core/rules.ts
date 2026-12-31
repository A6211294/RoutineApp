import { fmtTime, isDateStr, startOfEvening } from './time';
import { MAX_DURATION, MIN_DURATION, STEP, type Category, type Item, type Settings } from './types';

export interface Draft {
  id?: string;
  date: string;
  startMin: number;
  durationMin: number;
  title: string;
  /** 學習可以取代還沒填內容的學習時段 */
  category?: Category;
}

export function dayItems(items: Item[], date: string): Item[] {
  return items.filter((i) => !i.deleted && i.date === date).sort((a, b) => a.startMin - b.startMin);
}

/** 略過的行程不佔用時段 */
function blocking(items: Item[], date: string, exceptId?: string): Item[] {
  return dayItems(items, date).filter((i) => i.status !== 'skipped' && i.id !== exceptId);
}

export function findConflict(items: Item[], d: Draft): Item | undefined {
  return blocking(items, d.date, d.id).find(
    (i) =>
      !(d.category === '學習' && i.needsTitle && i.source === 'auto') &&
      d.startMin < i.startMin + i.durationMin && i.startMin < d.startMin + d.durationMin,
  );
}

/** 回傳錯誤訊息;可以儲存時回傳 null */
export function validate(items: Item[], d: Draft, s: Settings): string | null {
  if (!d.title.trim()) return '請填寫要做的事。';
  if (!isDateStr(d.date)) return '日期格式不正確。';
  if (!Number.isInteger(d.startMin) || !Number.isInteger(d.durationMin)) return '時間格式不正確。';
  if (d.durationMin < MIN_DURATION) return '每個項目最少 1 小時。';
  if (d.durationMin > MAX_DURATION) return `每個項目最多 ${MAX_DURATION / 60} 小時。`;
  const from = startOfEvening(d.date, s);
  if (d.startMin < from) return `開始時間要在下班時間 ${fmtTime(from)} 之後。`;
  if (d.startMin + d.durationMin > s.bedMin) return `結束時間不能超過 ${fmtTime(s.bedMin)}。`;
  const c = findConflict(items, d);
  if (c?.needsTitle) return `${fmtTime(c.startMin)} 到 ${fmtTime(c.startMin + c.durationMin)} 保留給學習，請選「學習」分類或改排其他時間。`;
  if (c) return `與「${c.title}」(${fmtTime(c.startMin)} 到 ${fmtTime(c.startMin + c.durationMin)})重疊。`;
  return null;
}

export function findFreeSlot(
  items: Item[],
  date: string,
  durationMin: number,
  s: Settings,
  opts: { notBefore?: number; prefer?: number; category?: Category } = {},
): number | null {
  const from = Math.max(startOfEvening(date, s), opts.notBefore ?? 0);
  const free = (startMin: number) =>
    startMin >= from &&
    startMin + durationMin <= s.bedMin &&
    !findConflict(items, { date, startMin, durationMin, title: '-', category: opts.category });
  if (opts.prefer !== undefined && free(opts.prefer)) return opts.prefer;
  for (let t = Math.ceil(from / STEP) * STEP; t + durationMin <= s.bedMin; t += STEP) if (free(t)) return t;
  return null;
}

/** 超過上限的需求拆成多個連續項目，每段都在允許的長度內 */
export function splitDuration(total: number): number[] {
  let rest = Math.max(MIN_DURATION, Math.round(total / STEP) * STEP);
  const out: number[] = [];
  while (rest > MAX_DURATION) {
    const take = rest - MAX_DURATION < MIN_DURATION ? rest - MIN_DURATION : MAX_DURATION;
    out.push(take);
    rest -= take;
  }
  out.push(rest);
  return out;
}

const KEYWORDS: [Category, RegExp][] = [
  ['運動', /跑步|慢跑|運動|健身|游泳|瑜[伽珈]|重訓|騎車|單車|籃球|羽球|桌球|網球|爬山|散步|走路|拉筋|gym/i],
  ['學習', /單字|多益|證照|複習|數學|讀書|看書|閱讀|學|課|練習|英文|日文|程式|寫作|進修|考試|筆記/],
  ['家務', /打掃|洗衣|洗碗|家事|家務|整理|採買|買菜|倒垃圾|拖地|繳費/],
  ['社交', /聚會|聚餐|朋友|約會|家人|陪|電話|聊天/],
  ['飲食', /吃飯|晚餐|晚飯|煮|料理|宵夜|做飯/],
  ['休閒', /電影|追劇|看劇|遊戲|電動|音樂|休息|放鬆|泡澡|電視|逛街|吉他|畫/],
];

export function guessCategory(title: string): Category {
  return KEYWORDS.find(([, re]) => re.test(title))?.[0] ?? '其他';
}
