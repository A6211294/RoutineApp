import { addDays } from '../../src/core/time';
import { DEFAULT_SETTINGS, type Item } from '../../src/core/types';

export const S = { ...DEFAULT_SETTINGS };
let n = 0;
export const item = (p: Partial<Item> = {}): Item => ({
  id: `t${++n}`, date: '2027-01-04', startMin: 19 * 60, durationMin: 60, title: '跑步', category: '運動',
  source: 'manual', status: 'planned', remind: true, updatedAt: 1, ...p,
});
export const memKV = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};
/** 一個月的紀錄:週一三五 19:00 跑步、週二 20:00 讀書 2 小時、週六 18:30 看電影,2027-01-04 是星期一 */
export function month(start = '2027-01-04', days = 30): Item[] {
  const out: Item[] = [];
  for (let k = 0; k < days; k++) {
    const date = addDays(start, k);
    const w = new Date(`${date}T12:00:00`).getDay();
    if ([1, 3, 5].includes(w)) out.push(item({ date }));
    if (w === 2) out.push(item({ date, startMin: 1200, durationMin: 120, title: '讀書', category: '學習' }));
    if (w === 6) out.push(item({ date, startMin: 1110, durationMin: 120, title: '看電影', category: '休閒' }));
  }
  return out;
}
export const at = (date: string, time = '12:00') => new Date(`${date}T${time}:00`);
