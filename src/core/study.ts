import { isActive } from './duty';
import { retire } from './planner';
import { dayItems } from './rules';
import { addDays, fmtTime, startOfEvening, toLocalDateTime, weekdayOf } from './time';
import { MIN_DURATION, PLAN_HORIZON, STEP, type Item, type Settings } from './types';

/** 必須有學習行程的時段，以星期幾查詢：週三 21:00 起，其餘平日 22:00 起，都到 24:00 */
const SLOTS: Record<number, [number, number]> = {
  1: [22 * 60, 24 * 60], 2: [22 * 60, 24 * 60], 3: [21 * 60, 24 * 60], 4: [22 * 60, 24 * 60], 5: [22 * 60, 24 * 60],
};

/** 自動排入、等使用者填內容的名稱 */
export const STUDY_TITLE = '學習（待填寫）';
const studyId = (date: string) => `study-${date}`;
/** 由學習時段產生的行程，分類固定為「學習」 */
export const isStudySlotItem = (i: Pick<Item, 'id'>) => i.id.startsWith('study-');
/** 還沒填內容、使用者也沒動過 */
export const isPlaceholder = (i: Item) => !!i.needsTitle && i.source === 'auto' && i.status === 'planned' && !i.deleted;

export interface Slot { from: number; to: number }

/** 當天的學習時段；下班或就寢時間讓它不足 1 小時的不算 */
export function studySlot(date: string, s: Settings): Slot | null {
  const def = SLOTS[weekdayOf(date)];
  if (!s.studySlots || !def) return null;
  const from = Math.max(def[0], startOfEvening(date, s));
  const to = Math.min(def[1], s.bedMin);
  return to - from >= MIN_DURATION ? { from, to } : null;
}

const inSlot = (i: Item, slot: Slot) => i.startMin < slot.to && i.startMin + i.durationMin > slot.from;

/** 時段內有沒有學習行程（含還沒填內容的） */
export function studyFilled(items: Item[], date: string, slot: Slot): boolean {
  return dayItems(items, date).some((i) => isActive(i) && i.category === '學習' && inSlot(i, slot));
}

/** 時段內最長的空檔 */
function longestGap(busy: Item[], slot: Slot): Slot | null {
  let best: Slot | null = null;
  let from = Math.ceil(slot.from / STEP) * STEP;
  const take = (to: number) => {
    const end = Math.floor(to / STEP) * STEP;
    if (end - from >= MIN_DURATION && (!best || end - from > best.to - best.from)) best = { from, to: end };
  };
  for (const i of busy) {
    if (!inSlot(i, slot)) continue;
    take(i.startMin);
    from = Math.max(from, Math.ceil((i.startMin + i.durationMin) / STEP) * STEP);
  }
  take(slot.to);
  return best;
}

/**
 * 在學習時段排入待填寫的學習行程。結果是冪等的。
 * 使用者自己排了學習就收掉；使用者刪除、略過或改過的不再補上。
 */
export function studyChanges(items: Item[], s: Settings, now: Date, today: string): Item[] {
  const nowMs = now.getTime();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const byId = new Map(items.map((i) => [i.id, i]));
  const keep = new Set<string>();
  const changes: Item[] = [];

  for (let n = 0; n < PLAN_HORIZON; n++) {
    const date = addDays(today, n);
    const slot = studySlot(date, s);
    if (!slot) continue;
    const old = byId.get(studyId(date));
    if (old && !isPlaceholder(old) && !old.systemDeleted) continue;
    const others = dayItems(items, date).filter((i) => {
      if (i.id === studyId(date) || !isActive(i)) return false;
      // 還沒開始的習慣建議讓位給學習，之後由自動規劃重排
      return !(i.source === 'auto' && i.status === 'planned' && (n > 0 || i.startMin > nowMin));
    });
    if (studyFilled(others, date, slot)) continue;
    // 今天已經開始的保持原樣
    if (n === 0 && old && isPlaceholder(old) && old.startMin <= nowMin && !others.some((i) => inSlot(i, { from: old.startMin, to: old.startMin + old.durationMin }))) {
      keep.add(old.id);
      continue;
    }
    const gap = longestGap(others, n === 0 ? { from: Math.max(slot.from, nowMin), to: slot.to } : slot);
    if (!gap) continue;
    keep.add(studyId(date));
    const durationMin = gap.to - gap.from;
    if (old && !old.deleted && old.startMin === gap.from && old.durationMin === durationMin) continue;
    changes.push({
      id: studyId(date), date, startMin: gap.from, durationMin, title: STUDY_TITLE, category: '學習',
      source: 'auto', status: 'planned', remind: old?.remind ?? true, needsTitle: true, updatedAt: nowMs, placedAt: nowMs,
    });
  }
  for (const i of items) if (isPlaceholder(i) && i.date >= today && !keep.has(i.id)) changes.push(retire(i, nowMs));
  return changes;
}

export const STUDY_MIN = 50;
export const REST_MIN = 10;

export interface StudyAlarm { at: number; title: string; body: string; date: string }

/** 每段學習滿 50 分鐘提醒休息，10 分鐘後提醒回到學習。只看分類，不限時段 */
export function buildStudyAlarms(items: Item[], s: Settings, now: Date, today: string): StudyAlarm[] {
  if (!s.studyAlarm) return [];
  const until = addDays(today, PLAN_HORIZON);
  const out: StudyAlarm[] = [];
  for (const i of items) {
    if (i.deleted || i.category !== '學習' || i.status !== 'planned' || i.date < today || i.date > until) continue;
    const name = i.needsTitle ? '學習' : i.title;
    const end = i.startMin + i.durationMin;
    const push = (min: number, title: string, body: string) => {
      const at = toLocalDateTime(i.date, min).getTime();
      if (at > now.getTime()) out.push({ at, title, body, date: i.date });
    };
    for (let from = i.startMin; from + STUDY_MIN < end; from += STUDY_MIN + REST_MIN) {
      const back = from + STUDY_MIN + REST_MIN;
      push(
        from + STUDY_MIN, `休息 ${REST_MIN} 分鐘`,
        back < end ? `「${name}」已經 ${STUDY_MIN} 分鐘，${fmtTime(back)} 再繼續。` : `「${name}」到 ${fmtTime(end)} 結束，辛苦了。`,
      );
      if (back < end) push(back, '回到學習', `休息結束，繼續「${name}」。`);
    }
  }
  return out.sort((a, b) => a.at - b.at);
}
