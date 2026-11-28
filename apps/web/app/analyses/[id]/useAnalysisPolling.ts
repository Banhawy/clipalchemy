"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalysisView } from "@clipalchemy/db";
import { nextPollDelayMs, type PollState } from "@/lib/polling";

export interface AnalysisPolling {
  analysis: AnalysisView;
  /** True while polling has given up (repeated errors) and a manual retry is offered. */
  stalled: boolean;
  /** Non-null after a failed poll; cleared by the next success. */
  error: string | null;
  retry: () => void;
}

/**
 * Polls `GET /api/analyses/:id` until the Analysis is terminal. The schedule (interval,
 * backoff, when to stop) comes from the pure `nextPollDelayMs`. Polling stops on unmount.
 */
export function useAnalysisPolling(initial: AnalysisView): AnalysisPolling {
  const [analysis, setAnalysis] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [stalled, setStalled] = useState(false);
  const [attempt, setAttempt] = useState(0); // bump to restart the loop after a manual retry
  const id = initial.id;

  const stateRef = useRef<PollState>({ status: initial.status, consecutiveErrors: 0 });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    setStalled(false);
    stateRef.current = { status: stateRef.current.status, consecutiveErrors: 0 };

    const schedule = () => {
      const delay = nextPollDelayMs(stateRef.current);
      if (delay === null) {
        if (!["complete", "failed"].includes(stateRef.current.status ?? "")) setStalled(true);
        return;
      }
      timer = setTimeout(poll, delay);
    };

    const poll = async () => {
      controller = new AbortController();
      try {
        const res = await fetch(`/api/analyses/${encodeURIComponent(id)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (cancelled) return;
        if (!res.ok) {
          stateRef.current = {
            status: stateRef.current.status,
            consecutiveErrors: stateRef.current.consecutiveErrors + 1,
            lastHttpStatus: res.status,
          };
          setError(
            res.status === 401
              ? "You've been signed out. Sign in again to keep watching this analysis."
              : res.status === 404
                ? "This analysis could not be found."
                : "Having trouble reaching the server. Retrying…",
          );
        } else {
          const next = (await res.json()) as AnalysisView;
          if (cancelled) return;
          stateRef.current = { status: next.status, consecutiveErrors: 0 };
          setError(null);
          setAnalysis(next);
        }
      } catch {
        if (cancelled) return; // aborted by unmount
        stateRef.current = {
          status: stateRef.current.status,
          consecutiveErrors: stateRef.current.consecutiveErrors + 1,
        };
        setError("Having trouble reaching the server. Retrying…");
      }
      schedule();
    };

    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      controller?.abort();
    };
  }, [id, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { analysis, stalled, error, retry };
}
