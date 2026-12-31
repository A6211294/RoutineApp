import { describe, expect, it } from 'vitest';
import { dutyApplies, dutyFilled, mergeDuty, missedDays } from '../../src/core/duty';
import { applyActions } from '../../src/core/assistant';
import { parseCommand } from '../../src/core/parser';
import { buildDutyReminders, clearableDutyIds } from '../../src/core/reminders';
import { Store } from '../../src/core/store';
import { addDays } from '../../src/core/time';
import type { Item } from '../../src/core/types';
import { at, item, memKV, month, S } from './helpers';

const T = '2027-01-04';
const today = (items: Item[], time: string, s = S) => buildDutyReminders(items, s, at(T, time), T).filter((r) => r.date === T);
const clock = (r: { at: Date }) => `${r.at.getHours()}:${String(r.at.getMinutes()).padStart(2, '0')}`;

function phone(start = at(T, '08:00')) {
  let now = start;
  const kv = memKV();
  const store = new Store(kv, () => now);
  store.replan();
  return {
    store, kv,
    go: (date: string, time: string) => { now = at(date, time); store.replan(); },
    set: (date: string, time: string) => { now = at(date, time); },
    missed: () => missedDays(store.state.items, store.state.duty),
  };
}

describe('19:00 到 20:00 必設行程的提示', () => {
  it('沒有行程時從 19:00 起每 10 分鐘一次,到 20:00 為止', () => {
    expect(today([], '12:00').map(clock)).toEqual(['19:00', '19:10', '19:20', '19:30', '19:40', '19:50']);
    expect(today([], '19:20').map(clock)).toEqual(['19:30', '19:40', '19:50']);
    expect(today([], '20:00')).toEqual([]);
  });
  it('只看這個時段本身,其他時間的行程不算', () => {
    expect(today([item({ startMin: 1080 }), item({ startMin: 1200, durationMin: 120 })], '12:00').length).toBe(6);
    expect(today([item({ startMin: 1140 })], '12:00')).toEqual([]);
    expect(dutyFilled([item({ startMin: 1110 })], T)).toBe(true);
    expect(dutyFilled([item({ startMin: 1170 })], T)).toBe(true);
    expect(dutyFilled([item({ startMin: 1080, durationMin: 60 })], T)).toBe(false);
  });
  it('略過或刪除後會恢復提示;關閉功能或排不了時不提示', () => {
    expect(today([item({ status: 'skipped' })], '12:00').length).toBe(6);
    expect(today([item({ deleted: true })], '12:00').length).toBe(6);
    expect(today([], '12:00', { ...S, dutyCheck: false })).toEqual([]);
    expect(dutyApplies(T, { ...S, offWorkWeekday: 1200 })).toBe(false);
    expect(dutyApplies(T, { ...S, offWorkWeekday: 1170 })).toBe(true);
    expect(dutyApplies(T, { ...S, bedMin: 1140 })).toBe(false);
  });
  it('事先排好 21 天,總數不超過系統上限,設定後收掉通知', () => {
    const all = buildDutyReminders([], S, at(T), T);
    expect(all.length).toBe(126);
    expect(new Set(all.map((r) => r.id)).size).toBe(126);
    expect(clearableDutyIds([], S, T)).toEqual([]);
    expect(clearableDutyIds([item()], S, T)).toEqual(today([], '12:00').map((r) => r.id));
  });
});

describe('異常清單', () => {
  it('20:00 仍沒有行程就列入,19:59 之前不列入', () => {
    const p = phone();
    p.go(T, '19:59');
    expect(p.missed()).toEqual([]);
    p.go(T, '20:00');
    expect(p.missed()).toEqual([T]);
    p.go(T, '21:00');
    expect(p.missed()).toEqual([T]);
  });
  it('期限內設定就不列入;其他時段的行程不算', () => {
    const p = phone();
    p.set(T, '19:35');
    p.store.save([item({ startMin: 1140 })]);
    p.go(T, '20:00');
    expect(p.missed()).toEqual([]);
    const d2 = addDays(T, 1);
    p.set(d2, '12:00');
    p.store.save([item({ date: d2, startMin: 1260 })]);
    p.go(d2, '20:00');
    expect(p.missed()).toEqual([d2]);
  });
  it('截止後才補的不能消除紀錄,即使補的當下 App 才剛打開', () => {
    const p = phone();
    p.set(T, '20:05');
    p.store.save([item({ startMin: 1170, durationMin: 120 })]);
    expect(p.missed()).toEqual([T]);
  });
  it('截止後才從別的時段移過來也不能消除紀錄', () => {
    const p = phone();
    p.store.save([item({ id: 'm', startMin: 1260 })]);
    p.go(T, '20:30');
    p.store.save([{ ...p.store.state.items[0], startMin: 1140 }]);
    expect(p.missed()).toEqual([T]);
  });
  it('截止後刪除、略過或移走,不會變成異常;截止前刪除則會', () => {
    for (const change of [{ deleted: true }, { status: 'skipped' as const }, { date: addDays(T, 1) }]) {
      const p = phone();
      p.store.save([item({ id: 'k' })]);
      p.set(T, '20:10');
      p.store.save([{ ...p.store.state.items[0], ...change }]);
      p.go(T, '22:00');
      expect(p.missed()).toEqual([]);
    }
    const p = phone();
    p.store.save([item({ id: 'k' })]);
    p.set(T, '19:30');
    p.store.save([{ ...p.store.state.items.find((i) => !i.needsTitle)!, deleted: true }]);
    p.go(T, '20:00');
    expect(p.missed()).toEqual([T]);
  });
  it('幾天沒開 App,再打開會補算每一天', () => {
    const p = phone();
    p.store.save([item({ date: addDays(T, 1) })]);
    p.go(addDays(T, 3), '09:00');
    expect(p.missed()).toEqual([addDays(T, 2), T]);
    expect(new Store(p.kv, () => at(addDays(T, 3), '09:00')).state.duty!.missed.length).toBe(2);
  });
  it('更新或第一次安裝時不追溯以前的日子', () => {
    const now = at(T, '21:00');
    const s = new Store(memKV(), () => now);
    s.replan();
    expect(missedDays(s.state.items, s.state.duty)).toEqual([]);
  });
  it('從 14:00 測試版換回正式版,測試當天不列入,隔天起照常', () => {
    const kv = memKV();
    kv.setItem('routine.state.v1', JSON.stringify({ items: [], settings: S, duty: { through: '2026-12-28', missed: [] }, testDuty: { through: '2026-12-29', missed: ['2026-12-29'] } }));
    const s = new Store(kv, () => at('2026-12-30', '20:30'));
    s.replan();
    expect(missedDays(s.state.items, s.state.duty)).toEqual(['2026-12-30']);
  });
  it('關閉期間不記錄,重開後不補記', () => {
    const p = phone();
    p.store.saveSettings({ dutyCheck: false });
    p.go(addDays(T, 3), '09:00');
    p.store.saveSettings({ dutyCheck: true });
    p.go(addDays(T, 3), '20:00');
    expect(p.missed()).toEqual([addDays(T, 3)]);
  });
  it('自動規劃填入這個時段也算有設定', () => {
    const p = phone(at('2027-02-03', '08:00'));
    p.store.save(month());
    p.go('2027-02-03', '20:00');
    expect(p.missed()).toEqual([]);
    p.go('2027-02-04', '20:00');
    expect(p.missed()).toEqual(['2027-02-04']);
  });
  it('兩支手機的紀錄會合併;同步較晚到的行程可證明有設定', () => {
    expect(mergeDuty({ through: '2027-01-05', missed: ['2027-01-05'] }, { through: '2027-01-04', missed: ['2027-01-04'] }))
      .toEqual({ through: '2027-01-05', missed: ['2027-01-04', '2027-01-05'] });
    expect(missedDays([item({ placedAt: at(T, '10:00').getTime() })], { through: T, missed: [T] })).toEqual([]);
  });
});

describe('時段進行中的補登', () => {
  const say = (time: string) => applyActions([], parseCommand('今天七點跑步一小時', T), S, at(T, time), T);
  it('19:40 還可以排 19:00 的行程,20:00 後不行', () => {
    expect(say('19:40').changes.length).toBe(1);
    expect(say('20:00').changes).toEqual([]);
  });
});
