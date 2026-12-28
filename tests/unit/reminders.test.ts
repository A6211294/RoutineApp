import { describe, expect, it } from 'vitest';
import { buildReminders, notificationId } from '../../src/core/reminders';
import { parseFirebaseConfig } from '../../src/services/cloud';
import { diffReminders } from '../../src/services/notify';
import { at, item, S } from './helpers';

const T = '2027-01-04';
const build = (items: ReturnType<typeof item>[], time = '12:00', s = S) => buildReminders(items, s, at(T, time), T);

describe('提醒', () => {
  it('開始前 1 小時提醒', () => {
    const [r] = build([item()]);
    expect(r.at).toEqual(at(T, '18:00'));
    expect(r.title).toBe('19:00 跑步');
    expect(r.body).toMatch('1 小時後');
  });
  it('來不及時改為前 10 分鐘,已開始就不提醒', () => {
    expect(build([item()], '18:20')[0].at).toEqual(at(T, '18:50'));
    expect(build([item()], '18:55')).toEqual([]);
  });
  it('已完成、略過、刪除、關閉提醒的都不排', () => {
    expect(build([item({ status: 'done' }), item({ status: 'skipped' }), item({ deleted: true }), item({ remind: false }), item({ date: '2027-01-03' })])).toEqual([]);
  });
  it('可改提前時間;id 為 32 位元正整數', () => {
    expect(build([item()], '12:00', { ...S, reminderLead: 30 })[0].at).toEqual(at(T, '18:30'));
    const ids = Array.from({ length: 5000 }, (_, n) => notificationId(`auto-${n}-跑步`));
    expect(ids.every((i) => i > 0 && i < 2 ** 31)).toBe(true);
    expect(new Set(ids).size).toBe(5000);
  });
  it('重排時只動有變更的通知', () => {
    const a = item();
    const b = item({ startMin: 1260 });
    const first = diffReminders(build([a, b]), [], {});
    expect(first.add.length).toBe(2);
    const ids = first.add.map((r) => r.id);
    const same = diffReminders(build([a, b]), ids, first.sigs);
    expect([same.add.length, same.cancel.length]).toEqual([0, 0]);
    const moved = diffReminders(build([a, { ...b, startMin: 1320 }]), ids, first.sigs);
    expect([moved.add.length, moved.cancel.length]).toEqual([1, 1]);
    expect(diffReminders(build([a]), ids, first.sigs).cancel).toEqual([notificationId(b.id)]);
  });
});

describe('Firebase 設定', () => {
  it('接受主控台複製的程式碼或 JSON', () => {
    const js = 'const firebaseConfig = {\n  apiKey: "k",\n  authDomain: "a.firebaseapp.com",\n  projectId: "p",\n  appId: "1:2:web:3"\n};';
    expect(parseFirebaseConfig(js)).toEqual({ apiKey: 'k', authDomain: 'a.firebaseapp.com', projectId: 'p', appId: '1:2:web:3' });
    expect(parseFirebaseConfig('{"apiKey":"k","projectId":"p","appId":"x"}')).toBeTruthy();
    expect(parseFirebaseConfig('hello')).toBeNull();
  });
});
