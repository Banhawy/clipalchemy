export { detectPlatform, type Platform } from "./platform";
export {
  resolveContentType,
  DEFAULT_VIDEO_CONTENT_TYPE,
  type HeaderValue,
  type HeadersRecord,
} from "./content-type";
export {
  planCompression,
  GEMINI_INLINE_LIMIT_BYTES,
  MAX_DOWNLOAD_BYTES,
  COMPRESSION_TARGET_RATIO,
  type CompressionPlan,
} from "./compression";
export { analysisCacheKey } from "./cache-key";
export { planYoutubeDirect, shouldFallBackFromDirect, type YoutubeDirectPlan } from "./youtube-direct";
