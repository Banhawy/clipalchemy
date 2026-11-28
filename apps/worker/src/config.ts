/**
 * Worker runtime configuration, parsed from an env record (injectable for tests).
 *
 * Kept separate from `index.ts` so `/health` and the unit tests never need real
 * secrets; only the server entrypoint calls `loadConfig(process.env)` (and fails
 * fast, naming every missing variable at once).
 */

/** Which job processor the worker runs: the real pipeline, or the canned stub (smoke tests). */
export type ProcessorKind = "real" | "stub";

import { collectAcquisitionConfig, type AcquisitionConfig } from "./acquisition-config";

/**
 * Env vars the REAL processor needs (Gemini, Vercel Blob). Mirrors `REQUIRED_ENV` in
 * `./pipeline/deps` (asserted equal in config.test.ts) but is duplicated here so loading
 * config never pulls in the AI/Blob SDKs. `APIHUT_API_KEY` is optional: it only enables the
 * apihut source (see acquisition-config.ts, which also fails fast when the chosen order has
 * no usable source).
 */
export const REAL_PROCESSOR_ENV = ["GEMINI_API_KEY", "BLOB_READ_WRITE_TOKEN"] as const;

export interface WorkerConfig {
  /** `PROCESSOR=stub` selects the stub; anything else (unset) is the real pipeline. */
  processor: ProcessorKind;
  port: number;
  databaseUrl: string;
  qstashCurrentSigningKey: string;
  qstashNextSigningKey: string;
  /**
   * Public origin of this worker (the same value web uses as `WORKER_URL`). Optional:
   * when set, the QStash signature's `sub` claim is checked against `${workerUrl}/jobs`,
   * so a signature minted for another endpoint of the same QStash account is rejected.
   */
  workerUrl: string | undefined;
  /** Video-acquisition settings; only parsed (and validated) for the real processor. */
  acquisition: AcquisitionConfig | undefined;
}

export class ConfigError extends Error {
  readonly missing: string[];
  readonly invalid: string[];

  constructor(missing: string[], invalid: string[]) {
    const parts: string[] = [];
    if (missing.length > 0) parts.push(`missing required env var(s): ${missing.join(", ")}`);
    if (invalid.length > 0) parts.push(`invalid env var(s): ${invalid.join("; ")}`);
    super(`Invalid worker configuration — ${parts.join(" | ")}`);
    this.name = "ConfigError";
    this.missing = missing;
    this.invalid = invalid;
  }
}

export const DEFAULT_PORT = 8080;

type Env = Readonly<Record<string, string | undefined>>;

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Parse + validate the worker env. Throws `ConfigError` listing every problem. Never echoes values. */
export function loadConfig(env: Env): WorkerConfig {
  const missing: string[] = [];
  const invalid: string[] = [];

  const required = (name: string): string => {
    const value = nonEmpty(env[name]);
    if (value === undefined) missing.push(name);
    return value ?? "";
  };

  const databaseUrl = required("DATABASE_URL");
  const qstashCurrentSigningKey = required("QSTASH_CURRENT_SIGNING_KEY");
  const qstashNextSigningKey = required("QSTASH_NEXT_SIGNING_KEY");

  // Real processor secrets are only required when the real processor is selected.
  let processor: ProcessorKind = "real";
  const rawProcessor = nonEmpty(env.PROCESSOR);
  if (rawProcessor !== undefined) {
    if (rawProcessor === "real" || rawProcessor === "stub") processor = rawProcessor;
    else invalid.push('PROCESSOR must be "real" or "stub"');
  }
  let acquisition: AcquisitionConfig | undefined;
  if (processor === "real") {
    for (const name of REAL_PROCESSOR_ENV) required(name);
    acquisition = collectAcquisitionConfig(env, missing, invalid);
  }

  let port = DEFAULT_PORT;
  const rawPort = nonEmpty(env.PORT);
  if (rawPort !== undefined) {
    const parsed = Number(rawPort);
    if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535) port = parsed;
    else invalid.push("PORT must be an integer between 1 and 65535");
  }

  let workerUrl: string | undefined;
  const rawWorkerUrl = nonEmpty(env.WORKER_URL);
  if (rawWorkerUrl !== undefined) {
    try {
      const url = new URL(rawWorkerUrl);
      if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("protocol");
      workerUrl = rawWorkerUrl.replace(/\/+$/, "");
    } catch {
      invalid.push("WORKER_URL must be an absolute http(s) URL");
    }
  }

  if (missing.length > 0 || invalid.length > 0) throw new ConfigError(missing, invalid);

  return { processor, port, databaseUrl, qstashCurrentSigningKey, qstashNextSigningKey, workerUrl, acquisition };
}

/** Acquisition settings alone, for the pipeline composition root. Throws `ConfigError` on any problem. */
export function loadAcquisitionConfig(env: Env): AcquisitionConfig {
  const missing: string[] = [];
  const invalid: string[] = [];
  const config = collectAcquisitionConfig(env, missing, invalid);
  if (missing.length > 0 || invalid.length > 0) throw new ConfigError(missing, invalid);
  return config;
}

export type { AcquisitionConfig } from "./acquisition-config";
