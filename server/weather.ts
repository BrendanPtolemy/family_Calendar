// Weather for the top bar, from Open-Meteo (free, no API key). The server
// fetches it so every screen in the house shares one cached report.

import type { WeatherPlace, WeatherReport } from '../shared/types.js';

type FetchJson = (url: string) => Promise<unknown>;

const defaultFetch: FetchJson = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Weather service answered ${res.status}`);
  return res.json();
};

interface ForecastJson {
  current?: { temperature_2m: number; weather_code: number; is_day: number };
  daily?: {
    time: string[];
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: (number | null)[];
  };
}

export class WeatherService {
  private cache: { key: string; at: number; report: WeatherReport } | null = null;
  private inflight: Promise<WeatherReport> | null = null;

  constructor(private ttlMs = 30 * 60_000, private fetchJson: FetchJson = defaultFetch) {}

  async report(place: WeatherPlace, units: 'fahrenheit' | 'celsius'): Promise<WeatherReport> {
    const key = `${place.latitude},${place.longitude},${units}`;
    if (this.cache?.key === key && Date.now() - this.cache.at < this.ttlMs) return this.cache.report;
    if (this.inflight) return this.inflight;
    const q = new URLSearchParams({
      latitude: String(place.latitude),
      longitude: String(place.longitude),
      current: 'temperature_2m,weather_code,is_day',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      temperature_unit: units,
      timezone: 'auto',
      forecast_days: '4',
    });
    this.inflight = (async () => {
      try {
        const j = (await this.fetchJson(`https://api.open-meteo.com/v1/forecast?${q}`)) as ForecastJson;
        if (!j.current || !j.daily) throw new Error('Weather service sent an unexpected answer');
        const d = j.daily;
        const report: WeatherReport = {
          place: place.name,
          units,
          current: { temp: Math.round(j.current.temperature_2m), code: j.current.weather_code, isDay: j.current.is_day === 1 },
          days: d.time.map((date, i) => ({
            date,
            high: Math.round(d.temperature_2m_max[i]),
            low: Math.round(d.temperature_2m_min[i]),
            code: d.weather_code[i],
            precipChance: d.precipitation_probability_max[i] ?? 0,
          })),
          fetchedAt: new Date().toISOString(),
        };
        this.cache = { key, at: Date.now(), report };
        return report;
      } catch (e) {
        // Serve the last good report for a while rather than an empty corner.
        if (this.cache?.key === key && Date.now() - this.cache.at < 6 * this.ttlMs) return this.cache.report;
        throw e;
      } finally {
        this.inflight = null;
      }
    })();
    return this.inflight;
  }

  /** Town name search for Settings. */
  async search(name: string): Promise<WeatherPlace[]> {
    const q = new URLSearchParams({ name, count: '6', language: 'en', format: 'json' });
    const j = (await this.fetchJson(`https://geocoding-api.open-meteo.com/v1/search?${q}`)) as {
      results?: { name: string; latitude: number; longitude: number; admin1?: string; country_code?: string }[];
    };
    return (j.results ?? []).map((r) => ({
      name: [r.name, r.admin1, r.country_code].filter(Boolean).join(', '),
      latitude: r.latitude,
      longitude: r.longitude,
    }));
  }
}
