"use client";

import { useRef, useState, useSyncExternalStore } from "react";

const noopSubscribe = () => () => {};

/**
 * Read-only share link + "Copy" button. The absolute URL is derived from the browser origin
 * (empty on the server, so the path shows first, then the full URL after hydration). Uses
 * `navigator.clipboard` when available, otherwise selects the text so Ctrl/Cmd+C works.
 */
export function ShareLink({ path }: { path: string }) {
  const origin = useSyncExternalStore(
    noopSubscribe,
    () => window.location.origin,
    () => "",
  );
  const url = `${origin}${path}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<string>("");

  async function copy() {
    const input = inputRef.current;
    try {
      await navigator.clipboard.writeText(url);
      setStatus("Link copied.");
    } catch {
      // No clipboard API (or permission denied): select-all so the user can copy manually.
      input?.focus();
      input?.select();
      setStatus("Press Ctrl/Cmd+C to copy the selected link.");
    }
  }

  return (
    <div className="cc-share">
      <label htmlFor="share-link" className="cat-label">
        Share link
      </label>
      <div className="cc-share-row">
        <input
          id="share-link"
          ref={inputRef}
          type="text"
          readOnly
          value={url}
          className="cc-share-input"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button type="button" className="btn cc-btn" onClick={copy}>
          Copy share link
        </button>
      </div>
      <p className="cat-hint" role="status" aria-live="polite">
        {status}
      </p>
    </div>
  );
}
