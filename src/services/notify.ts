import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { Reminder } from '../core/reminders';

const CHANNEL = 'routine-reminders';
const SIG_KEY = 'routine.reminders.v1';
export const isNative = () => Capacitor.isNativePlatform();

type Sigs = Record<string, string>;
const sig = (r: Reminder) => `${r.at.getTime()}|${r.title}|${r.body}`;

/** 與已排定的通知比對，只取消和新增有變動的 */
export function diffReminders(wanted: Reminder[], pendingIds: number[], sigs: Sigs) {
  const pending = new Set(pendingIds);
  const byId = new Map(wanted.map((r) => [r.id, r]));
  return {
    cancel: pendingIds.filter((id) => !byId.has(id) || sigs[id] !== sig(byId.get(id)!)),
    add: wanted.filter((r) => !pending.has(r.id) || sigs[r.id] !== sig(r)),
    sigs: Object.fromEntries(wanted.map((r) => [r.id, sig(r)])) as Sigs,
  };
}

let queue: Promise<void> = Promise.resolve();
/** 系統強制停止或更新 App 時可能清掉鬧鐘，但外掛仍當作已排定，所以每次啟動都全部重排一次 */
let registered = false;

export function syncReminders(wanted: Reminder[], clear: number[] = []): Promise<void> {
  if (!isNative()) return Promise.resolve();
  queue = queue.then(() => run(wanted, clear)).catch((e) => console.error('排定提醒失敗', e));
  return queue;
}

async function run(wanted: Reminder[], clear: number[]) {
  if ((await LocalNotifications.checkPermissions()).display !== 'granted') return;
  await LocalNotifications.createChannel({
    id: CHANNEL, name: '行程提醒', description: '行程開始前的提醒', importance: 4, visibility: 1, vibration: true,
  });
  const { notifications } = await LocalNotifications.getPending();
  let sigs: Sigs = {};
  try {
    if (registered) sigs = JSON.parse(localStorage.getItem(SIG_KEY) ?? '{}');
  } catch { /* 重新排定即可 */ }
  const d = diffReminders(wanted, notifications.map((n) => n.id), sigs);
  if (d.cancel.length) await LocalNotifications.cancel({ notifications: d.cancel.map((id) => ({ id })) });
  if (clear.length) await LocalNotifications.removeDeliveredNotificationsById({ ids: clear });
  if (d.add.length) {
    await LocalNotifications.schedule({
      notifications: d.add.map((r) => ({
        id: r.id, title: r.title, body: r.body, channelId: CHANNEL,
        schedule: { at: r.at, allowWhileIdle: true },
        extra: { itemId: r.itemId, date: r.date },
      })),
    });
  }
  localStorage.setItem(SIG_KEY, JSON.stringify(d.sigs));
  registered = true;
}

export type NotifyState = 'granted' | 'denied' | 'inexact' | 'web';

export async function notifyState(): Promise<NotifyState> {
  if (!isNative()) return 'web';
  if ((await LocalNotifications.checkPermissions()).display !== 'granted') return 'denied';
  return (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted' ? 'granted' : 'inexact';
}

export async function requestNotify(): Promise<NotifyState> {
  if (!isNative()) return 'web';
  await LocalNotifications.requestPermissions();
  return notifyState();
}

export async function sendTest(): Promise<void> {
  await LocalNotifications.createChannel({ id: CHANNEL, name: '行程提醒', importance: 4, visibility: 1, vibration: true });
  await LocalNotifications.schedule({
    notifications: [{
      id: 1, title: '提醒測試', body: '看到這則通知，代表提醒可以正常運作。', channelId: CHANNEL,
      schedule: { at: new Date(Date.now() + 10000), allowWhileIdle: true },
    }],
  });
}

export function onReminderTap(cb: (date: string) => void): void {
  if (!isNative()) return;
  void LocalNotifications.addListener('localNotificationActionPerformed', (e) => {
    const date = e.notification.extra?.date;
    if (date) cb(date);
  });
}
