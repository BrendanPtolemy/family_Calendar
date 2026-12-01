// Wall-display extras shown around every screen: weather and timers in the
// top bar, countdowns, night hours, the photo screensaver and Zone Mode.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Countdown, KitchenTimer, Photo, UpcomingCountdown, WeatherReport } from '../shared/types';
import { del, get, post, put } from './api';
import { ChoreList } from './components/ChoreCard';
import { Avatar } from './components/Avatar';
import { Modal } from './components/Modal';
import { useAction, useFamily, serverNow } from './family';

// ---------- small helpers ----------

/** Re-render every `ms`, returning the server-adjusted time. */
export function useNow(ms = 1000) {
  const [now, setNow] = useState(serverNow());
  useEffect(() => {
    const t = window.setInterval(() => setNow(serverNow()), ms);
    return () => window.clearInterval(t);
  }, [ms]);
  return now;
}

export function mmss(totalSeconds: number) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

const WALL_KEY = 'wallDisplay';
/** Is this device the wall display (night hours, screensaver)? Phones default to no. */
export function isWallDevice(): boolean {
  try {
    const v = localStorage.getItem(WALL_KEY);
    if (v !== null) return v === '1';
  } catch {
    /* storage blocked */
  }
  return window.matchMedia('(min-width: 821px)').matches;
}
export function setWallDevice(on: boolean) {
  try {
    localStorage.setItem(WALL_KEY, on ? '1' : '0');
  } catch {
    /* storage blocked */
  }
}

// ---------- sound ----------

let audio: AudioContext | null = null;
// Browsers only allow sound after a tap, so open the audio context on the first one.
if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    () => {
      try {
        audio ??= new AudioContext();
        void audio.resume();
      } catch {
        /* no audio */
      }
    },
    { once: false, passive: true },
  );
}
function chime() {
  if (!audio || audio.state !== 'running') return;
  const t = audio.currentTime;
  [880, 1175, 1568].forEach((f, i) => {
    const o = audio!.createOscillator();
    const g = audio!.createGain();
    o.frequency.value = f;
    o.type = 'sine';
    g.gain.setValueAtTime(0.0001, t + i * 0.18);
    g.gain.exponentialRampToValueAtTime(0.35, t + i * 0.18 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.18 + 0.5);
    o.connect(g).connect(audio!.destination);
    o.start(t + i * 0.18);
    o.stop(t + i * 0.18 + 0.55);
  });
}

// ---------- weather ----------

const WMO: [number[], string, string][] = [
  [[0], '☀️', 'Clear'],
  [[1, 2], '🌤️', 'Partly cloudy'],
  [[3], '☁️', 'Cloudy'],
  [[45, 48], '🌫️', 'Fog'],
  [[51, 53, 55, 56, 57], '🌦️', 'Drizzle'],
  [[61, 63, 65, 66, 67, 80, 81, 82], '🌧️', 'Rain'],
  [[71, 73, 75, 77, 85, 86], '🌨️', 'Snow'],
  [[95, 96, 99], '⛈️', 'Storms'],
];
export function weatherIcon(code: number, isDay = true): { icon: string; label: string } {
  const hit = WMO.find(([codes]) => codes.includes(code));
  if (!hit) return { icon: '🌡️', label: '' };
  const icon = !isDay && code <= 2 ? '🌙' : hit[1];
  return { icon, label: hit[2] };
}

export function useWeather() {
  const { state } = useFamily();
  const [report, setReport] = useState<WeatherReport | null>(null);
  const place = state?.settings.weatherPlace;
  const units = state?.settings.weatherUnits;
  useEffect(() => {
    if (!place) {
      setReport(null);
      return;
    }
    const load = () => get<{ configured: boolean; report?: WeatherReport }>('/weather').then((w) => setReport(w.report ?? null)).catch(() => {});
    load();
    const t = window.setInterval(load, 15 * 60_000);
    return () => window.clearInterval(t);
  }, [place?.latitude, place?.longitude, units]);
  return report;
}

export function WeatherChip() {
  const report = useWeather();
  const [open, setOpen] = useState(false);
  if (!report) return null;
  const now = weatherIcon(report.current.code, report.current.isDay);
  const today = report.days[0];
  return (
    <>
      <button className="weather-chip" onClick={() => setOpen(true)} title={report.place}>
        <span className="weather-icon">{now.icon}</span>
        <span className="weather-temp">{report.current.temp}°</span>
        {today && <span className="weather-range muted">{today.high}° / {today.low}°</span>}
      </button>
      {open && (
        <Modal title={`Weather · ${report.place}`} onClose={() => setOpen(false)}>
          <div className="forecast">
            {report.days.map((d, i) => {
              const w = weatherIcon(d.code);
              return (
                <div key={d.date} className="forecast-day">
                  <strong>{i === 0 ? 'Today' : new Date(`${d.date}T12:00`).toLocaleDateString([], { weekday: 'short' })}</strong>
                  <span className="forecast-icon">{w.icon}</span>
                  <span>{d.high}° / {d.low}°</span>
                  <span className="muted small">{w.label}{d.precipChance >= 20 ? ` · ${d.precipChance}% 💧` : ''}</span>
                </div>
              );
            })}
          </div>
        </Modal>
      )}
    </>
  );
}

// ---------- kitchen timers ----------

const PRESETS = [1, 3, 5, 10, 15, 20, 30, 45, 60];

function TimerDialog({ onClose }: { onClose: () => void }) {
  const act = useAction();
  const [label, setLabel] = useState('');
  const [custom, setCustom] = useState('');
  const start = async (minutes: number) => {
    if (await act(() => post('/timers', { seconds: Math.round(minutes * 60), label: label.trim() }), `⏱ ${minutes} min timer started`)) onClose();
  };
  return (
    <Modal title="Start a timer" onClose={onClose}>
      <label className="field">
        <span>What's it for? (optional)</span>
        <input value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} placeholder="Cookies, reading, teeth…" />
      </label>
      <div className="preset-grid">
        {PRESETS.map((m) => (
          <button key={m} className="btn" onClick={() => start(m)}>{m < 60 ? `${m} min` : '1 hour'}</button>
        ))}
      </div>
      <div className="row">
        <input inputMode="numeric" placeholder="Other (minutes)" value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d]/g, ''))} />
        <button className="btn primary" disabled={!Number(custom)} onClick={() => start(Number(custom))}>Start</button>
      </div>
    </Modal>
  );
}

/** Timers in the top bar; a finished one chimes for a minute until someone taps it. */
export function TimersBar() {
  const { state, refresh, toast } = useFamily();
  const [adding, setAdding] = useState(false);
  const now = useNow(500);
  const timers = (state?.timers ?? []).filter((t) => Date.parse(t.endsAt) > now - 60 * 60_000);
  const ringing = timers.filter((t) => Date.parse(t.endsAt) <= now);
  const ringingNow = ringing.some((t) => now - Date.parse(t.endsAt) < 60_000);

  useEffect(() => {
    if (!ringingNow || document.visibilityState !== 'visible') return;
    chime();
    const t = window.setInterval(chime, 2000);
    return () => window.clearInterval(t);
  }, [ringingNow]);

  const dismiss = async (t: KitchenTimer) => {
    try {
      await del(`/timers/${t.id}`);
      await refresh();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <div className="timers">
      {timers.map((t) => {
        const left = (Date.parse(t.endsAt) - now) / 1000;
        const done = left <= 0;
        return (
          <button
            key={t.id}
            className={`timer-chip ${done ? 'done' : ''}`}
            onClick={() => (done || confirm(`Cancel the ${t.label} timer?`)) && dismiss(t)}
            title={done ? 'Tap to stop' : 'Tap to cancel'}
          >
            {done ? '🔔' : '⏱'} <span className="timer-label">{t.label}</span> <strong>{done ? 'Done!' : mmss(left)}</strong>
          </button>
        );
      })}
      <button className="icon-btn" onClick={() => setAdding(true)} aria-label="Start a timer" title="Timer">⏱</button>
      {adding && <TimerDialog onClose={() => setAdding(false)} />}
    </div>
  );
}

// ---------- countdowns ----------

export function daysLabel(n: number) {
  if (n === 0) return 'Today!';
  if (n === 1) return 'Tomorrow';
  return `${n} days`;
}

export function CountdownStrip() {
  const { state } = useFamily();
  const [managing, setManaging] = useState(false);
  const list = state!.countdowns.slice(0, 8);
  return (
    <div className="countdowns">
      {list.map((c) => (
        <div key={c.id} className={`countdown ${c.daysLeft === 0 ? 'now' : ''}`} title={c.date}>
          <span className="countdown-emoji">{c.emoji}</span>
          <span className="countdown-text">
            <strong className="countdown-days">{daysLabel(c.daysLeft)}</strong>
            <span className="countdown-title">{c.title}</span>
          </span>
        </div>
      ))}
      <button className="countdown add" onClick={() => setManaging(true)} aria-label="Countdowns">
        <span className="countdown-emoji">⏳</span>
        <span className="countdown-text">
          <strong className="countdown-days">{list.length ? 'Edit' : 'Add a countdown'}</strong>
          <span className="countdown-title">{list.length ? 'countdowns' : 'trips, parties, big days'}</span>
        </span>
      </button>
      {managing && <CountdownManager onClose={() => setManaging(false)} />}
    </div>
  );
}

function CountdownManager({ onClose }: { onClose: () => void }) {
  const { state, version } = useFamily();
  const act = useAction();
  const [list, setList] = useState<Countdown[]>([]);
  const [editing, setEditing] = useState<Partial<Countdown> | null>(null);
  useEffect(() => {
    get<Countdown[]>('/countdowns').then(setList).catch(() => {});
  }, [version]);

  const save = async () => {
    if (!editing) return;
    const body = { title: editing.title, emoji: editing.emoji, date: editing.date, yearly: editing.yearly };
    const ok = await act(() => (editing.id ? put(`/countdowns/${editing.id}`, body) : post('/countdowns', body)), 'Saved');
    if (ok) setEditing(null);
  };
  const auto = state!.countdowns.filter((c: UpcomingCountdown) => c.kind !== 'family');

  if (editing) {
    return (
      <Modal
        title={editing.id ? 'Edit countdown' : 'New countdown'}
        onClose={() => setEditing(null)}
        footer={
          <>
            {editing.id && (
              <button className="btn danger" onClick={async () => (await act(() => del(`/countdowns/${editing.id}`), 'Removed')) && setEditing(null)}>Remove</button>
            )}
            <span className="spacer" />
            <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
            <button className="btn primary" disabled={!editing.title?.trim() || !editing.date} onClick={save}>Save</button>
          </>
        }
      >
        <div className="row">
          <label className="field narrow">
            <span>Icon</span>
            <input value={editing.emoji ?? ''} onChange={(e) => setEditing({ ...editing, emoji: e.target.value })} maxLength={4} className="emoji-input" />
          </label>
          <label className="field">
            <span>What are we counting down to?</span>
            <input autoFocus value={editing.title ?? ''} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="Disney trip" />
          </label>
        </div>
        <label className="field">
          <span>Date</span>
          <input type="date" value={editing.date ?? ''} onChange={(e) => setEditing({ ...editing, date: e.target.value })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={!!editing.yearly} onChange={(e) => setEditing({ ...editing, yearly: e.target.checked })} /> Every year (like an anniversary)
        </label>
      </Modal>
    );
  }

  return (
    <Modal title="Countdowns" onClose={onClose} footer={<button className="btn primary" onClick={() => setEditing({ emoji: '🎉', date: state!.today })}>＋ New countdown</button>}>
      <div className="list">
        {list.map((c) => (
          <button key={c.id} className="list-row" onClick={() => setEditing(c)}>
            <span className="list-emoji">{c.emoji}</span>
            <span className="list-main">
              <strong>{c.title}</strong>
              <span className="muted">{new Date(`${c.date}T12:00`).toLocaleDateString([], { month: 'long', day: 'numeric', ...(c.yearly ? {} : { year: 'numeric' }) })}{c.yearly ? ' · every year' : ''}</span>
            </span>
          </button>
        ))}
        {!list.length && <p className="muted">No countdowns of your own yet.</p>}
      </div>
      {auto.length > 0 && (
        <p className="muted small">
          Also showing automatically: {auto.map((c) => c.title).join(', ')}. Birthdays come from each person in Settings; holidays can be turned off there.
        </p>
      )}
    </Modal>
  );
}

// ---------- night hours + photo screensaver ----------

function minutesOf(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}
export function inNightHours(start: string, end: string, d: Date) {
  const n = d.getHours() * 60 + d.getMinutes();
  const s = minutesOf(start);
  const e = minutesOf(end);
  return s <= e ? n >= s && n < e : n >= s || n < e;
}

function BigClock({ now }: { now: number }) {
  const d = new Date(now);
  return (
    <div className="big-clock">
      <span className="big-time">{d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span>
      <span className="big-date">{d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}</span>
    </div>
  );
}

/** Photos whose month/day is near today in an earlier year come first. */
function orderForToday(photos: Photo[], today: string): { photo: Photo; yearsAgo?: number }[] {
  const md = today.slice(5);
  const year = Number(today.slice(0, 4));
  const onThisDay = photos.filter((p) => p.takenAt && p.takenAt.slice(5) === md && Number(p.takenAt.slice(0, 4)) < year);
  const rest = photos.filter((p) => !onThisDay.includes(p));
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [...onThisDay.map((photo) => ({ photo, yearsAgo: year - Number(photo.takenAt!.slice(0, 4)) })), ...rest.map((photo) => ({ photo }))];
}

export function onThisDayLabel(yearsAgo: number) {
  return yearsAgo === 1 ? 'A year ago today' : `${yearsAgo} years ago today`;
}

function Screensaver({ onWake }: { onWake: () => void }) {
  const { state } = useFamily();
  const now = useNow(5000);
  const report = useWeather();
  const [slides, setSlides] = useState<{ photo: Photo; yearsAgo?: number }[]>([]);
  const [i, setI] = useState(0);
  useEffect(() => {
    get<Photo[]>('/photos').then((p) => setSlides(orderForToday(p, state!.today))).catch(() => {});
  }, [state]);
  useEffect(() => {
    if (slides.length < 2) return;
    const t = window.setInterval(() => setI((x) => (x + 1) % slides.length), 12_000);
    return () => window.clearInterval(t);
  }, [slides.length]);
  const slide = slides[i];
  const next = state!.countdowns[0];
  const w = report && weatherIcon(report.current.code, report.current.isDay);
  return (
    <div className="screensaver" onPointerDown={onWake} role="button" aria-label="Wake the display">
      {slides.map((s, n) => (
        <img key={s.photo.id} src={`/api/photos/${s.photo.id}/image`} alt="" className={`slide ${n === i ? 'on' : ''}`} loading={Math.abs(n - i) <= 1 ? 'eager' : 'lazy'} />
      ))}
      <div className="saver-info">
        <BigClock now={now} />
        <div className="saver-line">
          {w && <span>{w.icon} {report!.current.temp}°</span>}
          {next && <span>{next.emoji} {next.title}: {daysLabel(next.daysLeft)}</span>}
        </div>
        {slide && (slide.yearsAgo || slide.photo.caption) && (
          <div className="saver-caption">
            {slide.yearsAgo ? <strong>📸 {onThisDayLabel(slide.yearsAgo)}</strong> : null}
            {slide.photo.caption && <span>{slide.photo.caption}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

function NightScreen({ onWake }: { onWake: () => void }) {
  const now = useNow(15_000);
  return (
    <div className="night" onPointerDown={onWake} role="button" aria-label="Wake the display">
      <BigClock now={now} />
    </div>
  );
}

/** Dims the wall overnight and shows photos when nobody's using it. */
export function Ambient() {
  const { state } = useFamily();
  const [idleSince, setIdleSince] = useState(Date.now());
  const [wokeAt, setWokeAt] = useState(0);
  const now = useNow(10_000);
  const wall = isWallDevice();

  useEffect(() => {
    const touch = () => setIdleSince(Date.now());
    window.addEventListener('pointerdown', touch, true);
    window.addEventListener('keydown', touch, true);
    return () => {
      window.removeEventListener('pointerdown', touch, true);
      window.removeEventListener('keydown', touch, true);
    };
  }, []);

  const wake = useCallback(() => {
    setWokeAt(Date.now());
    setIdleSince(Date.now());
  }, []);

  if (!wall || !state) return null;
  // Stay out of the way of Zone Mode and a ringing timer.
  const t = serverNow();
  const zoneUp = state.zone && t - Date.parse(state.zone.endsAt) < 10 * 60_000;
  const ringing = state.timers.some((x) => Date.parse(x.endsAt) <= t && t - Date.parse(x.endsAt) < 60_000);
  if (zoneUp || ringing) return null;
  const { nightHours, screensaverMinutes } = state.settings;
  const night = nightHours.enabled && inNightHours(nightHours.start, nightHours.end, new Date(now));
  // A tap at night wakes the display for two minutes past the last touch.
  if (night && Date.now() - Math.max(wokeAt, idleSince) > 2 * 60_000) return <NightScreen onWake={wake} />;
  if (!night && screensaverMinutes > 0 && Date.now() - idleSince > screensaverMinutes * 60_000) return <Screensaver onWake={wake} />;
  return null;
}

// ---------- Zone Mode ----------

const ZONE_MINUTES = [10, 15, 20, 30];

export function ZoneButton() {
  const act = useAction();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="icon-btn" onClick={() => setOpen(true)} aria-label="Zone Mode" title="Zone Mode: a quick cleanup sprint">🧹</button>
      {open && (
        <Modal title="Zone Mode" onClose={() => setOpen(false)}>
          <p>Everybody drops what they're doing and knocks out their chores before the timer runs out. Every screen in the house shows the countdown.</p>
          <div className="preset-grid">
            {ZONE_MINUTES.map((m) => (
              <button key={m} className="btn primary big" onClick={async () => (await act(() => post('/zone/start', { minutes: m }))) && setOpen(false)}>
                {m} minutes
              </button>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}

/** The full-screen sprint. Stays up for ten minutes after time's up to show how everyone did. */
export function ZoneOverlay() {
  const { state } = useFamily();
  const act = useAction();
  const now = useNow(500);
  const announced = useRef(false);
  const zone = state?.zone;
  const ended = zone ? Date.parse(zone.endsAt) <= now : false;

  useEffect(() => {
    if (ended && !announced.current) {
      announced.current = true;
      chime();
      window.setTimeout(chime, 700);
    }
    if (!ended) announced.current = false;
  }, [ended]);

  if (!state || !zone || now - Date.parse(zone.endsAt) > 10 * 60_000) return null;
  const left = (Date.parse(zone.endsAt) - now) / 1000;
  const pct = Math.min(1, Math.max(0, 1 - left / (zone.minutes * 60)));
  const people = state.members.filter((m) => state.todayChores.some((t) => t.memberId === m.id));
  const doneInZone = (memberId: string) =>
    state.todayChores.filter((t) => t.memberId === memberId && t.completion && Date.parse(t.completion.at) >= Date.parse(zone.startedAt)).length;

  return (
    <div className="zone">
      <header className="zone-head">
        <span className="zone-title">🧹 Zone Mode</span>
        <span className={`zone-time ${ended ? 'up' : ''}`}>{ended ? "Time's up!" : mmss(left)}</span>
        <button className="btn" onClick={() => act(() => post('/zone/stop'))}>{ended ? 'Done' : 'End early'}</button>
      </header>
      <div className="zone-bar"><span style={{ width: `${pct * 100}%` }} /></div>
      <div className="columns" style={{ '--n': Math.max(1, people.length) } as React.CSSProperties}>
        {people.map((m) => {
          const mine = state.todayChores.filter((t) => t.memberId === m.id);
          const left = mine.filter((t) => !t.completion).length;
          return (
            <section key={m.id} className="column big" style={{ '--c': m.color } as React.CSSProperties}>
              <header className="column-head">
                <Avatar member={m} size={52} />
                <div className="column-name">
                  <strong>{m.name}</strong>
                  <span className="muted">{left ? `${left} to go` : 'All done! 🎉'} · {doneInZone(m.id)} in this zone</span>
                </div>
              </header>
              <div className="column-body">
                <ChoreList items={mine} color={m.color} />
              </div>
            </section>
          );
        })}
        {!people.length && <p className="empty">No chores today. Pick a room and tidy it together!</p>}
      </div>
    </div>
  );
}
