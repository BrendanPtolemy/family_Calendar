import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Chore } from '../shared/types.js';
import { createApp } from '../server/app.js';
import { holidays, upcomingCountdowns } from '../server/countdowns.js';
import { DeviceAuth } from '../server/devices.js';
import { computeStreak, isChoreDueFor, turnFor } from '../server/domain.js';
import { FeedService } from '../server/feeds.js';
import { SampleBudgetProvider } from '../server/integrations/budget/sample.js';
import { Store } from '../server/store.js';
import { MemoryMediaStore } from '../server/wall.js';
import { WeatherService } from '../server/weather.js';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082', 'hex');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1, 0xff, 0xd9]);

let store: Store;
let agent: ReturnType<typeof request.agent>;
let media: MemoryMediaStore;
let weatherCalls: string[];
const now = () => new Date(2026, 9, 5, 12); // Mon Oct 5 2026

beforeEach(async () => {
  store = new Store(null);
  media = new MemoryMediaStore();
  weatherCalls = [];
  const weather = new WeatherService(60_000, async (url) => {
    weatherCalls.push(url);
    if (url.includes('geocoding')) return { results: [{ name: 'Springfield', admin1: 'Illinois', country_code: 'US', latitude: 39.8, longitude: -89.6 }] };
    return {
      current: { temperature_2m: 61.4, weather_code: 2, is_day: 1 },
      daily: { time: ['2026-10-05'], weather_code: [61], temperature_2m_max: [66.2], temperature_2m_min: [48.9], precipitation_probability_max: [40] },
    };
  });
  const devices = new DeviceAuth(store, null);
  const app = createApp({ store, budget: new SampleBudgetProvider(store), feeds: new FeedService(60_000, async () => ({})), now, devices, weather, media });
  agent = request.agent(app);
  await agent.post('/api/pair').send({ code: devices.createCode('Test tablet').code }).expect(200);
});

async function unlock() {
  return (await agent.post('/api/parent/unlock').send({ pin: '1234' })).body.token as string;
}
const kids = () => store.data.members.filter((m) => m.role === 'kid');

describe('take-turns chores', () => {
  const chore = (over: Partial<Chore>): Chore => ({
    id: 'c', title: 'Dishes', emoji: '🍽️', assigneeIds: ['a', 'b', 'c'], stars: 1, schedule: { type: 'daily' }, needsApproval: false, archived: false, takeTurns: true, turnsFrom: '2026-10-05', ...over,
  });

  it('rotates daily chores one person per day, in both directions', () => {
    const c = chore({});
    expect(['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08'].map((d) => turnFor(c, d))).toEqual(['a', 'b', 'c', 'a']);
    expect(turnFor(c, '2026-10-04')).toBe('c');
    expect(isChoreDueFor(c, 'b', '2026-10-05')).toBe(false);
    expect(isChoreDueFor(c, 'a', '2026-10-05')).toBe(true);
  });

  it('counts only due days for some-days chores', () => {
    // Mon/Wed/Fri starting Monday Oct 5
    const c = chore({ assigneeIds: ['a', 'b'], schedule: { type: 'weekly', days: [1, 3, 5] } });
    expect(['2026-10-05', '2026-10-07', '2026-10-09', '2026-10-12'].map((d) => turnFor(c, d))).toEqual(['a', 'b', 'a', 'b']);
  });

  it("doesn't break the streak of the kid whose turn it isn't", () => {
    const c = chore({ assigneeIds: ['a', 'b'], turnsFrom: '2026-10-01' });
    const completions = ['2026-10-01', '2026-10-03', '2026-10-05'].map((date, i) => ({ id: String(i), choreId: 'c', memberId: 'a', date, status: 'approved' as const, stars: 1, at: '' }));
    expect(computeStreak('a', [c], completions, '2026-10-05')).toBe(3);
  });

  it('shows each due chore only to whose turn it is, and refuses the other kid', async () => {
    const token = await unlock();
    const [ava, leo] = kids();
    const res = await agent.post('/api/chores').set('x-parent-token', token)
      .send({ title: 'Feed fish', emoji: '🐟', assigneeIds: [leo.id, ava.id], stars: 1, schedule: { type: 'daily' }, takeTurns: true, partOfDay: 'evening' })
      .expect(200);
    expect(res.body.turnsFrom).toBe('2026-10-05');
    expect(res.body.partOfDay).toBe('evening');
    const state = (await agent.get('/api/state')).body;
    const mine = state.todayChores.filter((t: { chore: Chore }) => t.chore.id === res.body.id);
    expect(mine.map((t: { memberId: string }) => t.memberId)).toEqual([leo.id]);
    const refused = await agent.post(`/api/chores/${res.body.id}/complete`).send({ memberId: ava.id });
    expect(refused.status).toBe(400);
    expect(refused.body.error).toMatch(/Leo's turn/);
    await agent.post(`/api/chores/${res.body.id}/complete`).send({ memberId: leo.id }).expect(200);

    // An ordinary edit keeps the rotation; changing the people restarts it.
    const kept = await agent.put(`/api/chores/${res.body.id}`).set('x-parent-token', token)
      .send({ title: 'Feed the fish', assigneeIds: [leo.id, ava.id], stars: 1, schedule: { type: 'daily' }, takeTurns: true });
    expect(kept.body.turnsFrom).toBe('2026-10-05');
  });
});

describe('countdowns', () => {
  it('knows the moving holidays', () => {
    const h = Object.fromEntries(holidays(2026).map((x) => [x.title, x.date]));
    expect(h.Thanksgiving).toBe('2026-11-26');
    expect(h.Easter).toBe('2026-04-05');
    expect(h["Mother's Day"]).toBe('2026-05-10');
  });

  it('adds birthdays and holidays as they get close, family ones further out', () => {
    const members = [{ id: 'm', name: 'Ava', color: '#000000', emoji: '🦄', role: 'kid' as const, calendarFeeds: [], birthday: '2017-10-20' }];
    const list = upcomingCountdowns([{ id: 'x', title: 'Beach', emoji: '🏖️', date: '2027-06-01', yearly: false }], members, '2026-10-05');
    expect(list.map((c) => `${c.title}:${c.daysLeft}`)).toEqual(['Ava turns 9:15', 'Halloween:26', 'Thanksgiving:52', 'Beach:239']);
    expect(upcomingCountdowns([], members, '2026-10-05', { showHolidays: false }).map((c) => c.kind)).toEqual(['birthday']);
  });

  it('rolls yearly countdowns forward and drops past one-offs', () => {
    const list = upcomingCountdowns(
      [
        { id: 'a', title: 'Anniversary', emoji: '💍', date: '2010-06-12', yearly: true },
        { id: 'b', title: 'Old trip', emoji: '✈️', date: '2026-09-01', yearly: false },
      ],
      [],
      '2026-10-05',
      { showHolidays: false },
    );
    expect(list).toEqual([expect.objectContaining({ title: 'Anniversary', date: '2027-06-12' })]);
  });

  it('can be added from the wall and shows on Today', async () => {
    await agent.post('/api/countdowns').send({ title: 'Disney!', emoji: '🏰', date: '2026-10-25' }).expect(200);
    expect((await agent.post('/api/countdowns').send({ title: 'Too late', date: '2026-10-01' })).status).toBe(400);
    const state = (await agent.get('/api/state')).body;
    expect(state.countdowns.find((c: { title: string }) => c.title === 'Disney!').daysLeft).toBe(20);
  });
});

describe('timers and Zone Mode', () => {
  it('shares timers between screens and caps them', async () => {
    const t = (await agent.post('/api/timers').send({ seconds: 600, label: 'Pasta' }).expect(200)).body;
    expect(t.endsAt).toBe(new Date(now().getTime() + 600_000).toISOString());
    expect((await agent.get('/api/state')).body.timers).toHaveLength(1);
    await agent.delete(`/api/timers/${t.id}`).expect(200);
    expect((await agent.get('/api/state')).body.timers).toHaveLength(0);
    expect((await agent.post('/api/timers').send({ seconds: 0 })).status).toBe(400);
  });

  it('starts and stops a zone sprint for everyone', async () => {
    await agent.post('/api/zone/start').send({ minutes: 10 }).expect(200);
    expect((await agent.get('/api/state')).body.zone.minutes).toBe(10);
    await agent.post('/api/zone/stop').expect(200);
    expect((await agent.get('/api/state')).body.zone).toBeNull();
  });
});

describe('note board', () => {
  it('saves a drawing, pins the latest on Today, and lets anyone wipe it', async () => {
    const kid = kids()[0];
    const note = (await agent.post(`/api/notes?memberId=${kid.id}`).set('Content-Type', 'image/png').send(PNG).expect(200)).body;
    expect((await agent.get('/api/state')).body.latestNote.id).toBe(note.id);
    const img = await agent.get(`/api/notes/${note.id}/image`).expect(200);
    expect(img.headers['content-type']).toBe('image/png');
    await agent.delete(`/api/notes/${note.id}`).expect(200);
    expect(media.has(`note-${note.id}`)).toBe(false);
  });

  it('only takes real PNGs', async () => {
    expect((await agent.post('/api/notes').set('Content-Type', 'image/png').send(Buffer.from('<svg/>'))).status).toBe(400);
  });
});

describe('photo frame', () => {
  it('needs a parent to add or remove photos', async () => {
    expect((await agent.post('/api/photos').set('Content-Type', 'image/jpeg').send(JPEG)).status).toBe(401);
    const token = await unlock();
    const photo = (await agent.post('/api/photos?takenAt=2023-10-05&caption=Pumpkins').set('x-parent-token', token).set('Content-Type', 'image/jpeg').send(JPEG).expect(200)).body;
    expect(photo).toMatchObject({ type: 'image/jpeg', takenAt: '2023-10-05', caption: 'Pumpkins' });
    // Everyone on a paired device can see them.
    expect((await agent.get('/api/photos')).body).toHaveLength(1);
    expect((await agent.get(`/api/photos/${photo.id}/image`).expect(200)).body).toEqual(JPEG);
    expect((await agent.delete(`/api/photos/${photo.id}`)).status).toBe(401);
    await agent.delete(`/api/photos/${photo.id}`).set('x-parent-token', token).expect(200);
  });

  it('rejects files that are not pictures', async () => {
    const token = await unlock();
    const res = await agent.post('/api/photos').set('x-parent-token', token).set('Content-Type', 'image/jpeg').send(Buffer.from('MZ not a picture'));
    expect(res.status).toBe(400);
  });
});

describe('weather', () => {
  it('is quiet until a place is set, then caches one report', async () => {
    expect((await agent.get('/api/weather')).body).toEqual({ configured: false });
    const token = await unlock();
    const places = (await agent.get('/api/weather/search?q=springfield').set('x-parent-token', token).expect(200)).body;
    expect(places[0].name).toBe('Springfield, Illinois, US');
    await agent.put('/api/settings').set('x-parent-token', token).send({ weatherPlace: places[0], weatherUnits: 'fahrenheit' }).expect(200);
    const w = (await agent.get('/api/weather').expect(200)).body;
    expect(w.report.current.temp).toBe(61);
    expect(w.report.days[0]).toMatchObject({ high: 66, low: 49, precipChance: 40 });
    await agent.get('/api/weather').expect(200);
    expect(weatherCalls.filter((u) => u.includes('forecast'))).toHaveLength(1);
  });
});

describe('wall settings', () => {
  it('saves night hours and the screensaver delay', async () => {
    const token = await unlock();
    await agent.put('/api/settings').set('x-parent-token', token).send({ nightHours: { enabled: true, start: '21:00', end: '06:30' }, screensaverMinutes: 10, showHolidays: false }).expect(200);
    const s = (await agent.get('/api/state')).body.settings;
    expect(s).toMatchObject({ nightHours: { enabled: true, start: '21:00', end: '06:30' }, screensaverMinutes: 10, showHolidays: false });
    expect((await agent.put('/api/settings').set('x-parent-token', token).send({ nightHours: { enabled: true, start: '9pm', end: '06:30' } })).status).toBe(400);
  });

  it('saves birthdays on family members', async () => {
    const token = await unlock();
    const kid = kids()[0];
    await agent.put(`/api/members/${kid.id}`).set('x-parent-token', token).send({ ...kid, birthday: '2018-03-02' }).expect(200);
    expect(store.data.members.find((m) => m.id === kid.id)!.birthday).toBe('2018-03-02');
  });
});

describe('backup and restore', () => {
  it('round-trips the family without the PIN or devices, and keeps this device paired', async () => {
    const token = await unlock();
    const backup = (await agent.get('/api/backup').set('x-parent-token', token).expect(200)).body;
    expect(backup.devices).toBeUndefined();
    expect(backup.settings.pinHash).toBeUndefined();
    expect((await agent.get('/api/backup')).status).toBe(401);

    backup.settings.familyName = 'The Restored';
    backup.members[0].name = 'Mama';
    const r = await agent.post('/api/restore').set('x-parent-token', token).send(backup).expect(200);
    expect(r.body.members).toBe(4);
    expect(store.data.settings.familyName).toBe('The Restored');
    expect(store.data.members[0].name).toBe('Mama');
    expect(store.data.devices).toHaveLength(1);
    expect(store.data.settings.pinHash).toBeTruthy();
    // Still paired and still unlocked.
    await agent.get('/api/state').expect(200);
  });

  it('refuses something that is not a backup', async () => {
    const token = await unlock();
    expect((await agent.post('/api/restore').set('x-parent-token', token).send({ hello: 1 })).status).toBe(400);
  });
});
