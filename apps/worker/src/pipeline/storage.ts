import { readFile } from "node:fs/promises";
import { BlobNotFoundError, head, put } from "@vercel/blob";
import type { Ingredient } from "@clipalchemy/contract";
import { blobKeys } from "./keys";

/**
 * Everything needed to reproduce a `JobSuccess` without touching media or AI —
 * INCLUDING ingredients and transcripts (the old processor dropped them on
 * cache hits).
 */
export interface CachedAnalysis {
  title: string;
  output: string;
  model: string;
  ingredients?: Ingredient[];
  transcriptEnglish?: string;
  transcriptOtherLanguage?: string;
  thumbnailUrl?: string;
  videoUrl?: string;
  mimeType?: string;
  /** ISO-8601 time the entry was written. */
  cachedAt: string;
}

export interface BlobStore {
  /** Upload the (possibly compressed) video; resolves its public URL. */
  putVideo(sourceUrl: string, filePath: string, contentType: string): Promise<string>;
  /** Upload the JPEG thumbnail; resolves its public URL. */
  putThumbnail(sourceUrl: string, jpeg: Buffer): Promise<string>;
  /** Resolves the cached analysis for url+prompt, or null on a miss / unreadable entry. */
  getCache(sourceUrl: string, prompt: string): Promise<CachedAnalysis | null>;
  putCache(sourceUrl: string, prompt: string, entry: CachedAnalysis): Promise<void>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const optString = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

/**
 * Defensive parse of a cache blob. A corrupt / foreign / old-shape entry is a
 * cache MISS (null), never an error: the job just recomputes.
 */
export function parseCachedAnalysis(raw: unknown): CachedAnalysis | null {
  if (!isRecord(raw)) return null;
  const { title, output, model, cachedAt } = raw;
  if (typeof title !== "string" || !title || typeof output !== "string" || !output) return null;
  if (typeof model !== "string" || typeof cachedAt !== "string") return null;

  let ingredients: Ingredient[] | undefined;
  if (raw.ingredients !== undefined) {
    if (!Array.isArray(raw.ingredients)) return null;
    ingredients = [];
    for (const i of raw.ingredients) {
      if (!isRecord(i) || typeof i.name !== "string") return null;
      ingredients.push({ name: i.name, quantity: optString(i.quantity) ?? "", unit: optString(i.unit) ?? "" });
    }
  }

  const entry: CachedAnalysis = { title, output, model, cachedAt };
  if (ingredients) entry.ingredients = ingredients;
  for (const key of ["transcriptEnglish", "transcriptOtherLanguage", "thumbnailUrl", "videoUrl", "mimeType"] as const) {
    const v = optString(raw[key]);
    if (v !== undefined) entry[key] = v;
  }
  return entry;
}

export interface VercelBlobDeps {
  put?: typeof put;
  head?: typeof head;
  fetch?: typeof fetch;
  readFile?: (path: string) => Promise<Buffer>;
}

/** Cache entries are overwritten in place; keep the CDN from serving a stale copy for long. */
const CACHE_CONTROL_MAX_AGE_S = 60;

/**
 * Vercel Blob implementation. All paths come from `blobKeys` (reads and writes
 * share the same builders). Objects are public: the video/thumbnail URLs are
 * rendered in the UI, and a Blob store has a single access mode. The cache JSON
 * is therefore also public, but its path is an unguessable sha256 of url+prompt.
 *
 * UNVERIFIED against a real store (no token available when written).
 */
export function createVercelBlobStore(token: string, deps: VercelBlobDeps = {}): BlobStore {
  const putBlob = deps.put ?? put;
  const headBlob = deps.head ?? head;
  const fetchFn = deps.fetch ?? fetch;
  const read = deps.readFile ?? readFile;
  // Deterministic paths: re-processing the same source overwrites instead of throwing or piling up suffixes.
  const base = { access: "public", token, addRandomSuffix: false, allowOverwrite: true } as const;

  return {
    async putVideo(sourceUrl, filePath, contentType) {
      const body = await read(filePath);
      const res = await putBlob(blobKeys.video(sourceUrl), body, { ...base, contentType });
      return res.url;
    },

    async putThumbnail(sourceUrl, jpeg) {
      const res = await putBlob(blobKeys.thumbnail(sourceUrl), jpeg, { ...base, contentType: "image/jpeg" });
      return res.url;
    },

    async getCache(sourceUrl, prompt) {
      let url: string;
      try {
        url = (await headBlob(blobKeys.analysisCache(sourceUrl, prompt), { token })).url;
      } catch (err) {
        if (err instanceof BlobNotFoundError) return null;
        throw err;
      }
      const res = await fetchFn(url, { headers: { "cache-control": "no-cache" } });
      if (!res.ok) return null;
      try {
        return parseCachedAnalysis(await res.json());
      } catch {
        return null;
      }
    },

    async putCache(sourceUrl, prompt, entry) {
      await putBlob(blobKeys.analysisCache(sourceUrl, prompt), JSON.stringify(entry), {
        ...base,
        contentType: "application/json",
        cacheControlMaxAge: CACHE_CONTROL_MAX_AGE_S,
      });
    },
  };
}
