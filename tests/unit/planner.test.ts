import { describe, expect, it } from 'vitest';
import { byDate, byHour, getPhase, inRange } from '../../src/core/analysis';
import { byWeek, learnHabits, planChanges } from '../../src/core/planner';
import { Store } from '../../src/core/store';
import { addDays, weekdayOf } from '../../src/core/time';
import type { Item } from '../../src/core/types';
import { at, item, memKV, month, S } from './helpers';

const DAY31 = '2027-02-03'; // 起始日 + 30 天,星期三
const plan = (items: Item[], date = DAY31, time = '12:00', s = S) => planChanges(items, s, at(date, time), date);
const apply = (items: Item[], c: Item[]) => {
  const m = new Map(items.map((i) => [i.id, i]));
  c.forEach((i) => m.set(i.id, i));
  return [...m.values()];
};

describe('第一個月的分析', () => {
  it('階段從第一筆行程起算 30 天', () => {
    const items = month();
    expect(getPhase(items, '2027-01-04')).toMatchObject({ day: 1, learning: true, autoFrom: DAY31 });
    expect(getPhase(items, '2027-02-02')).toMatchObject({ day: 30, learning: true });
    expect(getPhase(items, DAY31).learning).toBe(false);
    expect(getPhase([item({ date: '2027-05-01' })], '2027-01-04').start).toBeNull();
  });
  it('跨鐘點的行程按分鐘分攤,總和不變', () => {
    const h = byHour([item({ startMin: 1170, durationMin: 90 })], 18, 24);
    expect(h.map((b) => b.total)).toEqual([0, 0.5, 1, 0, 0, 0]);
    const all = inRange(month(), '2027-01-01', '2027-02-28');
    const sum = (b: { total: number }[]) => b.reduce((s, x) => s + x.total, 0);
    expect(sum(byHour(all, 18, 24))).toBeCloseTo(sum(byDate(all, '2027-01-01', '2027-02-28')));
  });
  it('篩選星期並排除刪除與略過', () => {
    const a = [...month(), item({ status: 'skipped' }), item({ deleted: true })];
    expect(inRange(a, '2027-01-04', '2027-01-10').length).toBe(5);
    expect(inRange(a, '2027-01-04', '2027-01-10', 'weekend').length).toBe(1);
    expect(inRange(a, '2027-01-04', '2027-01-10', 2).map((i) => i.title)).toEqual(['讀書']);
  });
});

describe('習慣歸納', () => {
  it('找出每個星期幾的項目、時間與長度', () => {
    const h = learnHabits(month(), DAY31);
    expect(h.map((x) => [x.weekday, x.title, x.startMin, x.durationMin])).toEqual([
      [1, '跑步', 1140, 60], [2, '讀書', 1200, 120], [3, '跑步', 1140, 60], [5, '跑步', 1140, 60], [6, '看電影', 1110, 120],
    ]);
  });
  it('顯示時從週一排到週日，同一天依時間', () => {
    const extra = ['2027-01-10', '2027-01-17', '2027-01-24', '2027-01-31'].map((date) => item({ date, title: '洗衣' }));
    const early = ['2027-01-11', '2027-01-18', '2027-01-25', '2027-02-01'].map((date) => item({ date, startMin: 1080, title: '煮飯' }));
    expect(byWeek(learnHabits([...month(), ...extra, ...early], DAY31)).map((h) => [h.weekday, h.title])).toEqual([
      [1, '煮飯'], [1, '跑步'], [2, '讀書'], [3, '跑步'], [5, '跑步'], [6, '看電影'], [0, '洗衣'],
    ]);
  });
  it('只出現一次或低於一半的不算習慣', () => {
    const items = [...month(), item({ date: '2027-01-07', title: '洗衣' })];
    expect(learnHabits(items, DAY31).some((h) => h.title === '洗衣')).toBe(false);
    const twoOfFive = ['2027-01-07', '2027-01-14'].map((date) => item({ date, title: '洗衣' }));
    expect(learnHabits([...month(), ...twoOfFive], DAY31).some((h) => h.title === '洗衣')).toBe(false);
  });
});

describe('第二個月自動規劃', () => {
  it('第一個月內不自動規劃', () => {
    expect(plan(month(), '2027-02-02')).toEqual([]);
  });
  it('依習慣排滿未來 21 天,且符合所有規則', () => {
    const c = plan(month());
    expect(c.length).toBe(15);
    expect(c.every((i) => i.source === 'auto' && i.durationMin >= 60 && i.durationMin <= 120)).toBe(true);
    expect(new Set(c.map((i) => i.date)).size).toBe(15);
    expect(c.filter((i) => weekdayOf(i.date) === 2).every((i) => i.title === '讀書')).toBe(true);
  });
  it('重跑不會產生變更', () => {
    const items = apply(month(), plan(month()));
    expect(plan(items)).toEqual([]);
    expect(plan(items, DAY31, '18:30')).toEqual([]);
  });
  it('不蓋掉手動行程,也不重複同一件事', () => {
    const mine = [item({ date: '2027-02-08', title: '聚餐', durationMin: 120 }), item({ date: '2027-02-10', startMin: 1260 })];
    const c = plan([...month(), ...mine]);
    expect(c.some((i) => i.date === '2027-02-08' || i.date === '2027-02-10')).toBe(false);
  });
  it('刪除或改過的建議不會再出現', () => {
    let items = apply(month(), plan(month()));
    const target = items.find((i) => i.source === 'auto' && i.date === '2027-02-08')!;
    items = apply(items, [{ ...target, deleted: true }]);
    expect(plan(items)).toEqual([]);
    items = apply(items, [{ ...target, source: 'manual', startMin: 1260 }]);
    expect(plan(items)).toEqual([]);
  });
  it('關閉後收回未動過的建議,重開會補回', () => {
    const items = apply(month(), plan(month()));
    const off = plan(items, DAY31, '12:00', { ...S, autoPlan: false });
    expect(off.length).toBe(15);
    expect(off.every((i) => i.deleted && i.systemDeleted)).toBe(true);
    expect(plan(apply(items, off)).length).toBe(15);
  });
  it('當天已過的時段不排', () => {
    expect(plan(month(), DAY31, '20:00').some((i) => i.date === DAY31)).toBe(false);
  });
  it('習慣改變後,建議會跟著改', () => {
    let items = month();
    for (const n of [0, 7, 14, 21, 28]) items.push(item({ date: addDays('2027-02-03', n), startMin: 1260, title: '瑜伽' }));
    items = items.filter((i) => !(weekdayOf(i.date) === 3 && i.title === '跑步' && i.date > '2027-01-20'));
    const c = plan(items, '2027-03-04').filter((i) => weekdayOf(i.date) === 3);
    expect(new Set(c.map((i) => i.title))).toEqual(new Set(['瑜伽']));
  });
});

describe('連續使用三個月', () => {
  it('只靠自動規劃時習慣不會消失,資料也沒有重疊', () => {
    let now = at('2027-01-04', '08:00');
    const store = new Store(memKV(), () => now);
    store.save(month());
    for (let n = 0; n < 90; n++) {
      now = at(addDays('2027-01-04', n), '08:00');
      store.replan();
    }
    const live = store.state.items.filter((i) => !i.deleted && !i.needsTitle).sort((a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin);
    expect(live.filter((i) => i.date >= '2027-03-29' && i.date <= '2027-04-04').map((i) => i.title)).toEqual(['跑步', '讀書', '跑步', '跑步', '看電影']);
    for (let i = 1; i < live.length; i++) {
      if (live[i].date === live[i - 1].date) expect(live[i].startMin).toBeGreaterThanOrEqual(live[i - 1].startMin + live[i - 1].durationMin);
    }
  });
});
