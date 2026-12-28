import type { Settings } from './types';

export const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

const pad = (n: number) => String(n).padStart(2, '0');

export function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDate(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function isDateStr(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && toDateStr(parseDate(s)) === s;
}

export function addDays(s: string, n: number): string {
  const d = parseDate(s);
  d.setDate(d.getDate() + n);
  return toDateStr(d);
}

/** b - a 的天數（用 UTC 計算，避開日光節約時間） */
export function diffDays(a: string, b: string): number {
  const utc = (s: string) => {
    const [y, m, d] = s.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((utc(b) - utc(a)) / 86400000);
}

export function weekdayOf(s: string): number {
  return parseDate(s).getDay();
}

export function isWeekend(s: string): boolean {
  const w = weekdayOf(s);
  return w === 0 || w === 6;
}

export function fmtTime(min: number): string {
  return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
}

export function parseTime(s: unknown): number | null {
  if (typeof s !== 'string') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && v <= 1440 ? v : null;
}

export function fmtDate(s: string, today?: string): string {
  const d = parseDate(s);
  const label = `${d.getMonth() + 1}/${d.getDate()}（${WEEKDAYS[d.getDay()]}）`;
  if (today) {
    const n = diffDays(today, s);
    if (n === 0) return `今天 ${label}`;
    if (n === 1) return `明天 ${label}`;
    if (n === 2) return `後天 ${label}`;
  }
  return label;
}

export function fmtDuration(min: number): string {
  return `${min / 60} 小時`;
}

export function startOfEvening(date: string, s: Settings): number {
  return isWeekend(date) ? s.offWorkWeekend : s.offWorkWeekday;
}

export function toLocalDateTime(date: string, min: number): Date {
  const d = parseDate(date);
  d.setHours(Math.floor(min / 60), min % 60, 0, 0);
  return d;
}
