import { addDays, diffDays, isWeekend, weekdayOf } from './time';
import { CATEGORIES, LEARNING_DAYS, type Category, type Item } from './types';

const live = (i: Item) => !i.deleted && i.status !== 'skipped';

/** 第一筆（今天或以前的）行程日期，當作第一個月的起點 */
export function trackingStart(items: Item[], today: string): string | null {
  let first: string | null = null;
  for (const i of items) {
    if (i.deleted || i.source === 'auto' || i.date > today) continue;
    if (!first || i.date < first) first = i.date;
  }
  return first;
}

export interface Phase {
  start: string | null;
  /** 第幾天，從 1 起算;尚未開始為 0 */
  day: number;
  learning: boolean;
  autoFrom: string | null;
}

export function getPhase(items: Item[], today: string): Phase {
  const start = trackingStart(items, today);
  if (!start) return { start, day: 0, learning: true, autoFrom: null };
  const passed = diffDays(start, today);
  return { start, day: passed + 1, learning: passed < LEARNING_DAYS, autoFrom: addDays(start, LEARNING_DAYS) };
}

export type DayFilter = 'all' | 'workday' | 'weekend' | 0 | 1 | 2 | 3 | 4 | 5 | 6;

export function matchDay(date: string, f: DayFilter): boolean {
  if (f === 'all') return true;
  if (f === 'workday') return !isWeekend(date);
  if (f === 'weekend') return isWeekend(date);
  return weekdayOf(date) === f;
}

export type ByCategory = Record<Category, number>;
const empty = () => Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as ByCategory;

export interface Bucket {
  key: string;
  hours: ByCategory;
  total: number;
}

export function inRange(items: Item[], from: string, to: string, f: DayFilter = 'all'): Item[] {
  // 還沒填內容也沒標記完成的學習時段，不算實際安排
  return items.filter((i) => live(i) && !(i.needsTitle && i.status === 'planned') && i.date >= from && i.date <= to && matchDay(i.date, f));
}

/** 各鐘點累計時數;跨鐘點的行程按分鐘分攤 */
export function byHour(items: Item[], fromHour: number, toHour: number): Bucket[] {
  const out: Bucket[] = [];
  for (let h = fromHour; h < toHour; h++) {
    const b: Bucket = { key: String(h), hours: empty(), total: 0 };
    for (const i of items) {
      const mins = Math.min(i.startMin + i.durationMin, (h + 1) * 60) - Math.max(i.startMin, h * 60);
      if (mins > 0) {
        b.hours[i.category] += mins / 60;
        b.total += mins / 60;
      }
    }
    out.push(b);
  }
  return out;
}

/** 每日總時數 */
export function byDate(items: Item[], from: string, to: string): Bucket[] {
  const out: Bucket[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const b: Bucket = { key: d, hours: empty(), total: 0 };
    for (const i of items) {
      if (i.date !== d) continue;
      b.hours[i.category] += i.durationMin / 60;
      b.total += i.durationMin / 60;
    }
    out.push(b);
  }
  return out;
}
