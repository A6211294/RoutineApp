import { addDays, fmtTime, toLocalDateTime } from './time';
import { PLAN_HORIZON, type Item, type Settings } from './types';

export interface Reminder {
  id: number;
  itemId: string;
  date: string;
  at: Date;
  title: string;
  body: string;
}

const FALLBACK_LEAD = 10;

/** 通知 id 必須是 32 位元正整數 */
export function notificationId(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 1) || 1;
}

/**
 * 每個未完成的行程在開始前 lead 分鐘提醒。
 * 臨時新增、已經來不及提前那麼久的，改在開始前 10 分鐘提醒。
 */
export function buildReminders(items: Item[], s: Settings, now: Date, today: string): Reminder[] {
  const until = addDays(today, PLAN_HORIZON);
  const out: Reminder[] = [];
  for (const i of items) {
    if (i.deleted || !i.remind || i.status !== 'planned' || i.date < today || i.date > until) continue;
    const start = toLocalDateTime(i.date, i.startMin);
    let lead = s.reminderLead;
    let at = new Date(start.getTime() - lead * 60000);
    if (at <= now) {
      lead = Math.min(FALLBACK_LEAD, s.reminderLead);
      at = new Date(start.getTime() - lead * 60000);
    }
    if (at <= now) continue;
    out.push({
      id: notificationId(i.id),
      itemId: i.id,
      date: i.date,
      at,
      title: `${fmtTime(i.startMin)} ${i.title}`,
      body: `${lead === 60 ? '1 小時' : `${lead} 分鐘`}後開始，預計到 ${fmtTime(i.startMin + i.durationMin)}。`,
    });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}
