import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { at, item, S } from './helpers';
import { buildReminders } from '../../src/core/reminders';

const calls = vi.hoisted(() => ({ pending: [] as { id: number }[], scheduled: [] as number[] }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    checkPermissions: async () => ({ display: 'granted' }),
    createChannel: async () => {},
    getPending: async () => ({ notifications: calls.pending }),
    cancel: async (o: { notifications: { id: number }[] }) => {
      const ids = o.notifications.map((n) => n.id);
      calls.pending = calls.pending.filter((p) => !ids.includes(p.id));
    },
    schedule: async (o: { notifications: { id: number }[] }) => {
      calls.scheduled.push(...o.notifications.map((n) => n.id));
      calls.pending.push(...o.notifications.map((n) => ({ id: n.id })));
    },
  },
}));

beforeEach(() => {
  const m = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) });
});
afterEach(() => vi.unstubAllGlobals());

it('每次啟動都重新登記全部提醒,同一次執行中不重複', async () => {
  const wanted = buildReminders([item()], S, at('2027-01-04'), '2027-01-04');
  const first = await import('../../src/services/notify');
  await first.syncReminders(wanted);
  await first.syncReminders(wanted);
  expect(calls.scheduled.length).toBe(1);
  // 重新啟動:外掛仍回報已排定,但系統的鬧鐘可能已被清掉
  vi.resetModules();
  const second = await import('../../src/services/notify');
  await second.syncReminders(wanted);
  expect(calls.scheduled.length).toBe(2);
  expect(calls.pending.length).toBe(1);
});
