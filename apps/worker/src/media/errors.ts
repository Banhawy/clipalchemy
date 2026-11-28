import type { JobFailureCode } from "@clipalchemy/contract";

/**
 * A failure in the media layer. `code` maps 1:1 onto the contract's
 * `JobFailureCode`; `message` is safe to show to the end user (no URLs, keys,
 * or ffmpeg stderr). Low-level detail goes in `cause`.
 */
export class MediaError extends Error {
  readonly code: JobFailureCode;
  /**
   * Explicit override for the source chain: `true` stops it, `false` lets the next source try.
   * Unset → decided by `code` (see `isTerminalFailure` in chain.ts).
   */
  readonly terminal: boolean | undefined;

  constructor(code: JobFailureCode, message: string, options?: { cause?: unknown; terminal?: boolean }) {
    super(message, options?.cause === undefined ? undefined : { cause: options.cause });
    this.name = "MediaError";
    this.code = code;
    this.terminal = options?.terminal;
  }
}

export function isMediaError(err: unknown): err is MediaError {
  return err instanceof MediaError;
}
