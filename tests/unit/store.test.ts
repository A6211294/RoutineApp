import type { Item } from '../../src/core/types';
import { describe, expect, it } from 'vitest';
import { Store, supersedes } from '../../src/core/store';
import { at, item, memKV, month } from './helpers';

/** 排除自動保留的學習時段 */
const own = (items: Item[]) => items.filter((i) => !i.needsTitle);

describe('儲存與合併', () => {
  it('重新開啟後資料還在,內容損毀時不會當掉', () => {
    const kv = memKV();
    new Store(kv).save([item()]);
    expect(own(new Store(kv).state.items).length).toBe(1);
    kv.setItem('routine.state.v1', '{壞掉');
    expect(new Store(kv).state.items).toEqual([]);
  });
  it('以較新的修改為準,但使用者動過的優先於系統建議', () => {
    const user = item({ id: 'a', source: 'auto', deleted: true, updatedAt: 5 });
    const auto = item({ id: 'a', source: 'auto', updatedAt: 9 });
    expect(supersedes(auto, user)).toBe(false);
    expect(supersedes(user, auto)).toBe(true);
    expect(supersedes(item({ updatedAt: 2 }), item({ updatedAt: 1 }))).toBe(true);
    expect(supersedes(item({ updatedAt: 1 }), item({ updatedAt: 1 }))).toBe(false);
  });
  it('復原刪除的自動建議會視為已接受', () => {
    const now = at('2027-02-03');
    const s = new Store(memKV(), () => now);
    s.save(month());
    const auto = s.state.items.find((i) => i.source === 'auto')!;
    s.save([{ ...auto, deleted: true }]);
    s.save([auto]);
    const back = s.state.items.find((i) => i.id === auto.id)!;
    expect(back.source).toBe('manual');
    expect(back.deleted).toBeFalsy();
  });
  it('舊的雲端資料不會蓋掉本機較新的資料', () => {
    const s = new Store(memKV(), () => at('2027-01-04'));
    s.save([item({ id: 'x', title: '新' })]);
    s.applyRemote([item({ id: 'x', title: '舊', updatedAt: 1 }), item({ id: 'y' })]);
    expect(s.state.items.find((i) => i.id === 'x')!.title).toBe('新');
    expect(own(s.state.items).length).toBe(2);
    expect(own(s.localAhead([])).length).toBe(2);
  });
});
