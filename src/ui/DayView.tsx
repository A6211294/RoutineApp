import { getPhase } from '../core/analysis';
import { DUTY_FROM, DUTY_LABEL, DUTY_TO, dutyApplies, dutyFilled } from '../core/duty';
import { dayItems, findFreeSlot } from '../core/rules';
import { isPlaceholder, studyFilled, studySlot } from '../core/study';
import { addDays, diffDays, fmtTime, parseDate, startOfEvening, WEEKDAYS, weekdayOf } from '../core/time';
import { LEARNING_DAYS, MIN_DURATION, STEP, type Item, type Settings } from '../core/types';
import type { NotifyState } from '../services/notify';
import type { Editing } from './EditSheet';
import { catVar } from './category';
import { Icon } from './icons';

const HOUR = 76;

interface Props {
  items: Item[];
  settings: Settings;
  date: string;
  today: string;
  now: Date;
  missed: boolean;
  notify: NotifyState;
  onAskNotify: () => void;
  onDate: (d: string) => void;
  onEdit: (e: Editing) => void;
  onSave: (i: Item[], text?: string) => void;
}

export function DayView({ items, settings, date, today, now, missed, notify, onAskNotify, onDate, onEdit, onSave }: Props) {
  const list = dayItems(items, date);
  const d = parseDate(date);
  const evening = startOfEvening(date, settings);
  // 改過下班時間後，舊行程仍要看得到
  const from = Math.floor(Math.min(evening, ...list.map((i) => i.startMin)) / 60) * 60;
  const to = Math.ceil(Math.max(settings.bedMin, ...list.map((i) => i.startMin + i.durationMin)) / 60) * 60;
  const y = (m: number) => ((m - from) / 60) * HOUR;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const phase = getPhase(items, today);
  const monday = addDays(date, -((weekdayOf(date) + 6) % 7));
  const past = date < today;

  const dutyOpen = date === today && nowMin >= DUTY_FROM && nowMin < DUTY_TO && dutyApplies(date, settings) && !dutyFilled(items, date);

  const slot = past ? null : studySlot(date, settings);
  const unfilled = list.find((i) => isPlaceholder(i) && (date !== today || i.startMin + i.durationMin > nowMin));
  const studyMissing = slot && !studyFilled(items, date, slot) && (date !== today || nowMin + MIN_DURATION <= slot.to) ? slot : null;

  const openNew = (at?: number) => {
    const notBefore = date === today ? nowMin : 0;
    const startMin = at ?? findFreeSlot(items, date, MIN_DURATION, settings, { notBefore }) ?? evening;
    onEdit({ kind: 'new', date, startMin });
  };

  return (
    <div className="day">
      <header className="bar">
        <div>
          <h1>{d.getMonth() + 1} 月 {d.getDate()} 日</h1>
          <p className="sub">
            星期{WEEKDAYS[d.getDay()]}
            {date === today ? '，今天' : date === addDays(today, 1) ? '，明天' : ''}
            {list.length ? `，${list.length} 個行程` : ''}
          </p>
        </div>
        {date !== today && <button className="ghost" onClick={() => onDate(today)}>回到今天</button>}
      </header>

      <div className="week">
        <button className="icon" aria-label="上一週" onClick={() => onDate(addDays(date, -7))}><Icon name="left" size={18} /></button>
        {Array.from({ length: 7 }, (_, n) => addDays(monday, n)).map((w) => (
          <button key={w} className={`wd${w === date ? ' on' : ''}${w === today ? ' today' : ''}`} onClick={() => onDate(w)}
            aria-label={`${parseDate(w).getMonth() + 1} 月 ${parseDate(w).getDate()} 日`} aria-pressed={w === date}>
            <small>{WEEKDAYS[weekdayOf(w)]}</small>
            <b>{parseDate(w).getDate()}</b>
            <i className={dayItems(items, w).length ? 'dot' : ''} />
          </button>
        ))}
        <button className="icon" aria-label="下一週" onClick={() => onDate(addDays(date, 7))}><Icon name="right" size={18} /></button>
      </div>

      {(notify === 'denied' || notify === 'inexact') && (
        <button className="notice" onClick={onAskNotify}>
          <Icon name="bell" size={18} />
          <span>{notify === 'denied' ? '通知尚未開啟，行程開始前不會提醒。點這裡開啟。' : '系統不允許準時提醒，通知可能晚幾分鐘。'}</span>
        </button>
      )}
      {dutyOpen && (
        <button className="notice" onClick={() => openNew(Math.max(evening, DUTY_FROM))}>
          <Icon name="bell" size={18} />
          <span>{DUTY_LABEL} 還沒有行程，點這裡安排。20:00 前沒設定會列入異常清單。</span>
        </button>
      )}
      {unfilled && (
        <button className="notice" onClick={() => onEdit({ kind: 'edit', item: unfilled })}>
          <Icon name="bell" size={18} />
          <span>{fmtTime(unfilled.startMin)} 到 {fmtTime(unfilled.startMin + unfilled.durationMin)} 是學習時段，點這裡填寫要學什麼。</span>
        </button>
      )}
      {studyMissing && (
        <button className="notice" onClick={() => onEdit({ kind: 'new', date, startMin: Math.max(studyMissing.from, date === today ? Math.ceil(nowMin / STEP) * STEP : 0), category: '學習' })}>
          <Icon name="bell" size={18} />
          <span>{fmtTime(studyMissing.from)} 到 {fmtTime(studyMissing.to)} 還沒有學習項目，點這裡新增。</span>
        </button>
      )}
      {missed && <p className="missed">這天 {DUTY_LABEL} 沒有在截止前設定行程，已列入異常清單。</p>}
      {phase.learning && phase.start && (
        <div className="learn">
          <span>記錄習慣中，第 {phase.day} 天。{phase.autoFrom && `還有 ${diffDays(today, phase.autoFrom)} 天開始自動規劃。`}</span>
          <progress value={phase.day} max={LEARNING_DAYS} aria-label="第一個月進度" />
        </div>
      )}
      {!phase.start && !list.length && (
        <p className="hint">點下面的時段，加入下班後想做的事。記錄滿 30 天後,App 會依您的習慣自動規劃。</p>
      )}

      <div className="timeline" style={{ height: y(to) + 20 }}>
        {Array.from({ length: (to - from) / STEP }, (_, n) => from + n * STEP).map((m) => {
          const usable = m >= evening && m + MIN_DURATION <= settings.bedMin && !past && !(date === today && m + MIN_DURATION <= nowMin);
          return (
            <button key={m} className={`slot${m % 60 ? ' half' : ''}`} style={{ top: y(m), height: HOUR / 2 }} disabled={!usable}
              aria-label={`在 ${fmtTime(m)} 新增行程`} onClick={() => openNew(m)}>
              {m % 60 === 0 && <time>{fmtTime(m)}</time>}
            </button>
          );
        })}
        <div className="endline" style={{ top: y(to) }}><time>{fmtTime(to)}</time></div>

        {list.map((i) => (
          <div key={i.id} className={`block ${i.status}`}
            style={{ top: y(i.startMin) + 2, height: y(i.startMin + i.durationMin) - y(i.startMin) - 4, ['--c' as string]: catVar(i.category) }}>
            <button className="body" onClick={() => onEdit({ kind: 'edit', item: i })}>
              <strong>{i.title}</strong>
              <span>
                {fmtTime(i.startMin)} 到 {fmtTime(i.startMin + i.durationMin)}
                {i.source === 'auto' && <em>自動</em>}
                {i.status === 'skipped' && <em>已略過</em>}
              </span>
            </button>
            {i.status !== 'skipped' && (
              <button className="tick" aria-label={`${i.title}${i.status === 'done' ? '，取消完成' : '，標記完成'}`}
                aria-pressed={i.status === 'done'}
                onClick={() => onSave([{ ...i, status: i.status === 'done' ? 'planned' : 'done' }])}>
                <Icon name="check" size={18} />
              </button>
            )}
          </div>
        ))}
        {date === today && nowMin > from && nowMin < to && <div className="nowline" style={{ top: y(nowMin) }} />}
      </div>

      {!past && (
        <button className="fab" onClick={() => openNew()}><Icon name="plus" size={20} />新增行程</button>
      )}
    </div>
  );
}
