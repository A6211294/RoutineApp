import { DUTY_EVERY, DUTY_FROM, DUTY_LABEL, DUTY_TO, dutyApplies, dutyFilled } from './duty';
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
      body: `${lead === 60 ? '1 小時' : `${lead} 分鐘`}後開始，預計到 ${fmtTime(i.startMin + i.durationMin)}。${i.needsTitle ? '還沒填要學什麼，點開填寫。' : ''}`,
    });
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

const dutySlots = Array.from({ length: (DUTY_TO - DUTY_FROM) / DUTY_EVERY }, (_, n) => DUTY_FROM + n * DUTY_EVERY);
const dutyId = (date: string, min: number) => notificationId(`duty|${date}|${min}`);

/**
 * 19:00 起每 10 分鐘提示一次，直到 20:00。App 可能沒開著，所以事先排好；
 * 該時段一有行程，重排時就會取消。
 */
export function buildDutyReminders(items: Item[], s: Settings, now: Date, today: string): Reminder[] {
  const out: Reminder[] = [];
  for (let n = 0; n < PLAN_HORIZON; n++) {
    const date = addDays(today, n);
    if (!dutyApplies(date, s) || dutyFilled(items, date)) continue;
    for (const min of dutySlots) {
      const at = toLocalDateTime(date, min);
      if (at <= now) continue;
      out.push({
        id: dutyId(date, min), itemId: '', date, at,
        title: `${DUTY_LABEL} 還沒有行程`,
        body: `請在 ${fmtTime(DUTY_TO)} 前安排一項，否則今天會列入異常清單。`,
      });
    }
  }
  return out;
}

/** 今天已經設定好時，要從通知列收掉的提示 */
export function clearableDutyIds(items: Item[], s: Settings, today: string): number[] {
  return !dutyApplies(today, s) || dutyFilled(items, today) ? dutySlots.map((m) => dutyId(today, m)) : [];
}
