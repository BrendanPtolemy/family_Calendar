// Wall extras: countdowns, kitchen timers, Zone Mode, the note board, the
// photo frame, weather, and backup/restore. Mounted by createApp after device
// pairing, so every route here already needs a paired device.

import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Countdown, KitchenTimer, Note, Photo } from '../shared/types.js';
import { toDateKey } from './domain.js';
import { bad, dateKey, find, h, HttpError, int, str } from './http.js';
import { migrate, newId, type Data, type Store } from './store.js';
import type { WeatherService } from './weather.js';

const MAX_TIMERS = 10;
const MAX_NOTES = 60;
const MAX_PHOTOS = 2000;
/** Finished timers hang around (as "done") this long before they're dropped. */
const TIMER_KEEP_MS = 60 * 60_000;

/** Where note drawings and photos live. Ids are server-made UUIDs, never user input. */
export interface MediaStore {
  put(name: string, data: Buffer): void;
  get(name: string): Buffer | null;
  remove(name: string): void;
  has(name: string): boolean;
}

export class FileMediaStore implements MediaStore {
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true });
  }
  private path(name: string) {
    if (!/^[a-z]+-[0-9a-f-]{36}$/.test(name)) throw new Error('Bad media name');
    return join(this.dir, name);
  }
  put(name: string, data: Buffer) {
    const p = this.path(name);
    writeFileSync(`${p}.tmp`, data);
    renameSync(`${p}.tmp`, p);
  }
  get(name: string) {
    const p = this.path(name);
    return existsSync(p) ? readFileSync(p) : null;
  }
  remove(name: string) {
    rmSync(this.path(name), { force: true });
  }
  has(name: string) {
    return existsSync(this.path(name));
  }
}

export class MemoryMediaStore implements MediaStore {
  private files = new Map<string, Buffer>();
  put(name: string, data: Buffer) {
    this.files.set(name, data);
  }
  get(name: string) {
    return this.files.get(name) ?? null;
  }
  remove(name: string) {
    this.files.delete(name);
  }
  has(name: string) {
    return this.files.has(name);
  }
}

/** Sniff the real image type from its first bytes; the Content-Type header is just a claim. */
export function imageType(buf: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

interface WallDeps {
  store: Store;
  now: () => Date;
  isParent: (req: Request, res: Response) => boolean;
  requireParent: (req: Request, res: Response, next: NextFunction) => void;
  weather: WeatherService;
  media?: MediaStore;
}

export function registerWall(app: Express, { store, now, requireParent, weather, media = new MemoryMediaStore() }: WallDeps) {
  const rawImage = (limit: string) => express.raw({ type: () => true, limit });
  const body = (req: Request): Buffer => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) bad('No picture was sent');
    return req.body;
  };
  const sendImage = (res: Response, name: string, type: string) => {
    const data = media.get(name);
    if (!data) throw new HttpError(404, 'Picture not found');
    res.set('Cache-Control', 'private, max-age=31536000, immutable');
    res.type(type).send(data);
  };

  // ---- Countdowns ----
  const parseCountdown = (b: Record<string, unknown>): Omit<Countdown, 'id'> => ({
    title: str(b.title, 'Title', { max: 80 }),
    emoji: str(b.emoji, 'Emoji', { optional: true, max: 16 }) || '🎉',
    date: dateKey(b.date, 'Date'),
    yearly: Boolean(b.yearly),
  });
  app.get('/api/countdowns', h(() => store.data.countdowns));
  app.post('/api/countdowns', h((req) => store.update((d) => {
    const c: Countdown = { id: newId(), ...parseCountdown(req.body ?? {}) };
    if (!c.yearly && c.date < toDateKey(now())) bad('That date has already passed');
    d.countdowns.push(c);
    return c;
  })));
  app.put('/api/countdowns/:id', h((req) => store.update((d) => {
    const c = find(d.countdowns, req.params.id as string, 'Countdown');
    Object.assign(c, parseCountdown(req.body ?? {}));
    return c;
  })));
  app.delete('/api/countdowns/:id', h((req) => store.update((d) => {
    find(d.countdowns, req.params.id as string, 'Countdown');
    d.countdowns = d.countdowns.filter((c) => c.id !== req.params.id);
  })));

  // ---- Kitchen timers (shared by every screen in the house) ----
  app.post('/api/timers', h((req) => store.update((d) => {
    const t = now().getTime();
    d.timers = d.timers.filter((x) => Date.parse(x.endsAt) > t - TIMER_KEEP_MS);
    if (d.timers.length >= MAX_TIMERS) bad(`Up to ${MAX_TIMERS} timers at once`);
    const seconds = int(req.body?.seconds, 'Seconds', 1, 24 * 3600);
    const timer: KitchenTimer = {
      id: newId(),
      label: str(req.body?.label, 'Label', { optional: true, max: 40 }) || 'Timer',
      seconds,
      startedAt: new Date(t).toISOString(),
      endsAt: new Date(t + seconds * 1000).toISOString(),
    };
    d.timers.push(timer);
    return timer;
  })));
  app.delete('/api/timers/:id', h((req) => store.update((d) => {
    d.timers = d.timers.filter((x) => x.id !== req.params.id);
  })));

  // ---- Zone Mode ----
  app.post('/api/zone/start', h((req) => store.update((d) => {
    const minutes = int(req.body?.minutes ?? 15, 'Minutes', 1, 90);
    const t = now().getTime();
    d.zone = { minutes, startedAt: new Date(t).toISOString(), endsAt: new Date(t + minutes * 60_000).toISOString() };
    return d.zone;
  })));
  app.post('/api/zone/stop', h(() => store.update((d) => {
    d.zone = null;
  })));

  // ---- Note board ----
  const noteFile = (id: string) => `note-${id}`;
  app.get('/api/notes', h(() => [...store.data.notes].reverse()));
  app.post('/api/notes', rawImage('4mb'), h((req) => {
    const buf = body(req);
    if (imageType(buf) !== 'image/png') bad('Notes must be PNG drawings');
    const memberId = typeof req.query.memberId === 'string' && req.query.memberId ? req.query.memberId : undefined;
    if (memberId) find(store.data.members, memberId, 'Family member');
    const note: Note = { id: newId(), memberId, at: now().toISOString() };
    media.put(noteFile(note.id), buf);
    return store.update((d) => {
      d.notes.push(note);
      while (d.notes.length > MAX_NOTES) media.remove(noteFile(d.notes.shift()!.id));
      return note;
    });
  }));
  app.get('/api/notes/:id/image', h((req, res) => {
    const note = find(store.data.notes, req.params.id as string, 'Note');
    sendImage(res, noteFile(note.id), 'image/png');
  }));
  // It's the fridge whiteboard: anyone can wipe a note.
  app.delete('/api/notes/:id', h((req) => store.update((d) => {
    const note = find(d.notes, req.params.id as string, 'Note');
    d.notes = d.notes.filter((n) => n.id !== note.id);
    media.remove(noteFile(note.id));
  })));

  // ---- Photo frame ----
  const photoFile = (id: string) => `photo-${id}`;
  const byNewest = (a: Photo, b: Photo) => (b.takenAt ?? b.addedAt).localeCompare(a.takenAt ?? a.addedAt);
  app.get('/api/photos', h(() => [...store.data.photos].sort(byNewest)));
  app.post('/api/photos', requireParent, rawImage('15mb'), h((req) => {
    const buf = body(req);
    const type = imageType(buf);
    if (!type) bad('Photos must be JPEG, PNG or WebP');
    if (store.data.photos.length >= MAX_PHOTOS) bad(`The photo frame holds up to ${MAX_PHOTOS} photos`);
    const takenAt = req.query.takenAt ? dateKey(req.query.takenAt, 'Date taken') : undefined;
    const caption = str(req.query.caption, 'Caption', { optional: true, max: 120 }) || undefined;
    const photo: Photo = { id: newId(), type, takenAt, caption, addedAt: now().toISOString() };
    media.put(photoFile(photo.id), buf);
    return store.update((d) => {
      d.photos.push(photo);
      return photo;
    });
  }));
  app.get('/api/photos/:id/image', h((req, res) => {
    const photo = find(store.data.photos, req.params.id as string, 'Photo');
    sendImage(res, photoFile(photo.id), photo.type);
  }));
  app.patch('/api/photos/:id', requireParent, h((req) => store.update((d) => {
    const photo = find(d.photos, req.params.id as string, 'Photo');
    const b = req.body ?? {};
    if (b.caption !== undefined) photo.caption = str(b.caption, 'Caption', { optional: true, max: 120 }) || undefined;
    if (b.takenAt !== undefined) photo.takenAt = b.takenAt ? dateKey(b.takenAt, 'Date taken') : undefined;
    return photo;
  })));
  app.delete('/api/photos/:id', requireParent, h((req) => store.update((d) => {
    const photo = find(d.photos, req.params.id as string, 'Photo');
    d.photos = d.photos.filter((p) => p.id !== photo.id);
    media.remove(photoFile(photo.id));
  })));

  // ---- Weather ----
  app.get('/api/weather', h(async () => {
    const { weatherPlace, weatherUnits } = store.data.settings;
    if (!weatherPlace) return { configured: false };
    try {
      return { configured: true, report: await weather.report(weatherPlace, weatherUnits) };
    } catch (e) {
      throw new HttpError(502, `Couldn't get the weather: ${(e as Error).message}`);
    }
  }));
  app.get('/api/weather/search', requireParent, h(async (req) => {
    const q = str(req.query.q, 'Town', { max: 80 });
    try {
      return await weather.search(q);
    } catch (e) {
      throw new HttpError(502, `Couldn't search places: ${(e as Error).message}`);
    }
  }));

  // ---- Backup and restore (parents) ----
  // The backup is everything except paired devices and the PIN, so a restore
  // can't lock anyone out. Note and photo images stay in the media folder.
  app.get('/api/backup', requireParent, (_req, res) => {
    const { devices: _devices, settings, ...rest } = store.data;
    const { pinSalt: _salt, pinHash: _hash, pinIsDefault: _default, ...safeSettings } = settings;
    res.set('Content-Disposition', `attachment; filename="family-backup-${toDateKey(now())}.json"`);
    res.json({ ...rest, settings: safeSettings, exportedAt: now().toISOString() });
  });
  app.post('/api/restore', requireParent, h((req) => {
    const b = req.body as Record<string, unknown> | undefined;
    if (!b || typeof b !== 'object' || b.version !== 1) bad("That doesn't look like a family calendar backup");
    const lists = ['members', 'events', 'chores', 'completions', 'rewards', 'redemptions', 'screenUses'] as const;
    for (const k of lists) if (!Array.isArray(b[k])) bad(`The backup is missing ${k}`);
    if (!b.settings || typeof b.settings !== 'object') bad('The backup is missing settings');
    const members = b.members as { id?: unknown; role?: unknown }[];
    if (!members.some((m) => m.role === 'parent')) bad('The backup has no parent in it');
    return store.update((d) => {
      const keep = { devices: d.devices, pinSalt: d.settings.pinSalt, pinHash: d.settings.pinHash, pinIsDefault: d.settings.pinIsDefault };
      const incoming = structuredClone(b) as unknown as Data & { exportedAt?: string };
      delete incoming.exportedAt;
      const next = migrate({
        ...incoming,
        sample: incoming.sample ?? d.sample,
        devices: keep.devices,
        settings: { ...incoming.settings, pinSalt: keep.pinSalt, pinHash: keep.pinHash, pinIsDefault: keep.pinIsDefault },
      });
      // Pictures that aren't in this server's media folder can't be shown.
      next.notes = next.notes.filter((n) => media.has(noteFile(n.id)));
      next.photos = next.photos.filter((p) => media.has(photoFile(p.id)));
      Object.assign(d, next);
      return { ok: true, members: d.members.length, events: d.events.length, chores: d.chores.length };
    });
  }));
}
