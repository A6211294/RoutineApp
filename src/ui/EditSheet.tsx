import { useEffect, useRef, useState } from 'react';
import { moveItem } from '../core/assistant';
import { guessCategory, validate } from '../core/rules';
import { isStudySlotItem } from '../core/study';
import { fmtTime, startOfEvening } from '../core/time';
import { CATEGORIES, MAX_DURATION, MIN_DURATION, STEP, type Category, type Item, type Settings } from '../core/types';
import { catVar } from './category';

export type Editing = { kind: 'new'; date: string; startMin: number; category?: Category } | { kind: 'edit'; item: Item };

interface Props {
  editing: Editing;
  items: Item[];
  settings: Settings;
  today: string;
  now: Date;
  onClose: () => void;
  onSave: (changes: Item[], text: string) => void;
}

export function EditSheet({ editing, items, settings, today, now, onClose, onSave }: Props) {
  const item = editing.kind === 'edit' ? editing.item : null;
  const [title, setTitle] = useState(item && !item.needsTitle ? item.title : '');
  const [category, setCategory] = useState<Category | null>(item?.category ?? (editing as { category?: Category }).category ?? null);
  const [date, setDate] = useState(item?.date ?? (editing as { date: string }).date);
  const [startMin, setStart] = useState(item?.startMin ?? (editing as { startMin: number }).startMin);
  const [chosen, setDuration] = useState(item?.durationMin ?? MIN_DURATION);
  const [remind, setRemind] = useState(item?.remind ?? true);
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const locked = !!item && isStudySlotItem(item);
  const cat = category ?? guessCategory(title);

  useEffect(() => {
    if (!item || item.needsTitle) titleRef.current?.focus();
  }, [item]);

  const evening = date ? startOfEvening(date, settings) : settings.offWorkWeekday;
  const starts: number[] = [];
  for (let m = Math.ceil(evening / STEP) * STEP; m + MIN_DURATION <= settings.bedMin; m += STEP) starts.push(m);
  if (!starts.includes(startMin)) starts.unshift(startMin);

  const lengths: number[] = [];
  // 只列出就寢前能結束的長度
  for (let m = MIN_DURATION; m <= MAX_DURATION && (m === MIN_DURATION || startMin + m <= settings.bedMin); m += STEP) lengths.push(m);
  // 開始時間改晚後，原本選的長度放不下就縮短到最長可選的
  const durationMin = Math.min(chosen, lengths[lengths.length - 1]);
  if (!lengths.includes(durationMin)) lengths.unshift(durationMin);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const draft = { id: item?.id, date, startMin, durationMin, title: title.trim(), category: cat };
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const moved = !item || item.date !== date || item.startMin !== startMin;
    const err =
      validate(items, draft, settings) ??
      (moved && (date < today || (date === today && startMin + durationMin <= nowMin)) ? '這個時間已經過了，請選晚一點的時間。' : null);
    if (err) {
      setError(err);
      return;
    }
    if (item) {
      onSave(moveItem({ ...item, remind }, draft, cat), '已更新行程');
    } else {
      onSave(
        [{ ...draft, id: crypto.randomUUID(), source: 'manual', status: 'planned', remind, updatedAt: 0 }],
        `已新增 ${fmtTime(startMin)} ${draft.title}`,
      );
    }
  };

  return (
    <div className="scrim" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form className="sheet" role="dialog" aria-modal="true" aria-label={item ? '編輯行程' : '新增行程'} onSubmit={submit}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <h2>{item ? '編輯行程' : '新增行程'}</h2>
        <label className="field">
          <span>要做什麼</span>
          <input ref={titleRef} value={title} maxLength={60} placeholder={cat === '學習' ? '例如：英文單字' : '例如：跑步'} enterKeyHint="done"
            onChange={(e) => { setTitle(e.target.value); setError(null); }} />
        </label>

        <fieldset className="field">
          <legend>分類{locked && '（學習時段固定為「學習」）'}</legend>
          <div className="chips">
            {CATEGORIES.map((c) => (
              <button type="button" key={c} className={cat === c ? 'on' : ''} aria-pressed={cat === c} disabled={locked && c !== '學習'} onClick={() => setCategory(c)}>
                <i style={{ background: catVar(c) }} />{c}
              </button>
            ))}
          </div>
        </fieldset>

        <div className="row">
          <label className="field">
            <span>日期</span>
            <input type="date" value={date} required onChange={(e) => { setDate(e.target.value); setError(null); }} />
          </label>
          <label className="field">
            <span>開始</span>
            <select value={startMin} onChange={(e) => { setStart(Number(e.target.value)); setError(null); }}>
              {starts.map((m) => <option key={m} value={m}>{fmtTime(m)}</option>)}
            </select>
          </label>
        </div>

        <label className="field">
          <span>長度</span>
          <select value={durationMin} onChange={(e) => { setDuration(Number(e.target.value)); setError(null); }}>
            {lengths.map((m) => (
              <option key={m} value={m}>{m / 60} 小時（到 {fmtTime(startMin + m)}）</option>
            ))}
          </select>
        </label>

        <label className="switch">
          <span>開始前 {settings.reminderLead === 60 ? '1 小時' : `${settings.reminderLead} 分鐘`}提醒</span>
          <input type="checkbox" checked={remind} onChange={(e) => setRemind(e.target.checked)} />
        </label>

        {error && <p className="error" role="alert">{error}</p>}

        <div className="actions">
          {item && (
            <>
              <button type="button" className="ghost danger" onClick={() => onSave([{ ...item, deleted: true }], `已刪除「${item.title}」`)}>刪除</button>
              <button type="button" className="ghost"
                onClick={() => onSave(
                  [{ ...item, status: item.status === 'skipped' ? 'planned' : 'skipped' }],
                  item.status === 'skipped' ? '已恢復行程' : '已略過這次',
                )}>
                {item.status === 'skipped' ? '恢復' : '這次略過'}
              </button>
            </>
          )}
          <span className="grow" />
          <button type="button" className="ghost" onClick={onClose}>取消</button>
          <button className="primary">儲存</button>
        </div>
      </form>
    </div>
  );
}
