import { SignatureError } from "@upstash/qstash";

/** The slice of QStash's `Receiver` we use (injectable so tests need no real keys). */
export interface ReceiverLike {
  verify(request: { body: string; signature: string; url?: string }): Promise<boolean>;
}

export interface VerifyInput {
  /** The request body exactly as received on the wire — NOT re-serialized JSON. */
  rawBody: string;
  /** Value of the `Upstash-Signature` header. */
  signature: string | undefined;
  /** Full URL the message was published to (`${WORKER_URL}/jobs`). Omit to skip the `sub` check. */
  url?: string;
}

export interface VerifyDeps {
  receiver: ReceiverLike;
}

/**
 * Verify a QStash delivery. Resolves `true` for a valid signature and `false` for a
 * missing/invalid one (wrong key, expired, tampered body, wrong destination URL).
 * Anything else (e.g. no signing keys configured, receiver bug) is NOT swallowed: it
 * rethrows so the caller fails closed with a 5xx rather than reporting "unauthorized".
 */
export async function verifyQStashRequest(input: VerifyInput, deps: VerifyDeps): Promise<boolean> {
  if (!input.signature) return false;
  try {
    return await deps.receiver.verify({
      body: input.rawBody,
      signature: input.signature,
      ...(input.url !== undefined && { url: input.url }),
    });
  } catch (error) {
    if (error instanceof SignatureError) return false;
    throw error;
  }
}
