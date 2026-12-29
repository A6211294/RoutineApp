import { fmtTime, startOfEvening, toLocalDateTime } from './time';
import { MIN_DURATION, type Item, type Settings } from './types';

/** 每日必設時段:19:00 到 20:00 之間要有行程 */
export const DUTY_FROM = 19 * 60;
export const DUTY_TO = 20 * 60;
export const DUTY_EVERY = 10;
export const DUTY_LABEL = `${fmtTime(DUTY_FROM)} 到 ${fmtTime(DUTY_TO)}`;

/** 這天用 14:00 測試版驗證，正式時段沒有提示過，不列入異常 */
const TEST_DAY = '2026-12-29';

export interface DutyLog {
  /** 已經檢查到哪一天(含) */
  through: string;
  /** 截止時該時段沒有行程的日期 */
  missed: string[];
}

const inSlot = (i: Item) => i.startMin < DUTY_TO && i.startMin + i.durationMin > DUTY_FROM;
export const isActive = (i: Item) => !i.deleted && i.status !== 'skipped';

/** 下班或就寢時間讓這個時段排不了行程時,當天不檢查 */
export function dutyApplies(date: string, s: Settings): boolean {
  const from = startOfEvening(date, s);
  return s.dutyCheck && from < DUTY_TO && Math.max(from, DUTY_FROM - MIN_DURATION) + MIN_DURATION <= s.bedMin && s.bedMin > DUTY_FROM;
}

/** 目前該時段是否有行程(與時段重疊即可) */
export function dutyFilled(items: Item[], date: string): boolean {
  return items.some((i) => i.date === date && isActive(i) && inSlot(i));
}

/**
 * 截止(20:00)當下該時段是否有行程。App 可能隔天才打開,
 * 所以要排除截止後才補的,並算入截止後才刪除或略過的。
 */
export function dutyMet(items: Item[], date: string): boolean {
  const deadline = toLocalDateTime(date, DUTY_TO).getTime();
  return items.some(
    (i) => i.date === date && inSlot(i) && (i.placedAt ?? 0) <= deadline && (isActive(i) || i.updatedAt > deadline),
  );
}

export function mergeDuty(a: DutyLog | undefined, b: DutyLog | undefined): DutyLog | undefined {
  if (!a || !b) return a ?? b;
  return {
    through: a.through > b.through ? a.through : b.through,
    missed: [...new Set([...a.missed, ...b.missed])].sort(),
  };
}

/** 異常清單,新的在前。換手機時同步較晚到的行程若證明有設定,就不列入 */
export function missedDays(items: Item[], log: DutyLog | undefined): string[] {
  return (log?.missed ?? []).filter((d) => d !== TEST_DAY && !dutyMet(items, d)).sort().reverse();
}
