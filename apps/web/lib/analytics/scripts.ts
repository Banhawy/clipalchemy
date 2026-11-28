/**
 * Client analytics script config, strictly env-gated: with no env set, nothing renders.
 * Values are validated because they end up inside script tags.
 */

export interface AnalyticsScriptConfig {
  /** Google Analytics 4 measurement id (`G-XXXX`). */
  ga?: { measurementId: string };
  /** Plausible tracking script. */
  plausible?: { domain: string; src: string };
}

const GA_ID_RE = /^G-[A-Z0-9]{4,20}$/;
// Hostname(s), optionally comma-separated for rollups (Plausible accepts that in data-domain).
const PLAUSIBLE_DOMAIN_RE = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(,[a-z0-9]([a-z0-9.-]*[a-z0-9])?)*$/i;
export const DEFAULT_PLAUSIBLE_SCRIPT_SRC = "https://plausible.io/js/script.js";

export function analyticsScriptConfig(
  env: Record<string, string | undefined> = process.env,
): AnalyticsScriptConfig {
  const config: AnalyticsScriptConfig = {};

  const gaId = env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim();
  if (gaId && GA_ID_RE.test(gaId)) config.ga = { measurementId: gaId };

  const domain = env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN?.trim();
  if (domain && PLAUSIBLE_DOMAIN_RE.test(domain)) {
    const custom = env.NEXT_PUBLIC_PLAUSIBLE_SCRIPT_SRC?.trim();
    config.plausible = {
      domain,
      src: custom && custom.startsWith("https://") ? custom : DEFAULT_PLAUSIBLE_SCRIPT_SRC,
    };
  }
  return config;
}
