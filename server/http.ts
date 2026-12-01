// Request helpers shared by the API route files.

import type { NextFunction, Request, Response } from 'express';

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

export function bad(message: string): never {
  throw new HttpError(400, message);
}

export function str(v: unknown, field: string, { optional = false, max = 200 } = {}): string {
  if (v === undefined || v === null || v === '') {
    if (optional) return '';
    bad(`${field} is required`);
  }
  if (typeof v !== 'string') bad(`${field} must be text`);
  const s = v.trim();
  if (!optional && !s) bad(`${field} is required`);
  if (s.length > max) bad(`${field} is too long`);
  return s;
}

export function int(v: unknown, field: string, min: number, max: number): number {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) bad(`${field} must be a whole number from ${min} to ${max}`);
  return n;
}

export function dateKey(v: unknown, field: string): string {
  if (typeof v !== 'string' || !DATE_RE.test(v)) bad(`${field} must be YYYY-MM-DD`);
  return v;
}

export function find<T extends { id: string }>(list: T[], id: string, what: string): T {
  const item = list.find((x) => x.id === id);
  if (!item) throw new HttpError(404, `${what} not found`);
  return item;
}

export type Handler = (req: Request, res: Response) => unknown | Promise<unknown>;
export const h =
  (fn: Handler) =>
  (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve()
      .then(() => fn(req, res))
      .then((body) => {
        if (!res.headersSent) res.json(body ?? { ok: true });
      })
      .catch(next);
  };
