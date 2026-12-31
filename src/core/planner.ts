import { getPhase } from './analysis';
import { findConflict, validate } from './rules';
import { addDays, diffDays, weekdayOf } from './time';
import {
  MAX_DURATION, MIN_DURATION, PLAN_HORIZON, STEP,
  type Category, type Item, type Settings,
} from './types';

const WINDOW_DAYS = 60;
const HALF_LIFE = 30;
const MIN_RATE = 0.5;
const MIN_COUNT = 2;

export interface Habit {
  weekday: number;
  title: string;
  category: Category;
  startMin: number;
  durationMin: number;
  /** 實際出現的天數 / 該星期經過的天數 */
  count: number;
  outOf: number;
  /** 近期加權後的出現率 0 到 1 */
  rate: number;
}

const norm = (t: string) => t.trim().toLowerCase().replace(/\s+/g, '');
const weight = (age: number) => 0.5 ** (age / HALF_LIFE);
const snap = (m: number) => Math.round(m / STEP) * STEP;

function heaviest<T>(entries: [T, number][]): T {
  const sum = new Map<T, number>();
  for (const [k, w] of entries) sum.set(k, (sum.get(k) ?? 0) + w);
  return [...sum].sort((a, b) => b[1] - a[1])[0][0];
}

/** 從今天以前的紀錄歸納每個星期幾的習慣 */
export function learnHabits(items: Item[], today: string): Habit[] {
  const { start } = getPhase(items, today);
  if (!start) return [];
  const windowStart = addDays(today, -WINDOW_DAYS);
  const from = start > windowStart ? start : windowStart;

  const dayWeight = Array<number>(7).fill(0);
  const dayCount = Array<number>(7).fill(0);
  for (let d = from; d < today; d = addDays(d, 1)) {
    dayWeight[weekdayOf(d)] += weight(diffDays(d, today));
    dayCount[weekdayOf(d)] += 1;
  }

  const groups = new Map<string, Item[]>();
  for (const i of items) {
    if (i.deleted || i.needsTitle || i.status === 'skipped' || i.date < from || i.date >= today) continue;
    const key = `${weekdayOf(i.date)}|${norm(i.title)}`;
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }

  const habits: Habit[] = [];
  for (const group of groups.values()) {
    const w = weekdayOf(group[0].date);
    // 同一天做兩次同樣的事只算一天
    const dates = new Set(group.map((i) => i.date));
    const rate = [...dates].reduce((s, d) => s + weight(diffDays(d, today)), 0) / dayWeight[w];
    if (dates.size < MIN_COUNT || rate < MIN_RATE - 1e-9) continue;
    const weighted = <T,>(pick: (i: Item) => T) =>
      heaviest(group.map((i): [T, number] => [pick(i), weight(diffDays(i.date, today))]));
    const latest = group.reduce((a, b) => (a.date > b.date ? a : b));
    habits.push({
      weekday: w,
      title: latest.title.trim(),
      category: latest.category,
      startMin: weighted((i) => snap(i.startMin)),
      durationMin: Math.min(MAX_DURATION, Math.max(MIN_DURATION, weighted((i) => snap(i.durationMin)))),
      count: dates.size,
      outOf: dayCount[w],
      rate,
    });
  }
  return habits.sort((a, b) => a.weekday - b.weekday || b.rate - a.rate || a.startMin - b.startMin);
}

/** 顯示用：週一到週日，同一天依開始時間 */
export function byWeek(habits: Habit[]): Habit[] {
  return [...habits].sort((a, b) => ((a.weekday + 6) % 7) - ((b.weekday + 6) % 7) || a.startMin - b.startMin);
}

const isUntouchedAuto = (i: Item) => i.source === 'auto' && i.status === 'planned' && !i.deleted && !i.needsTitle;

/**
 * 算出自動規劃需要的變更（新增、汰換）。結果是冪等的：套用後再跑一次不會有新變更。
 * 使用者手動改過、刪過、標記過的項目一律不動。
 */
export function planChanges(items: Item[], settings: Settings, now: Date, today: string): Item[] {
  const phase = getPhase(items, today);
  const nowMs = now.getTime();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  if (phase.learning) return [];

  const upcoming = (i: Item) => i.date > today || (i.date === today && i.startMin > nowMin);
  const replaceable = items.filter((i) => isUntouchedAuto(i) && upcoming(i));
  if (!settings.autoPlan) return replaceable.map((i) => retire(i, nowMs));

  const habits = learnHabits(items, today);
  const byId = new Map(items.map((i) => [i.id, i]));
  const working = items.filter((i) => !replaceable.includes(i));
  const wanted: Item[] = [];

  for (let n = 0; n < PLAN_HORIZON; n++) {
    const date = addDays(today, n);
    const touched = new Set(
      items
        .filter((i) => i.date === date && i.autoTitle && !isUntouchedAuto(i) && !i.systemDeleted)
        .map((i) => norm(i.autoTitle!)),
    );
    for (const h of habits.filter((x) => x.weekday === weekdayOf(date))) {
      if (touched.has(norm(h.title))) continue;
      if (n === 0 && h.startMin <= nowMin) continue;
      // 使用者當天已經自己排了同一件事
      if (working.some((i) => !i.deleted && i.date === date && norm(i.title) === norm(h.title))) continue;
      const draft = { date, startMin: h.startMin, durationMin: h.durationMin, title: h.title };
      if (findConflict(working, draft) || validate(working, draft, settings)) continue;
      const item: Item = {
        ...draft,
        id: `auto-${date}-${norm(h.title).replace(/[/.#$[\]]/g, '_')}`.slice(0, 200),
        category: h.category,
        source: 'auto',
        status: 'planned',
        remind: true,
        autoTitle: h.title,
        updatedAt: nowMs,
      };
      wanted.push(item);
      working.push(item);
    }
  }

  const wantedIds = new Set(wanted.map((i) => i.id));
  const changes = replaceable.filter((i) => !wantedIds.has(i.id)).map((i) => retire(i, nowMs));
  for (const w of wanted) {
    const old = byId.get(w.id);
    const same =
      old && !old.deleted && old.startMin === w.startMin && old.durationMin === w.durationMin &&
      old.title === w.title && old.category === w.category;
    if (!same) {
      const moved = !old || old.deleted || old.startMin !== w.startMin || old.durationMin !== w.durationMin;
      changes.push({ ...w, remind: old?.remind ?? true, placedAt: moved ? nowMs : old.placedAt });
    };
  }
  return changes;
}

export function retire(i: Item, now: number): Item {
  return { ...i, deleted: true, systemDeleted: true, updatedAt: now };
}
