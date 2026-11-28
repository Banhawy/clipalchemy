import type { DailyStatsProviders } from "@clipalchemy/db";
import { createPlausibleProvider, plausibleConfigFromEnv } from "./plausible";
import { stripeRevenueProvider } from "./stripe-revenue";

/**
 * Builds the daily-stats providers from env. A provider whose env is missing is simply
 * omitted, which `computeDailyStats` reports as a "not configured" warning.
 */
export function buildProvidersFromEnv(
  env: Record<string, string | undefined> = process.env,
): DailyStatsProviders {
  const providers: DailyStatsProviders = {};
  const revenue = stripeRevenueProvider(env);
  if (revenue) providers.getRevenueCents = revenue;
  const plausibleConfig = plausibleConfigFromEnv(env);
  if (plausibleConfig) {
    const plausible = createPlausibleProvider(plausibleConfig);
    providers.getPageViews = plausible.getPageViews;
    providers.getSources = plausible.getSources;
  }
  return providers;
}
