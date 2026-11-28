import type { JobFailureCode } from "@clipalchemy/contract";

/**
 * A failure in the post-media pipeline (model call, response parsing, upload).
 * `code` maps 1:1 onto the contract's `JobFailureCode`; `message` is safe to
 * show to the end user (no keys, URLs, raw model output or stack traces).
 * Low-level detail goes in `cause`.
 */
export class PipelineError extends Error {
  readonly code: JobFailureCode;

  constructor(code: JobFailureCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PipelineError";
    this.code = code;
  }
}

export function isPipelineError(err: unknown): err is PipelineError {
  return err instanceof PipelineError;
}
