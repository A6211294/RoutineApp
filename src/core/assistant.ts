import { learnHabits } from './planner';
import { dayItems, findFreeSlot, guessCategory, splitDuration, validate } from './rules';
import { fmtDate, fmtTime, isDateStr, parseTime } from './time';
import { CATEGORIES, MAX_DURATION, MIN_DURATION, type Category, type Item, type Settings } from './types';

/** 助理（Gemini 或內建規則）輸出的動作。時間一律是 HH:MM 字串 */
export interface Action {
  type: 'add' | 'update' | 'delete' | 'complete' | 'query';
  /** 既有行程的 id;沒有時用 date/title/start 尋找 */
  id?: string;
  title?: string;
  date?: string;
  start?: string;
  /** 改時間時，用來指出原本是哪一個 */
  fromDate?: string;
  fromStart?: string;
  durationMin?: number;
  category?: string;
}

export interface Outcome {
  /** 要寫入的項目 */
  changes: Item[];
  /** 復原時要寫回的內容 */
  undo: Item[];
  lines: string[];
  ok: boolean;
}

const newId = () => crypto.randomUUID();

function locate(items: Item[], a: Action, today: string): Item[] {
  if (a.id) {
    const hit = items.find((i) => i.id === a.id && !i.deleted);
    if (hit) return [hit];
  }
  const start = parseTime(a.fromStart);
  const title = a.title?.replace(/\s/g, '');
  if (!a.fromDate && start === null && !title) return [];
  let hits = items.filter(
    (i) =>
      !i.deleted && i.date >= today &&
      (!a.fromDate || i.date === a.fromDate) &&
      (start === null || i.startMin === start) &&
      (!title || i.title.replace(/\s/g, '').includes(title) || title.includes(i.title.replace(/\s/g, ''))),
  );
  hits = hits.sort((x, y) => (x.date + fmtTime(x.startMin)).localeCompare(y.date + fmtTime(y.startMin)));
  // 沒說日期時取最近的一筆
  return a.fromDate ? hits : hits.slice(0, 1);
}

const span = (i: { startMin: number; durationMin: number }) =>
  `${fmtTime(i.startMin)} 到 ${fmtTime(i.startMin + i.durationMin)}`;

export function applyActions(
  items: Item[], actions: Action[], settings: Settings, now: Date, today: string,
): Outcome {
  let work = [...items];
  const original = new Map(items.map((i) => [i.id, i]));
  const changed = new Map<string, Item>();
  const lines: string[] = [];
  let ok = true;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const fail = (m: string) => {
    ok = false;
    lines.push(m);
  };
  const put = (i: Item) => {
    const next = { ...i, updatedAt: now.getTime() };
    work = [...work.filter((x) => x.id !== i.id), next];
    changed.set(i.id, next);
  };

  for (const a of actions) {
    if (a.type === 'query') {
      const date = isDateStr(a.date) ? a.date : today;
      const list = dayItems(work, date);
      lines.push(
        list.length
          ? `${fmtDate(date, today)}有 ${list.length} 個行程：${list.map((i) => `${span(i)} ${i.title}`).join('、')}。`
          : `${fmtDate(date, today)}還沒有安排。`,
      );
      continue;
    }

    if (a.type === 'add') {
      const title = a.title?.trim().slice(0, 60);
      if (!title) {
        fail('我沒聽出要做什麼事，請再說一次，例如「明天七點跑步一小時」。');
        continue;
      }
      const date = isDateStr(a.date) ? a.date : today;
      if (date < today) {
        fail(`${fmtDate(date)}已經過了，沒有新增「${title}」。`);
        continue;
      }
      const category = (CATEGORIES as readonly string[]).includes(a.category ?? '')
        ? (a.category as Category)
        : guessCategory(title);
      const habit = learnHabits(work, today).find((h) => h.title === title);
      const asked = Number.isFinite(a.durationMin) ? Number(a.durationMin) : undefined;
      const parts = splitDuration(asked ?? habit?.durationMin ?? MIN_DURATION);
      if (asked !== undefined && asked < MIN_DURATION) lines.push('每個項目最少 1 小時，已改成 1 小時。');
      if (parts.length > 1) lines.push(`每個項目最多 ${MAX_DURATION / 60} 小時，已把「${title}」拆成 ${parts.length} 段。`);

      const notBefore = date === today ? nowMin : 0;
      let start = parseTime(a.start);
      if (a.start && start === null) {
        fail(`「${title}」的時間我沒聽懂，請再說一次。`);
        continue;
      }
      // 還在進行中的時段仍可補登，已經結束的不行
      if (start !== null && date === today && start + parts[0] <= nowMin) {
        fail(`今天 ${fmtTime(start)} 已經過了，沒有新增「${title}」。`);
        continue;
      }
      const batch: Item[] = [];
      let error: string | null = null;
      let cursor = start;
      for (const durationMin of parts) {
        const at =
          cursor ??
          findFreeSlot([...work, ...batch], date, durationMin, settings, { notBefore, prefer: habit?.startMin, category });
        if (at === null) {
          error = `${fmtDate(date, today)}下班後已經沒有足夠的空檔。`;
          break;
        }
        const draft = { date, startMin: at, durationMin, title, category };
        error = validate([...work, ...batch], draft, settings);
        if (error) break;
        batch.push({
          ...draft, id: newId(), source: 'ai', status: 'planned', remind: true, updatedAt: now.getTime(),
        });
        if (start !== null) cursor = at + durationMin;
      }
      if (error) {
        const free = start === null ? null : findFreeSlot(work, date, parts[0], settings, { notBefore, category });
        fail(`沒有新增「${title}」：${error}${free !== null ? `${fmtTime(free)} 有空，要改排那時嗎?` : ''}`);
        continue;
      }
      batch.forEach(put);
      lines.push(`已安排 ${fmtDate(date, today)} ${batch.map(span).join('、')} ${title}。`);
      continue;
    }

    const hits = locate(work, a, today);
    if (!hits.length) {
      fail(a.title ? `找不到「${a.title}」這個行程。` : '找不到符合的行程，請說出日期或名稱。');
      continue;
    }

    if (a.type === 'delete') {
      hits.forEach((i) => put({ ...i, deleted: true, systemDeleted: false }));
      lines.push(`已取消 ${hits.map((i) => `${fmtDate(i.date, today)} ${fmtTime(i.startMin)} ${i.title}`).join('、')}。`);
      continue;
    }

    if (hits.length > 1) {
      fail(`符合的行程有 ${hits.length} 個(${hits.map((i) => `${fmtTime(i.startMin)} ${i.title}`).join('、')}),請說清楚是哪一個。`);
      continue;
    }
    const target = hits[0];

    if (a.type === 'complete') {
      put({ ...target, status: 'done' });
      lines.push(`已把「${target.title}」標記為完成。`);
      continue;
    }

    const startMin = a.start ? parseTime(a.start) : target.startMin;
    const date = a.date ?? target.date;
    const durationMin = a.durationMin ?? target.durationMin;
    if (startMin === null || !isDateStr(date)) {
      fail('要改成的時間我沒聽懂，請再說一次。');
      continue;
    }
    if (date < today || (date === today && startMin + durationMin <= nowMin)) {
      fail(`${fmtDate(date, today)} ${fmtTime(startMin)} 已經過了，沒有更改「${target.title}」。`);
      continue;
    }
    // 換日期時連同取代原本的自動建議，避免原日期又被補上
    const title = a.id && a.title?.trim() ? a.title.trim().slice(0, 60) : target.title;
    const draft = { id: target.id, date, startMin, durationMin, title, category: target.category };
    const error = validate(work, draft, settings);
    if (error) {
      fail(`沒有更改「${target.title}」：${error}`);
      continue;
    }
    for (const i of moveItem(target, { ...draft }, target.category)) put(i);
    lines.push(`已把「${title}」改到 ${fmtDate(date, today)} ${span(draft)}。`);
  }

  const undo = [...changed.keys()].map((id): Item => {
    const before = original.get(id);
    return before ?? { ...changed.get(id)!, deleted: true };
  });
  return { changes: [...changed.values()], undo, lines, ok };
}

/**
 * 修改既有行程。自動建議若被移到別天，原日期留下刪除標記,
 * 自動規劃才不會把同一個建議再補回來。
 */
export function moveItem(
  target: Item,
  next: { date: string; startMin: number; durationMin: number; title: string },
  category: Category,
): Item[] {
  if (target.source !== 'auto') return [{ ...target, ...next, id: target.id, category }];
  if (next.date === target.date) return [{ ...target, ...next, id: target.id, category, source: 'manual' }];
  const { autoTitle: _drop, ...rest } = target;
  return [
    { ...target, deleted: true, systemDeleted: false },
    { ...rest, ...next, id: newId(), category, source: 'manual' },
  ];
}
