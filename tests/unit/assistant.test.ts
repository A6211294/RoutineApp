import { describe, expect, it } from 'vitest';
import { applyActions, type Action } from '../../src/core/assistant';
import { parseCommand } from '../../src/core/parser';
import { planChanges } from '../../src/core/planner';
import { buildPrompt, parseResponse } from '../../src/services/gemini';
import { at, item, month, S } from './helpers';

const T = '2027-01-04'; // 星期一
const p = (s: string) => parseCommand(s, T);
const add = (title: string, date: string, start?: string, durationMin?: number) => ({ type: 'add', title, date, start, durationMin });
const run = (items: ReturnType<typeof item>[], actions: Action[], time = '12:00', date = T) => applyActions(items, actions, S, at(date, time), date);

describe('中文指令解析', () => {
  it.each([
    ['明天晚上七點跑步一小時', [add('跑步', '2027-01-05', '19:00', 60)]],
    ['幫我安排今晚8點半看書一個半小時', [add('看書', T, '20:30', 90)]],
    ['週六看電影兩小時', [add('看電影', '2027-01-09', undefined, 120)]],
    ['下週三19:30上英文課', [add('上英文課', '2027-01-13', '19:30')]],
    ['後天晚上七點到九點打羽球', [add('打羽球', '2027-01-06', '19:00', 120)]],
    ['我想要在1月20日晚上六點半跟朋友聚餐2小時', [expect.objectContaining({ date: '2027-01-20', start: '18:30', durationMin: 120 })]],
    ['明天七點一起吃飯', [add('一起吃飯', '2027-01-05', '19:00')]],
    ['今天七點二十分散步', [add('散步', T, '19:20')]],
    ['明天有氧運動', [add('有氧運動', '2027-01-05')]],
    ['明天八點排球1小時', [add('排球', '2027-01-05', '20:00', 60)]],
    ['明天晚上七點，去跑步', [add('跑步', '2027-01-05', '19:00')]],
    ['明天跑步，晚上八點，兩小時', [add('跑步', '2027-01-05', '20:00', 120)]],
    ['讀書30分鐘', [add('讀書', T, undefined, 30)]],
  ])('%s', (s, want) => expect(p(s)).toEqual(want));

  it('聽寫常見的語助詞、空格、七點鐘不會變成行程名稱', () => {
    const one = (t: string) => parseCommand(t, T).map((a) => [a.title, a.date, a.start, a.durationMin]);
    expect(one('嗯，明天晚上7點要跑步。')).toEqual([['跑步', '2027-01-05', '19:00', undefined]]);
    expect(one('那個，幫我排明天晚上八點看書兩個小時，謝謝。')).toEqual([['看書', '2027-01-05', '20:00', 120]]);
    expect(one('呃明天晚上七點我要去跑步，大概一個小時。')).toEqual([['跑步', '2027-01-05', '19:00', 60]]);
    expect(one('明天晚上 7:30 跑步 1 小時')).toEqual([['跑步', '2027-01-05', '19:30', 60]]);
    expect(one('明天晚上七點鐘跑步')).toEqual([['跑步', '2027-01-05', '19:00', undefined]]);
  });
  it('一句話多件事,後面沿用日期', () => {
    expect(p('明天晚上七點跑步一小時，然後八點讀書兩小時')).toEqual([
      add('跑步', '2027-01-05', '19:00', 60), add('讀書', '2027-01-05', '20:00', 120),
    ]);
  });
  it('重複性的安排', () => {
    expect(p('每週三晚上七點瑜伽').map((a) => a.date)).toEqual(['2027-01-06', '2027-01-13', '2027-01-20', '2027-01-27']);
    expect(p('每天九點讀書').length).toBe(7);
  });
  it('刪除、修改、完成、查詢', () => {
    expect(p('取消明天的跑步')).toEqual([{ type: 'delete', title: '跑步', fromDate: '2027-01-05', fromStart: undefined }]);
    expect(p('把週三的跑步改到週四晚上八點')).toEqual([expect.objectContaining({ type: 'update', title: '跑步', fromDate: '2027-01-06', date: '2027-01-07', start: '20:00' })]);
    expect(p('跑步做完了')).toEqual([expect.objectContaining({ type: 'complete', title: '跑步', fromDate: T })]);
    expect(p('明天有什麼行程')).toEqual([{ type: 'query', date: '2027-01-05' }]);
  });
  it('只說「取消明天的行程」時不會整天刪掉', () => {
    const out = run([item({ date: '2027-01-05' })], p('取消明天的行程'));
    expect(out.changes).toEqual([]);
  });
});

describe('執行動作', () => {
  it('新增後可以完整復原', () => {
    const out = run([], p('明天晚上七點跑步一小時'));
    expect(out.changes[0]).toMatchObject({ title: '跑步', startMin: 1140, durationMin: 60, source: 'ai', category: '運動' });
    expect(out.undo[0]).toMatchObject({ id: out.changes[0].id, deleted: true });
  });
  it('太長會拆段,太短補成 1 小時', () => {
    expect(run([], p('明天七點讀書三小時')).changes.map((c) => c.durationMin)).toEqual([180]);
    const long = run([], p('明天晚上六點讀書六小時'));
    expect(long.changes.map((c) => [c.startMin, c.durationMin])).toEqual([[1080, 300], [1380, 60]]);
    expect(long.lines.join()).toMatch('拆成 2 段');
    expect(run([], p('明天七點讀書30分鐘')).changes[0].durationMin).toBe(60);
  });
  it('撞期時不寫入並建議空檔;拆段放不下時整筆不寫入', () => {
    const busy = [item({ date: '2027-01-05' })];
    const out = run(busy, p('明天七點讀書'));
    expect(out.changes).toEqual([]);
    expect(out.lines[0]).toMatch(/重疊.*18:00/);
    expect(run([], p('明天七點讀書六小時')).changes).toEqual([]);
  });
  it('沒說時間就找空檔,已過的時間不排', () => {
    expect(run([item({ startMin: 1080 })], p('今天跑步')).changes[0].startMin).toBe(1140);
    expect(run([], p('今天跑步'), '20:10').changes[0].startMin).toBe(1230);
    expect(run([], p('今天七點跑步'), '20:10').changes).toEqual([]);
  });
  it('修改會檢查衝突,刪除沒說日期只動最近一筆', () => {
    const a = item({ date: '2027-01-05' });
    const b = item({ date: '2027-01-06' });
    expect(run([a, b], p('取消跑步')).changes.map((c) => c.id)).toEqual([a.id]);
    expect(run([a], p('把明天的跑步改到八點')).changes[0].startMin).toBe(1200);
    const c = item({ date: '2027-01-05', startMin: 1200, title: '讀書' });
    expect(run([a, c], p('把明天的跑步改到八點')).changes).toEqual([]);
  });
  it('自動建議移到別天後,原日期不會再被補上', () => {
    const day = '2027-02-03';
    const items = month();
    const auto = planChanges(items, S, at(day), day);
    const all = [...items, ...auto];
    const t = auto.find((i) => i.date === '2027-02-08')!;
    const out = run(all, [{ type: 'update', id: t.id, date: '2027-02-11' }], '12:00', day);
    const next = [...all.filter((i) => !out.changes.some((c) => c.id === i.id)), ...out.changes];
    expect(next.filter((i) => !i.deleted && i.date === '2027-02-11').length).toBe(1);
    expect(planChanges(next, S, at(day), day)).toEqual([]);
  });
});

describe('Gemini 回覆', () => {
  it('過濾不合法內容', () => {
    const r = parseResponse(JSON.stringify({ reply: '', actions: [{ type: 'drop' }, null, { type: 'add', title: ' 跑步 ', durationMin: -5, date: 3 }] }));
    expect(r.actions).toEqual([{ type: 'add', title: '跑步' }]);
    expect(() => parseResponse('不是 JSON')).toThrow();
  });
  it('捏造的時間、日期、分類不會寫進資料', () => {
    expect(run([], [{ type: 'add', title: 'x', date: T, start: '99:99' }]).changes).toEqual([]);
    expect(run([], [{ type: 'add', title: 'x', date: '2027-01-05', start: '03:00' }]).changes).toEqual([]);
    expect(run([], [{ type: 'add', title: '跑步', date: '2027-01-05', category: '亂寫' }]).changes[0].category).toBe('運動');
    expect(run([item()], [{ type: 'delete', id: '不存在' }]).changes).toEqual([]);
  });
  it('提示只包含未來 14 天', () => {
    const s = buildPrompt([item({ date: '2027-01-05', title: '看牙醫' }), item({ date: '2026-12-01', title: '舊事' })], S, at(T), T);
    expect(s).toContain('看牙醫');
    expect(s).not.toContain('舊事');
  });
});
