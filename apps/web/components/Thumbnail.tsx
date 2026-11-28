import Image from "next/image";
import { isNextImageHost, safeImageUrl } from "@/lib/analysis-view";

/**
 * Thumbnail in a fixed-aspect frame. Vercel Blob hosts (allowed in `next.config.ts`) go
 * through `next/image`; anything else falls back to a plain `<img>` (only http(s) URLs).
 */
export function Thumbnail({
  url,
  alt,
  className = "",
  sizes = "(max-width: 640px) 100vw, 320px",
}: {
  url: string | null | undefined;
  alt: string;
  className?: string;
  sizes?: string;
}) {
  const src = safeImageUrl(url);
  return (
    <div className={`thumb ${className}`.trim()}>
      {src ? (
        isNextImageHost(src) ? (
          <Image src={src} alt={alt} fill sizes={sizes} />
        ) : (
          // Plain <img>: this host is not in next.config `images.remotePatterns`.
          <img src={src} alt={alt} loading="lazy" referrerPolicy="no-referrer" />
        )
      ) : (
        <span className="thumb-empty" aria-hidden="true">
          ▶
        </span>
      )}
    </div>
  );
}
