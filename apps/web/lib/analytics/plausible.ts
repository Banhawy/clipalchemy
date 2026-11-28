/**
 * Plausible Stats API (v1) provider for the daily-stats job: page views and top sources
 * for one UTC day. Config: `PLAUSIBLE_API_KEY`, `PLAUSIBLE_SITE_ID`, optional
 * `PLAUSIBLE_BASE_URL` (self-hosted; default https://plausible.io). The parse/URL functions
 * are pure; `fetch` is injectable so tests never touch the network.
 */
import { formatUtcDate, type SourceVisitors } from "@clipalchemy/db";

export interface PlausibleConfig {
  apiKey: string;
  siteId: string;
  baseUrl: string;
}

export const DEFAULT_PLAUSIBLE_BASE_URL = "https://plausible.io";
const REQUEST_TIMEOUT_MS = 10_000;
const SOURCES_LIMIT = 50;

/** Returns the config, or `undefined` unless both the key and the site id are set. */
export function plausibleConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): PlausibleConfig | undefined {
  const apiKey = env.PLAUSIBLE_API_KEY?.trim();
  const siteId = env.PLAUSIBLE_SITE_ID?.trim();
  if (!apiKey || !siteId) return undefined;
  const baseUrl = (env.PLAUSIBLE_BASE_URL?.trim() || DEFAULT_PLAUSIBLE_BASE_URL).replace(/\/+$/, "");
  return { apiKey, siteId, baseUrl };
}

export function buildPageViewsUrl(config: PlausibleConfig, date: Date): string {
  const params = new URLSearchParams({
    site_id: config.siteId,
    period: "day",
    date: formatUtcDate(date),
    metrics: "pageviews",
  });
  return `${config.baseUrl}/api/v1/stats/aggregate?${params}`;
}

export function buildSourcesUrl(config: PlausibleConfig, date: Date): string {
  const params = new URLSearchParams({
    site_id: config.siteId,
    period: "day",
    date: formatUtcDate(date),
    property: "visit:source",
    metrics: "visitors",
    limit: String(SOURCES_LIMIT),
  });
  return `${config.baseUrl}/api/v1/stats/breakdown?${params}`;
}

/** Parses `{ results: { pageviews: { value } } }`. Throws on an unexpected shape. */
export function parsePageViews(payload: unknown): number {
  const value = (payload as { results?: { pageviews?: { value?: unknown } } } | null)?.results?.pageviews
    ?.value;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new Error("unexpected Plausible aggregate response");
  }
  return value;
}

/** Parses `{ results: [{ source, visitors }] }`; skips malformed rows, throws if not a list. */
export function parseSources(payload: unknown): SourceVisitors[] {
  const results = (payload as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw new Error("unexpected Plausible breakdown response");
  const sources: SourceVisitors[] = [];
  for (const row of results) {
    const { source, visitors } = (row ?? {}) as { source?: unknown; visitors?: unknown };
    const count = typeof visitors === "string" ? Number(visitors) : visitors;
    if (typeof source !== "string" || typeof count !== "number" || !Number.isFinite(count)) continue;
    sources.push({ name: source, visitors: count });
  }
  return sources;
}

type FetchLike = (url: string, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

async function getJson(config: PlausibleConfig, url: string, fetchFn: FetchLike): Promise<unknown> {
  const response = await fetchFn(url, {
    headers: { Authorization: `Bearer ${config.apiKey}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`Plausible API responded ${response.status}`);
  return response.json();
}

export interface PlausibleProvider {
  getPageViews(date: Date): Promise<number>;
  getSources(date: Date): Promise<SourceVisitors[]>;
}

export function createPlausibleProvider(
  config: PlausibleConfig,
  fetchFn: FetchLike = fetch as unknown as FetchLike,
): PlausibleProvider {
  return {
    getPageViews: async (date) => parsePageViews(await getJson(config, buildPageViewsUrl(config, date), fetchFn)),
    getSources: async (date) => parseSources(await getJson(config, buildSourcesUrl(config, date), fetchFn)),
  };
}
