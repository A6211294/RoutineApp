import { useState } from 'react';
import { byDate, byHour, getPhase, inRange, type DayFilter } from '../core/analysis';
import { DUTY_LABEL } from '../core/duty';
import { byWeek, learnHabits } from '../core/planner';
import { addDays, fmtDate, fmtTime, WEEKDAYS } from '../core/time';
import { LEARNING_DAYS, type Item, type Settings } from '../core/types';
import { StackedBars } from './Chart';
import { catVar } from './category';

type Range = 'first' | 'recent';
const DAYS: { v: DayFilter; label: string }[] = [
  { v: 'all', label: '每天' }, { v: 'workday', label: '平日' }, { v: 'weekend', label: '週末' },
  ...([1, 2, 3, 4, 5, 6, 0] as const).map((v) => ({ v, label: `週${WEEKDAYS[v]}` })),
];

interface Props {
  items: Item[];
  settings: Settings;
  today: string;
  missed: string[];
  onOpenDay: (date: string) => void;
}

function MissedList({ missed, onOpenDay }: Pick<Props, 'missed' | 'onOpenDay'>) {
  return (
    <section className="habits" aria-label="異常清單">
      <h2>異常清單{missed.length > 0 && `（${missed.length} 天）`}</h2>
      <p className="sub">{DUTY_LABEL} 沒有在 20:00 前設定行程的日子。</p>
      {missed.length === 0 ? <p className="hint">目前沒有異常。</p> : (
        <ul>
          {missed.map((d) => (
            <li key={d}>
              <button className="missday" onClick={() => onOpenDay(d)}><b>{d.slice(0, 4)}/{fmtDate(d)}</b><span>未設定行程</span></button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function StatsView({ items, settings, today, missed, onOpenDay }: Props) {
  const phase = getPhase(items, today);
  const [range, setRange] = useState<Range>(phase.learning ? 'first' : 'recent');
  const [day, setDay] = useState<DayFilter>('all');

  if (!phase.start) {
    return (
      <div className="page">
        <header className="bar"><h1>分析</h1></header>
        <p className="hint">還沒有紀錄。先在「行程」加入今天下班後要做的事，這裡就會出現各時段的長條圖。</p>
        <MissedList {...{ missed, onOpenDay }} />
      </div>
    );
  }

  const firstEnd = addDays(phase.start, LEARNING_DAYS - 1);
  const from = range === 'first' ? phase.start : [addDays(today, -29), phase.start].sort()[1];
  const to = range === 'first' ? (firstEnd < today ? firstEnd : today) : today;
  const list = inRange(items, from, to, day);
  const startHour = Math.floor(Math.min(settings.offWorkWeekday, settings.offWorkWeekend, ...list.map((i) => i.startMin)) / 60);
  const endHour = Math.ceil(Math.max(settings.bedMin, ...list.map((i) => i.startMin + i.durationMin)) / 60);
  const hours = byHour(list, startHour, endHour);
  const dates = byDate(list, from, to);
  const step = Math.ceil(dates.length / 6);
  const total = list.reduce((s, i) => s + i.durationMin / 60, 0);
  const peak = hours.reduce((a, b) => (b.total > a.total ? b : a));
  const top = peak.total ? Object.entries(peak.hours).sort((a, b) => b[1] - a[1])[0][0] : '';
  const habits = byWeek(learnHabits(items, today));

  return (
    <div className="page">
      <header className="bar">
        <div>
          <h1>分析</h1>
          <p className="sub">{fmtDate(from)} 到 {fmtDate(to)}</p>
        </div>
      </header>
      <div className="filters">
        <div className="seg">
          <button className={range === 'first' ? 'on' : ''} aria-pressed={range === 'first'} onClick={() => setRange('first')}>第一個月</button>
          <button className={range === 'recent' ? 'on' : ''} aria-pressed={range === 'recent'} onClick={() => setRange('recent')}>最近 30 天</button>
        </div>
        <select aria-label="篩選星期" value={String(day)}
          onChange={(e) => setDay(DAYS.find((d) => String(d.v) === e.target.value)!.v)}>
          {DAYS.map((d) => <option key={String(d.v)} value={String(d.v)}>{d.label}</option>)}
        </select>
      </div>

      {total === 0 ? (
        <p className="hint">這個範圍沒有紀錄，換一個星期或期間看看。</p>
      ) : (
        <>
          <p className="insight">
            最常用的時段是 <b>{peak.key}:00 到 {Number(peak.key) + 1}:00</b>，多半在做{top === '其他' ? '其他事' : top}。這段期間共安排 {Math.round(total * 10) / 10} 小時。
          </p>
          <StackedBars title="下班後各時段累計" buckets={hours} tick={(b) => b.key} name={(b) => `${b.key}:00`} />
          <StackedBars title="每日安排時數" buckets={dates}
            tick={(b, n) => (n % step === 0 ? `${Number(b.key.slice(5, 7))}/${Number(b.key.slice(8))}` : '')} name={(b) => fmtDate(b.key)} />
        </>
      )}

      <section className="habits">
        <h2>找到的習慣</h2>
        {habits.length === 0 ? (
          <p className="hint">同一個星期幾做同一件事達兩次、且超過一半的週數，就會列在這裡。</p>
        ) : (
          <>
            <p className="sub">{phase.learning ? '滿 30 天後會依這些習慣自動規劃。' : '自動規劃會依這些習慣安排。'}</p>
            <ul>
              {habits.map((h) => (
                <li key={`${h.weekday}${h.title}`}>
                  <i style={{ background: catVar(h.category) }} />
                  <span><b>週{WEEKDAYS[h.weekday]} {fmtTime(h.startMin)}</b> {h.title}</span>
                  <small>{h.outOf} 週中有 {h.count} 週</small>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
      <MissedList {...{ missed, onOpenDay }} />
    </div>
  );
}
