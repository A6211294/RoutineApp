import { describe, expect, it } from 'vitest';
import { applyActions } from '../../src/core/assistant';
import { inRange } from '../../src/core/analysis';
import { parseCommand } from '../../src/core/parser';
import { learnHabits } from '../../src/core/planner';
import { buildReminders } from '../../src/core/reminders';
import { validate } from '../../src/core/rules';
import { Store } from '../../src/core/store';
import { buildStudyAlarms, STUDY_TITLE, studyChanges, studyFilled, studySlot } from '../../src/core/study';
import { addDays } from '../../src/core/time';
import type { Item, Settings } from '../../src/core/types';
import { at, item, memKV, month, S } from './helpers';

const MON = '2027-01-04';
const WED = '2027-01-06';
const plan = (items: Item[], time = '12:00', date = MON, s: Settings = S) => studyChanges(items, s, at(date, time), date);
const merge = (items: Item[], c: Item[]) => [...items.filter((i) => !c.some((x) => x.id === i.id)), ...c];
const on = (c: Item[], date: string) => c.filter((i) => i.date === date && !i.deleted).map((i) => [i.startMin, i.durationMin]);
const clock = (ms: number) => { const d = new Date(ms); return `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };

function phone(date = MON, time = '12:00') {
  let now = at(date, time);
  const store = new Store(memKV(), () => now);
  store.replan();
  return { store, go: (d: string, t: string) => { now = at(d, t); store.replan(); }, live: (d: string) => store.state.items.filter((i) => i.date === d && !i.deleted) };
}

describe('平日學習時段', () => {
  it('週三 21:00 起,其餘平日 22:00 起,週末沒有', () => {
    const c = plan([]);
    expect([0, 1, 2, 3, 4, 5, 6].map((n) => on(c, addDays(MON, n)))).toEqual([
      [[1320, 120]], [[1320, 120]], [[1260, 180]], [[1320, 120]], [[1320, 120]], [], [],
    ]);
    expect(c.length).toBe(15);
    expect(c.every((i) => i.category === '學習' && i.needsTitle && i.title === STUDY_TITLE)).toBe(true);
  });
  it('重跑沒有變更,當天時間經過也不會移動', () => {
    const items = plan([]);
    expect(plan(items)).toEqual([]);
    expect(plan(items, '22:40')).toEqual([]);
    expect(plan(items, '23:50')).toEqual([]);
  });
  it('被其他行程佔用時用剩下的空檔,不足 1 小時就不排', () => {
    expect(on(plan([item({ startMin: 1290, durationMin: 60, title: '聚餐', category: '社交' })]), MON)).toEqual([[1350, 90]]);
    expect(on(plan([item({ startMin: 1320, durationMin: 90, title: '聚餐', category: '社交' })]), MON)).toEqual([]);
  });
  it('自己排了學習就收掉待填寫的,刪掉後再補回', () => {
    const p = phone();
    p.store.save([item({ id: 'mine', startMin: 1320, durationMin: 60, title: '英文', category: '學習' })]);
    expect(p.live(MON).map((i) => i.title)).toEqual(['英文']);
    p.store.save([{ ...p.live(MON)[0], deleted: true }]);
    expect(p.live(MON).map((i) => i.title)).toEqual([STUDY_TITLE]);
  });
  it('填寫後保留內容,分類固定為學習;刪除後不再補上', () => {
    const p = phone();
    p.store.save([{ ...p.live(WED)[0], title: 'Excel', category: '其他' }]);
    expect(p.live(WED)[0]).toMatchObject({ title: 'Excel', category: '學習', needsTitle: false });
    p.go(MON, '13:00');
    expect(p.live(WED).map((i) => i.title)).toEqual(['Excel']);
    p.store.save([{ ...p.live(WED)[0], deleted: true }]);
    p.go(MON, '14:00');
    expect(p.live(WED)).toEqual([]);
    expect(studyFilled(p.store.state.items, WED, studySlot(WED, S)!)).toBe(false);
  });
  it('關閉功能時收掉待填寫的,已填寫的保留,再打開會補回', () => {
    const p = phone();
    p.store.save([{ ...p.live(WED)[0], title: 'Excel' }]);
    p.store.saveSettings({ studySlots: false });
    expect(p.store.state.items.filter((i) => !i.deleted).map((i) => i.title)).toEqual(['Excel']);
    p.store.saveSettings({ studySlots: true });
    expect(p.live(MON).length).toBe(1);
  });
  it('就寢時間提早時縮短或不排', () => {
    expect(on(plan([], '12:00', MON, { ...S, bedMin: 1380 }), MON)).toEqual([[1320, 60]]);
    expect(studySlot(MON, { ...S, bedMin: 1350 })).toBeNull();
  });
  it('其他分類不能排進保留時段,學習可以', () => {
    const items = plan([]);
    const d = { date: MON, startMin: 1320, durationMin: 60, title: 'x' };
    expect(validate(items, { ...d, category: '休閒' }, S)).toMatch('保留給學習');
    expect(validate(items, { ...d, category: '學習' }, S)).toBeNull();
    const say = (t: string) => applyActions(items, parseCommand(t, MON), S, at(MON, '12:00'), MON);
    expect(say('今天晚上十點背英文一小時').changes[0]).toMatchObject({ startMin: 1320, category: '學習' });
    expect(say('今天晚上十點看電影一小時').changes).toEqual([]);
  });
  it('優先於第二個月的習慣建議,且兩者不會互相拉扯', () => {
    const late = month().map((i) => ({ ...i, startMin: 1320, durationMin: 60 }));
    const p = phone('2027-02-03', '12:00');
    p.store.applyRemote(late);
    p.go('2027-02-03', '12:01');
    const live = p.store.state.items.filter((i) => !i.deleted && i.date >= '2027-02-03');
    expect(live.filter((i) => i.date === '2027-02-08').map((i) => i.title)).toEqual([STUDY_TITLE]);
    expect(live.filter((i) => i.date === '2027-02-06').map((i) => i.title)).toEqual(['看電影']);
    const before = JSON.stringify(p.store.state.items);
    p.go('2027-02-03', '12:02');
    expect(JSON.stringify(p.store.state.items)).toBe(before);
  });
  it('待填寫的不算進統計與習慣,提醒會請使用者填寫', () => {
    const past = [0, 7, 14, 21].map((n) => ({ ...plan([])[0], id: `study-${addDays(MON, n)}`, date: addDays(MON, n) }));
    expect(inRange(past, MON, '2027-02-01')).toEqual([]);
    expect(learnHabits([...month(), ...past], '2027-02-03').some((h) => h.title === STUDY_TITLE)).toBe(false);
    expect(buildReminders(plan([]), S, at(MON), MON)[0].body).toMatch('點開填寫');
  });
});

describe('學習休息鬧鐘', () => {
  const alarms = (i: Partial<Item>, time = '12:00', s: Settings = S) =>
    buildStudyAlarms([item({ category: '學習', title: '英文', ...i })], s, at(MON, time), MON).map((a) => `${clock(a.at)} ${a.title}`);
  it('每 50 分鐘休息,10 分鐘後回到學習,任何時段都一樣', () => {
    expect(alarms({ startMin: 1260, durationMin: 180 })).toEqual([
      '21:50 休息 10 分鐘', '22:00 回到學習', '22:50 休息 10 分鐘', '23:00 回到學習', '23:50 休息 10 分鐘',
    ]);
    expect(alarms({ date: '2027-01-09', startMin: 1110, durationMin: 90 })).toEqual(['19:20 休息 10 分鐘', '19:30 回到學習']);
    expect(alarms({ startMin: 1140, durationMin: 60 })).toEqual(['19:50 休息 10 分鐘']);
  });
  it('進行中只留還沒到的', () => {
    expect(alarms({ startMin: 1140, durationMin: 120 }, '19:55')).toEqual(['20:00 回到學習', '20:50 休息 10 分鐘']);
  });
  it('其他分類、完成、略過、刪除或關閉時不響', () => {
    for (const x of [{ category: '運動' as const }, { status: 'done' as const }, { status: 'skipped' as const }, { deleted: true }]) expect(alarms(x)).toEqual([]);
    expect(alarms({}, '12:00', { ...S, studyAlarm: false })).toEqual([]);
  });
  it('待填寫的學習時段也會響', () => {
    const a = buildStudyAlarms(merge([], plan([])), S, at(MON), MON);
    expect(a.slice(0, 3).map((x) => clock(x.at))).toEqual(['22:50', '23:00', '23:50']);
    expect(a[0].body).toBe('「學習」已經 50 分鐘，23:00 再繼續。');
  });
});
