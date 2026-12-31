import { describe, expect, it } from 'vitest';
import { findFreeSlot, guessCategory, splitDuration, validate } from '../../src/core/rules';
import { diffDays, isDateStr, parseTime } from '../../src/core/time';
import { item, S } from './helpers';

const d = (p = {}) => ({ date: '2027-01-04', startMin: 1140, durationMin: 60, title: 'x', ...p });

describe('新增行程的限制', () => {
  it('長度只接受 1 到 5 小時', () => {
    expect(validate([], d({ durationMin: 30 }), S)).toMatch('最少 1 小時');
    expect(validate([], d({ durationMin: 330 }), S)).toMatch('最多 5 小時');
    for (const durationMin of [60, 90, 120, 150, 180, 240, 300]) expect(validate([], d({ durationMin }), S)).toBeNull();
  });
  it('要在下班後、就寢前', () => {
    expect(validate([], d({ startMin: 1050 }), S)).toMatch('18:00');
    expect(validate([], d({ startMin: 1080 }), S)).toBeNull();
    expect(validate([], d({ startMin: 1380 }), S)).toBeNull();
    expect(validate([], d({ startMin: 1380, durationMin: 90 }), S)).toMatch('24:00');
  });
  it('平日與週末用各自的開始時間', () => {
    const s = { ...S, offWorkWeekend: 600 };
    expect(validate([], d({ date: '2027-01-09', startMin: 600 }), s)).toBeNull();
    expect(validate([], d({ startMin: 600 }), s)).not.toBeNull();
  });
  it('不能重疊,但可以緊接;略過、刪除與自己不算', () => {
    const a = item();
    expect(validate([a], d({ startMin: 1170 }), S)).toMatch('跑步');
    expect(validate([a], d({ startMin: 1200 }), S)).toBeNull();
    expect(validate([a], d({ startMin: 1080 }), S)).toBeNull();
    expect(validate([a], d({ id: a.id, startMin: 1170 }), S)).toBeNull();
    expect(validate([{ ...a, status: 'skipped' }], d(), S)).toBeNull();
    expect(validate([{ ...a, deleted: true }], d(), S)).toBeNull();
  });
  it('名稱與日期必須有效', () => {
    expect(validate([], d({ title: '  ' }), S)).toMatch('填寫');
    expect(validate([], d({ date: '2027-02-30' }), S)).toMatch('日期');
    expect(validate([], d({ startMin: NaN }), S)).toMatch('時間');
  });
});

describe('空檔與拆分', () => {
  it('找第一個空檔,優先用習慣時間', () => {
    expect(findFreeSlot([item({ startMin: 1080 })], '2027-01-04', 60, S)).toBe(1140);
    expect(findFreeSlot([], '2027-01-04', 60, S, { prefer: 1260 })).toBe(1260);
    expect(findFreeSlot([], '2027-01-04', 60, S, { notBefore: 1145 })).toBe(1170);
    expect(findFreeSlot([], '2027-01-04', 120, S, { notBefore: 1350 })).toBeNull();
  });
  it('拆出的每段都在 1 到 5 小時', () => {
    expect(splitDuration(300)).toEqual([300]);
    expect(splitDuration(330)).toEqual([270, 60]);
    expect(splitDuration(30)).toEqual([60]);
    for (let m = 1; m < 700; m++) for (const p of splitDuration(m)) expect(p >= 60 && p <= 300 && p % 30 === 0).toBe(true);
  });
  it('分類與時間工具', () => {
    expect(guessCategory('去健身房')).toBe('運動');
    expect(guessCategory('上英文課')).toBe('學習');
    expect(guessCategory('發呆')).toBe('其他');
    expect(diffDays('2026-12-31', '2027-01-01')).toBe(1);
    expect(isDateStr('2027-13-01')).toBe(false);
    expect(parseTime('24:30')).toBeNull();
    expect(parseTime('9:05')).toBe(545);
  });
});
