// Countdowns for Today: the family's own (trips, recitals, anniversaries)
// plus automatic birthdays and holidays as they get close. Pure logic.

import type { Countdown, Member, UpcomingCountdown } from '../shared/types.js';
import { addDays, fromDateKey, toDateKey } from './domain.js';

/** Birthdays and holidays appear this many days ahead. */
export const AUTO_HORIZON_DAYS = 60;
/** Family countdowns appear up to a year ahead. */
const FAMILY_HORIZON_DAYS = 366;

function daysBetween(from: string, to: string): number {
  return Math.round((fromDateKey(to).getTime() - fromDateKey(from).getTime()) / 86_400_000);
}

/** The month/day in a given year; Feb 29 falls back to Feb 28 in other years. */
function onYear(year: number, month: number, day: number): string {
  const d = new Date(year, month - 1, day);
  if (d.getMonth() !== month - 1) d.setDate(0);
  return toDateKey(d);
}

/** The next date on or after today with this month/day. */
function nextYearly(todayKey: string, mmdd: string): string {
  const [m, d] = mmdd.split('-').map(Number);
  const year = fromDateKey(todayKey).getFullYear();
  const thisYear = onYear(year, m, d);
  return thisYear >= todayKey ? thisYear : onYear(year + 1, m, d);
}

/** nth weekday (0 = Sunday) of a month, e.g. 4th Thursday of November. */
function nthWeekday(year: number, month: number, weekday: number, n: number): string {
  const first = new Date(year, month - 1, 1);
  const offset = (weekday - first.getDay() + 7) % 7;
  return toDateKey(new Date(year, month - 1, 1 + offset + (n - 1) * 7));
}

/** Western Easter Sunday (anonymous Gregorian algorithm). */
function easter(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return onYear(year, month, day);
}

export function holidays(year: number): { title: string; emoji: string; date: string }[] {
  return [
    { title: "New Year's Day", emoji: '🎆', date: onYear(year, 1, 1) },
    { title: "Valentine's Day", emoji: '💝', date: onYear(year, 2, 14) },
    { title: "St. Patrick's Day", emoji: '☘️', date: onYear(year, 3, 17) },
    { title: 'Easter', emoji: '🐣', date: easter(year) },
    { title: "Mother's Day", emoji: '💐', date: nthWeekday(year, 5, 0, 2) },
    { title: "Father's Day", emoji: '👔', date: nthWeekday(year, 6, 0, 3) },
    { title: 'Fourth of July', emoji: '🎇', date: onYear(year, 7, 4) },
    { title: 'Halloween', emoji: '🎃', date: onYear(year, 10, 31) },
    { title: 'Thanksgiving', emoji: '🦃', date: nthWeekday(year, 11, 4, 4) },
    { title: 'Christmas', emoji: '🎄', date: onYear(year, 12, 25) },
  ];
}

export function upcomingCountdowns(
  countdowns: Countdown[],
  members: Member[],
  todayKey: string,
  { showHolidays = true } = {},
): UpcomingCountdown[] {
  const out: UpcomingCountdown[] = [];
  const autoEnd = addDays(todayKey, AUTO_HORIZON_DAYS);

  for (const c of countdowns) {
    const date = c.yearly ? nextYearly(todayKey, c.date.slice(5)) : c.date;
    const daysLeft = daysBetween(todayKey, date);
    if (daysLeft < 0 || daysLeft > FAMILY_HORIZON_DAYS) continue;
    out.push({ id: c.id, title: c.title, emoji: c.emoji, date, daysLeft, kind: 'family' });
  }

  for (const m of members) {
    if (!m.birthday) continue;
    const date = nextYearly(todayKey, m.birthday.slice(5));
    if (date > autoEnd) continue;
    const age = fromDateKey(date).getFullYear() - Number(m.birthday.slice(0, 4));
    const title = age > 0 && age < 120 ? `${m.name} turns ${age}` : `${m.name}'s birthday`;
    out.push({ id: `birthday:${m.id}`, title, emoji: '🎂', date, daysLeft: daysBetween(todayKey, date), kind: 'birthday', memberId: m.id });
  }

  if (showHolidays) {
    const year = fromDateKey(todayKey).getFullYear();
    for (const h of [...holidays(year), ...holidays(year + 1)]) {
      if (h.date < todayKey || h.date > autoEnd) continue;
      out.push({ id: `holiday:${h.date}`, title: h.title, emoji: h.emoji, date: h.date, daysLeft: daysBetween(todayKey, h.date), kind: 'holiday' });
    }
  }

  return out.sort((a, b) => a.daysLeft - b.daysLeft || a.title.localeCompare(b.title));
}
