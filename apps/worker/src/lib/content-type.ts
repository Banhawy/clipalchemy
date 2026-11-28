export type HeaderValue = string | string[] | undefined;
export type HeadersRecord = Record<string, HeaderValue>;

export const DEFAULT_VIDEO_CONTENT_TYPE = "video/mp4";

const EXTENSION_TYPES: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  "3gp": "video/3gpp",
  "3g2": "video/3gpp2",
  mpeg: "video/mpeg",
  mpg: "video/mpeg",
  flv: "video/x-flv",
  wmv: "video/x-ms-wmv",
  ogv: "video/ogg",
  ts: "video/mp2t",
};

/** Matches `video/<subtype>` with a sane token for the subtype. */
const VIDEO_TYPE = /^video\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

function getHeader(headers: HeadersRecord, name: string): string | undefined {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== name) continue;
    const value = headers[key];
    const first = Array.isArray(value) ? value[0] : value;
    if (typeof first === "string") return first;
  }
  return undefined;
}

function typeFromHeader(headers: HeadersRecord): string | null {
  const raw = getHeader(headers, "content-type");
  if (!raw) return null;
  // Strip parameters such as `; charset=utf-8`.
  const mime = (raw.split(";")[0] ?? "").trim().toLowerCase();
  // Generic types (application/octet-stream, binary/octet-stream, text/html...)
  // and anything that isn't video/* fall through to extension inference.
  return VIDEO_TYPE.test(mime) ? mime : null;
}

function typeFromUrl(url: string): string | null {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    // Not absolute: drop query/fragment by hand.
    pathname = url.split(/[?#]/)[0] ?? "";
  }
  const lastSegment = pathname.split("/").pop() ?? "";
  const dot = lastSegment.lastIndexOf(".");
  if (dot === -1) return null;
  const ext = lastSegment.slice(dot + 1).toLowerCase();
  return EXTENSION_TYPES[ext] ?? null;
}

/**
 * Resolve the MIME type to send to Gemini for a downloaded video.
 * Order: valid `video/*` Content-Type header → URL path extension → `video/mp4`.
 */
export function resolveContentType(headers: HeadersRecord, url: string): string {
  return typeFromHeader(headers) ?? typeFromUrl(url) ?? DEFAULT_VIDEO_CONTENT_TYPE;
}
