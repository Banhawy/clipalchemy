import { z } from "zod";

/**
 * Shared job / result / status contracts between `web` and `worker`.
 * Single source of truth: drift is a type error.
 */
export const CONTRACT_VERSION = "0.0.0";

export const PingSchema = z.object({
  ok: z.literal(true),
});

export type Ping = z.infer<typeof PingSchema>;

export * from "./status";
export * from "./job";
export * from "./config";
export * from "./platform";
export * from "./start-analysis";
export * from "./custom-category";
export * from "./fixtures";
