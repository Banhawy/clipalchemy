import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { MAX_DOWNLOAD_BYTES, resolveContentType } from "../lib";
import { MediaError } from "./errors";
import { backoffDelay, defaultSleep, isRetryableStatus, type Sleep } from "./retry";

export interface DownloadDeps {
  fetch: typeof fetch;
  /** Extra attempts after the first (default 2 → 3 attempts total). */
  retries?: number;
  /** Per-attempt timeout covering headers + body. Default 60s. */
  timeoutMs?: number;
  sleep?: Sleep;
  backoffMs?: number;
  /** Size cap in bytes. Default MAX_DOWNLOAD_BYTES (40MB). */
  maxBytes?: number;
  /** Where to create the temp file. Default os.tmpdir(). */
  tmpDir?: string;
}

export interface DownloadedVideo {
  filePath: string;
  sizeBytes: number;
  contentType: string;
}

const TOO_LARGE_MESSAGE =
  "This video is too large to analyze (limit 40MB). Try a shorter clip.";
const DOWNLOAD_FAILED_MESSAGE =
  "We couldn't download this video. Please try again in a moment.";

/**
 * SSRF guard. A direct video URL comes from a third-party scraper response, so
 * it must never be allowed to point the worker at our own network.
 *
 * Rejects non-http(s), `localhost`-style / single-label / `.local` / `.internal`
 * hostnames, and literal private, loopback, link-local (incl. the cloud
 * metadata IP 169.254.169.254), CGNAT, multicast and reserved IPv4/IPv6
 * addresses (WHATWG URL parsing already normalizes `2130706433`, `0x7f.1`,
 * `[::ffff:127.0.0.1]` etc. into canonical IP literals before we look at them).
 *
 * NOT covered (out of scope): a public hostname whose DNS record resolves to a
 * private address (DNS rebinding). Closing that needs resolving the name and
 * pinning the connection to the checked IP, or an egress firewall on the VPS.
 */
export function isPublicHttpUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  if (host.startsWith("[")) return isPublicIPv6(host.slice(1, -1));
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return isPublicIPv4(host.split(".").map(Number));

  if (!host.includes(".")) return false; // localhost, intranet single-label names, "metadata"
  return !/(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp)$/.test(host);
}

function isPublicIPv4([a, b, c]: number[]): boolean {
  if (a === undefined || b === undefined || c === undefined) return false;
  if (a === 0 || a === 10 || a === 127) return false; // "this" net, private, loopback
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 169 && b === 254) return false; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 0 && c === 0) return false; // IETF protocol assignments
  if (a === 192 && b === 168) return false;
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

function isPublicIPv6(addr: string): boolean {
  const groups = expandIPv6(addr);
  if (!groups) return false;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups as [number, number, number, number, number, number, number, number];
  const embeddedV4 = [g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff];

  if (groups.every((g) => g === 0)) return false; // ::
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) return false; // ::1
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) {
    return isPublicIPv4(embeddedV4); // IPv4-mapped (::ffff:a.b.c.d) / IPv4-compatible
  }
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isPublicIPv4(embeddedV4); // NAT64 64:ff9b::/96
  }
  if (g0 === 0x2002) return isPublicIPv4([g1 >> 8, g1 & 0xff, g2 >> 8, g2 & 0xff]); // 6to4
  if ((g0 & 0xfe00) === 0xfc00) return false; // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return false; // fe80::/10 link-local
  if ((g0 & 0xff00) === 0xff00) return false; // multicast
  return true;
}

/** Expand an (already URL-normalized, so no embedded dotted quad) IPv6 literal to 8 hextets. */
function expandIPv6(addr: string): number[] | null {
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const parse = (part: string): number[] | null => {
    if (part === "") return [];
    const out: number[] = [];
    for (const h of part.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(h)) return null;
      out.push(parseInt(h, 16));
    }
    return out;
  };
  const head = parse(halves[0]!);
  const tail = halves.length === 2 ? parse(halves[1]!) : [];
  if (!head || !tail) return null;
  if (halves.length === 1) return head.length === 8 ? head : null;
  const fill = 8 - head.length - tail.length;
  if (fill < 1) return null;
  return [...head, ...new Array<number>(fill).fill(0), ...tail];
}

/** Non-retryable failure inside the retry loop. */
class Fatal extends Error {
  constructor(readonly media: MediaError) {
    super(media.message);
  }
}

class SizeLimitExceeded extends Error {}

function limitBytes(maxBytes: number): Transform {
  let seen = 0;
  return new Transform({
    transform(chunk: Buffer, _enc, cb) {
      seen += chunk.length;
      if (seen > maxBytes) cb(new SizeLimitExceeded());
      else cb(null, chunk);
    },
  });
}

/**
 * Stream a direct video URL to a temp file (never buffering the whole body).
 * Enforces the size cap from Content-Length up front and by counting streamed
 * bytes; the partial file is deleted on any failure. Transient failures
 * (network, timeout, 429, 5xx) are retried with exponential backoff.
 * URLs (and every redirect hop) must pass `isPublicHttpUrl`.
 */
export async function downloadVideo(directUrl: string, deps: DownloadDeps): Promise<DownloadedVideo> {
  const retries = deps.retries ?? 2;
  const timeoutMs = deps.timeoutMs ?? 60_000;
  const sleep = deps.sleep ?? defaultSleep;
  const backoffMs = deps.backoffMs ?? 2000;
  const maxBytes = deps.maxBytes ?? MAX_DOWNLOAD_BYTES;
  const dir = deps.tmpDir ?? tmpdir();

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) await sleep(backoffDelay(backoffMs, attempt - 1));
    const filePath = path.join(dir, `clipalchemy-dl-${randomUUID()}.video`);
    try {
      return await attemptDownload(directUrl, filePath, deps.fetch, maxBytes, timeoutMs);
    } catch (err) {
      await rm(filePath, { force: true });
      if (err instanceof Fatal) throw err.media;
      lastError = err;
    }
  }
  throw new MediaError("download_failed", DOWNLOAD_FAILED_MESSAGE, { cause: lastError });
}

const MAX_REDIRECTS = 5;

/**
 * Follows redirects by hand so EVERY hop passes the SSRF guard (an open
 * redirect on a public CDN must not be able to bounce us to 169.254.169.254).
 */
async function fetchWithGuardedRedirects(
  startUrl: string,
  fetchFn: typeof fetch,
  signal: AbortSignal,
): Promise<Response> {
  let url = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetchFn(url, { signal, redirect: "manual" });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!location) return res;
    void res.body?.cancel().catch(() => {});
    let next: string;
    try {
      next = new URL(location, url).toString();
    } catch {
      throw new Fatal(new MediaError("download_failed", DOWNLOAD_FAILED_MESSAGE));
    }
    if (!isPublicHttpUrl(next)) {
      throw new Fatal(new MediaError("download_failed", DOWNLOAD_FAILED_MESSAGE));
    }
    url = next;
  }
  throw new Fatal(new MediaError("download_failed", DOWNLOAD_FAILED_MESSAGE));
}

async function attemptDownload(
  url: string,
  filePath: string,
  fetchFn: typeof fetch,
  maxBytes: number,
  timeoutMs: number,
): Promise<DownloadedVideo> {
  // Checked before any request is made.
  if (!isPublicHttpUrl(url)) {
    throw new Fatal(new MediaError("download_failed", DOWNLOAD_FAILED_MESSAGE));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("download timed out")), timeoutMs);
  try {
    const res = await fetchWithGuardedRedirects(url, fetchFn, controller.signal);
    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      if (!isRetryableStatus(res.status)) {
        throw new Fatal(
          new MediaError("download_failed", DOWNLOAD_FAILED_MESSAGE, {
            cause: new Error(`download responded ${res.status}`),
          }),
        );
      }
      throw new Error(`download responded ${res.status}`);
    }

    const declared = Number(res.headers.get("content-length"));
    if (res.headers.get("content-length") !== null && Number.isFinite(declared) && declared > maxBytes) {
      void res.body?.cancel().catch(() => {});
      throw new Fatal(new MediaError("video_too_large", TOO_LARGE_MESSAGE));
    }
    if (!res.body) throw new Error("download response had no body");

    try {
      await pipeline(
        Readable.fromWeb(res.body as unknown as WebReadableStream<Uint8Array>),
        limitBytes(maxBytes),
        createWriteStream(filePath),
        { signal: controller.signal },
      );
    } catch (err) {
      if (err instanceof SizeLimitExceeded) {
        throw new Fatal(new MediaError("video_too_large", TOO_LARGE_MESSAGE));
      }
      throw err;
    }

    const { size } = await stat(filePath);
    if (size === 0) throw new Error("downloaded file is empty");
    const headers = Object.fromEntries(res.headers.entries());
    return { filePath, sizeBytes: size, contentType: resolveContentType(headers, url) };
  } finally {
    clearTimeout(timer);
  }
}
