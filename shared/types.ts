// Types shared by the server and the web app.

export type Role = 'parent' | 'kid';

export interface Member {
  id: string;
  name: string;
  color: string; // hex, used for calendar + chore columns
  emoji: string;
  role: Role;
  /** Subscribed calendar feeds (Google/iCloud/Outlook "secret iCal address"). */
  calendarFeeds: string[];
  /** YYYY-MM-DD. Shows a birthday countdown on Today as it gets close. */
  birthday?: string;
}

/** A paired phone/tablet/browser. The token itself is never stored, only its hash. */
export interface Device {
  id: string;
  name: string;
  tokenHash: string;
  createdAt: string;
  lastSeenAt: string;
}

/** What Settings › Devices shows (no hash). */
export interface DeviceInfo {
  id: string;
  name: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly';

export interface CalendarEvent {
  id: string;
  title: string;
  start: string; // ISO datetime, or YYYY-MM-DD when allDay
  end: string; // ISO datetime, or YYYY-MM-DD (exclusive) when allDay
  allDay: boolean;
  memberIds: string[];
  location?: string;
  notes?: string;
  recurrence: Recurrence;
  recurrenceUntil?: string; // YYYY-MM-DD
}

/** An event as shown on the calendar: one concrete occurrence. */
export interface EventOccurrence extends CalendarEvent {
  occurrenceId: string;
  source: 'family' | 'feed';
  readOnly: boolean;
  /** For repeating family events: the first occurrence, which is what gets edited. */
  seriesStart?: string;
  seriesEnd?: string;
}

export type ChoreSchedule =
  | { type: 'daily' }
  | { type: 'weekly'; days: number[] } // 0 = Sunday
  | { type: 'once'; date: string };

export type PartOfDay = 'morning' | 'afternoon' | 'evening';

export interface Chore {
  id: string;
  title: string;
  emoji: string;
  assigneeIds: string[];
  stars: number;
  schedule: ChoreSchedule;
  /** If true, a parent must approve before stars count. */
  needsApproval: boolean;
  archived: boolean;
  /** Groups the chore on the wall; unset means any time of day. */
  partOfDay?: PartOfDay;
  /** One assignee per due day, rotating in assigneeIds order, instead of everyone. */
  takeTurns?: boolean;
  /** YYYY-MM-DD the rotation counts from (assigneeIds[0] has this day's turn). */
  turnsFrom?: string;
}

export interface ChoreCompletion {
  id: string;
  choreId: string;
  memberId: string;
  date: string; // YYYY-MM-DD the chore was due
  status: 'pending' | 'approved';
  stars: number; // snapshot at completion time
  at: string;
}

export type RewardKind = 'screen_time' | 'privilege' | 'activity' | 'treat';

export interface Reward {
  id: string;
  title: string;
  emoji: string;
  cost: number; // stars
  kind: RewardKind;
  /** For screen_time rewards: minutes added to the member's screen-time bank. */
  screenMinutes?: number;
  archived: boolean;
}

export interface Redemption {
  id: string;
  rewardId: string;
  memberId: string;
  cost: number;
  screenMinutes: number;
  status: 'requested' | 'approved' | 'denied';
  at: string;
}

export interface ScreenTimeUse {
  id: string;
  memberId: string;
  minutes: number;
  at: string;
}

export interface MemberBalance {
  memberId: string;
  starsEarned: number;
  starsPending: number;
  starsSpent: number;
  starsAvailable: number;
  screenMinutesBanked: number;
}

export interface TodayChore {
  chore: Chore;
  memberId: string;
  completion?: ChoreCompletion;
}

// ---- Budget / groceries / meals (provided by the budget integration) ----

export type MealSlot = 'breakfast' | 'lunch' | 'dinner';

export interface Meal {
  id: string;
  date: string; // YYYY-MM-DD
  slot: MealSlot;
  title: string;
  ingredients: string[];
  notes?: string;
}

export interface GroceryItem {
  id: string;
  name: string;
  quantity?: string;
  category?: string;
  checked: boolean;
  addedBy?: string;
}

export interface BudgetCategory {
  name: string;
  budgeted: number;
  spent: number;
}

export interface BudgetSummary {
  period: string; // e.g. "October 2026"
  currency: string;
  categories: BudgetCategory[];
  /** Optional family savings goals ("Disney trip"). */
  goals: { name: string; target: number; saved: number }[];
}

export interface IntegrationInfo {
  provider: string;
  connected: boolean;
  readOnly: boolean;
  message?: string;
}

// ---- Wall extras: countdowns, timers, Zone Mode, notes, photos, weather ----

export interface Countdown {
  id: string;
  title: string;
  emoji: string;
  date: string; // YYYY-MM-DD
  /** Comes back every year (anniversaries); otherwise it disappears once past. */
  yearly: boolean;
}

/** A countdown as Today shows it: family ones plus automatic birthdays and holidays. */
export interface UpcomingCountdown {
  id: string;
  title: string;
  emoji: string;
  date: string;
  daysLeft: number;
  kind: 'family' | 'birthday' | 'holiday';
  memberId?: string;
}

export interface KitchenTimer {
  id: string;
  label: string;
  seconds: number;
  startedAt: string;
  endsAt: string;
}

/** A Zone Mode sprint: everyone drops what they're doing and knocks out chores. */
export interface ZoneSession {
  startedAt: string;
  endsAt: string;
  minutes: number;
}

export interface Note {
  id: string;
  memberId?: string;
  at: string;
}

export interface Photo {
  id: string;
  type: string; // image/jpeg, image/png, image/webp
  /** YYYY-MM-DD the photo was taken, when known. Drives "On this day". */
  takenAt?: string;
  addedAt: string;
  caption?: string;
}

export interface NightHours {
  enabled: boolean;
  start: string; // HH:MM
  end: string; // HH:MM
}

export interface WeatherPlace {
  name: string;
  latitude: number;
  longitude: number;
}

export interface WeatherReport {
  place: string;
  units: 'fahrenheit' | 'celsius';
  current: { temp: number; code: number; isDay: boolean };
  days: { date: string; high: number; low: number; code: number; precipChance: number }[];
  fetchedAt: string;
}

/** Settings the wall display reads (no secrets). */
export interface WallSettings {
  nightHours: NightHours;
  /** Idle minutes before the photo screensaver; 0 turns it off. */
  screensaverMinutes: number;
  showHolidays: boolean;
  weatherPlace?: WeatherPlace;
  weatherUnits: 'fahrenheit' | 'celsius';
}
