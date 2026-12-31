import { dutyApplies, dutyMet, DUTY_TO, isActive, mergeDuty, type DutyLog } from './duty';
import { planChanges } from './planner';
import { isStudySlotItem, STUDY_TITLE, studyChanges } from './study';
import { addDays, toDateStr } from './time';
import { DEFAULT_SETTINGS, type Item, type Settings } from './types';

export interface State {
  items: Item[];
  settings: Settings;
  duty?: DutyLog;
}

export interface KV {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

const KEY = 'routine.state.v1';

const isUserTouched = (i: Item) =>
  !i.systemDeleted && !(i.source === 'auto' && i.status === 'planned' && !i.deleted);

/** a 是否應該取代 b。使用者動過的版本優先於系統產生的，其餘以較新的為準 */
export function supersedes(a: Item, b: Item | undefined): boolean {
  if (!b) return true;
  const ta = isUserTouched(a);
  if (ta !== isUserTouched(b)) return ta;
  return a.updatedAt > b.updatedAt;
}

/** 學習時段的行程必須是「學習」；填了內容就不再是待填寫 */
function settle(i: Item): Item {
  const filled = i.needsTitle && i.title.trim() !== STUDY_TITLE ? { ...i, needsTitle: false } : i;
  return isStudySlotItem(filled) ? { ...filled, category: '學習' } : filled;
}

export interface LocalChange {
  items: Item[];
  settings?: Settings;
  duty?: DutyLog;
}

export class Store {
  state: State;
  private listeners = new Set<() => void>();
  /** 本機變更時呼叫，雲端同步掛在這裡 */
  onLocalChange: ((c: LocalChange) => void) | null = null;

  constructor(private kv: KV, private clock: () => Date = () => new Date()) {
    this.state = this.load();
  }

  private load(): State {
    try {
      const raw = JSON.parse(this.kv.getItem(KEY) ?? 'null');
      if (raw && Array.isArray(raw.items)) {
        return { items: raw.items, settings: { ...DEFAULT_SETTINGS, ...raw.settings }, duty: raw.duty };
      }
    } catch {
      // 內容損毀時從空白開始，登入後會由雲端補回
    }
    return { items: [], settings: { ...DEFAULT_SETTINGS } };
  }

  private commit(next: State) {
    this.state = next;
    this.kv.setItem(KEY, JSON.stringify(next));
    this.listeners.forEach((l) => l());
  }

  subscribe = (l: () => void) => {
    this.listeners.add(l);
    return () => void this.listeners.delete(l);
  };
  getState = () => this.state;
  now = () => this.clock();
  today = () => toDateStr(this.clock());

  private merge(changes: Item[]): Item[] {
    const map = new Map(this.state.items.map((i) => [i.id, i]));
    for (const c of changes) map.set(c.id, c);
    return [...map.values()];
  }

  /** 使用者（或助理代為）修改 */
  save(changes: Item[]) {
    if (!changes.length) return;
    // 先結算已過的截止時間,之後的修改才不會影響當天的紀錄
    this.checkDuty();
    const now = this.clock().getTime();
    const before = new Map(this.state.items.map((i) => [i.id, i]));
    const stamped = changes.map((raw): Item => {
      const c = settle(raw);
      const old = before.get(c.id);
      const stays =
        old && isActive(old) && old.date === c.date && old.startMin === c.startMin && old.durationMin === c.durationMin;
      const next = { ...c, updatedAt: now, systemDeleted: false, placedAt: stays || !isActive(c) ? old?.placedAt : now };
      // 使用者碰過的自動建議視為已接受
      return isUserTouched(next) ? next : { ...next, source: 'manual' };
    });
    this.commit({ ...this.state, items: this.merge(stamped) });
    this.onLocalChange?.({ items: stamped });
    this.replan();
  }

  saveSettings(patch: Partial<Settings>) {
    this.checkDuty();
    const settings = { ...this.state.settings, ...patch, updatedAt: this.clock().getTime() };
    this.commit({ ...this.state, settings });
    this.onLocalChange?.({ items: [], settings });
    this.replan();
  }

  /** 先排學習時段，再做第二個月起的自動規劃;沒有變更時不做事 */
  replan() {
    this.checkDuty();
    this.applyPlan(studyChanges(this.state.items, this.state.settings, this.clock(), this.today()));
    this.applyPlan(planChanges(this.state.items, this.state.settings, this.clock(), this.today()));
  }

  private applyPlan(changes: Item[]) {
    if (!changes.length) return;
    this.commit({ ...this.state, items: this.merge(changes) });
    this.onLocalChange?.({ items: changes });
  }

  /** 結算每一個已過 20:00 的日子，沒有設定行程的列入異常清單 */
  checkDuty() {
    const now = this.clock();
    const today = this.today();
    const last = now.getHours() * 60 + now.getMinutes() >= DUTY_TO ? today : addDays(today, -1);
    const { duty, settings, items } = this.state;
    if (duty && duty.through >= last) return;
    const missed = [...(duty?.missed ?? [])];
    // 第一次啟用時從現在開始算，不追溯以前的日子
    if (duty) {
      for (let d = addDays(duty.through, 1); d <= last; d = addDays(d, 1)) {
        if (dutyApplies(d, settings) && !dutyMet(items, d)) missed.push(d);
      }
    }
    const next: DutyLog = { through: last, missed };
    this.commit({ ...this.state, duty: next });
    this.onLocalChange?.({ items: [], duty: next });
  }

  applyRemoteDuty(remote: DutyLog) {
    this.commit({ ...this.state, duty: mergeDuty(this.state.duty, remote) });
  }

  /** 套用雲端資料，只接受該取代本機的版本 */
  applyRemote(remote: Item[], settings?: Settings) {
    const map = new Map(this.state.items.map((i) => [i.id, i]));
    const accepted = remote.filter((r) => supersedes(r, map.get(r.id)));
    const newer = settings && settings.updatedAt > this.state.settings.updatedAt ? settings : null;
    if (!accepted.length && !newer) return;
    this.commit({
      ...this.state,
      items: this.merge(accepted),
      settings: newer ? { ...DEFAULT_SETTINGS, ...newer } : this.state.settings,
    });
  }

  /** 本機有而雲端沒有、或本機較新的項目 */
  localAhead(remote: Item[]): Item[] {
    const map = new Map(remote.map((i) => [i.id, i]));
    return this.state.items.filter((i) => supersedes(i, map.get(i.id)));
  }
}
