import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

/**
 * Singleton Prisma client. Reused across hot reloads in dev to avoid exhausting
 * connections; both `web` (serverless) and `worker` import from here.
 */
export const prisma = globalForPrisma.prisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

// Re-export generated types + enums so consumers import everything from one place.
export * from "@prisma/client";

// Pure Analysis status state machine. Its `AnalysisStatus` string-literal union
// is exported as `AnalysisStatus` from "./status"; the Prisma enum of the same name
// (re-exported above) is a value+type with identical members, so we alias ours.
export {
  ANALYSIS_EVENTS,
  ANALYSIS_STATUSES,
  IllegalTransitionError,
  isTerminal,
  transition,
  type AnalysisEvent,
  type AnalysisStatus as AnalysisStatusLiteral,
} from "./status";

// Subscription status values + `isSubscribed` (Slice 9 / 13).
export {
  SUBSCRIBED_STATUSES,
  SUBSCRIPTION_STATUSES,
  isSubscribed,
  type SubscriptionStatus,
} from "./subscription";

// Credit gate + charge-once timing (Slice 9, #37).
export {
  OUT_OF_CREDITS_MESSAGE,
  completeAnalysis,
  evaluateCreditGate,
  failAnalysis,
  markProcessing,
  planCreditCharge,
  type AnalysisDb,
  type AnalysisRow,
  type AnalysisTable,
  type AnalysisTx,
  type AnalysisUpdateData,
  type CompleteAnalysisInput,
  type CompleteAnalysisResult,
  type CreditChargePlan,
  type CreditChargeSkipReason,
  type CreditGateDecision,
  type CreditGateUser,
  type FailAnalysisResult,
  type JsonInput,
  type MarkProcessingResult,
  type PlanCreditChargeInput,
  type UserCreditRow,
  type UserCreditTable,
} from "./credits";

// Stripe event mapping (Slice 13, #41).
export {
  HANDLED_STRIPE_EVENT_TYPES,
  PLANS,
  StripeEventMappingError,
  applyStripeEvent,
  applyUserSubscriptionUpdate,
  isPlanId,
  type ApplyUserSubscriptionUpdateResult,
  type CheckoutSessionCompletedEvent,
  type HandledStripeEvent,
  type InvoicePaidEvent,
  type PlanEffect,
  type PlanId,
  type StripeCustomerRef,
  type StripeEventConfig,
  type StripeEventLike,
  type StripeLineItemLike,
  type StripeListLike,
  type SubscriptionDb,
  type SubscriptionDeletedEvent,
  type SubscriptionUpdatedEvent,
  type SubscriptionUserTable,
  type UnhandledStripeEvent,
  type UserSubscriptionUpdate,
} from "./stripe-events";

// Read-side Analysis queries + public DTO (Slice 2 #30 / Slice 6 #34).
export {
  ANALYSIS_VIEW_SELECT,
  DEFAULT_ANALYSES_PAGE_SIZE,
  MAX_ANALYSES_PAGE_SIZE,
  getAnalysisForUser,
  listAnalysesForUser,
  toAnalysisView,
  type AnalysisIngredientView,
  type AnalysisPage,
  type AnalysisQueryDb,
  type AnalysisQueryTable,
  type AnalysisView,
  type AnalysisViewRow,
  type ListAnalysesOptions,
} from "./analysis-queries";

// Daily stats aggregation (Slice 14, #42).
export {
  MAX_STORED_SOURCES,
  addUtcDays,
  computeDailyStats,
  formatUtcDate,
  normalizeSources,
  parseUtcDateParam,
  startOfUtcDay,
  viewsChangePercent,
  yesterdayUtc,
  type ComputeDailyStatsInput,
  type ComputeDailyStatsResult,
  type DailyStatsData,
  type DailyStatsDb,
  type DailyStatsProviders,
  type DailyStatsUserWhere,
  type PreviousDailyStats,
  type SourceVisitors,
} from "./daily-stats";

// Stripe webhook idempotency (Slice 13, #41).
export {
  applyStripeUpdateOnce,
  recordStripeEventOnce,
  type ProcessStripeEventResult,
  type ProcessedStripeEventTable,
  type StripeEventDb,
  type StripeEventLogDb,
  type StripeEventTx,
} from "./stripe-idempotency";

// Custom Categories + Prompt Templates, owner-scoped (Slice 11, #39) and visibility toggle (Slice 12, #40).
export {
  CUSTOM_CATEGORY_SELECT,
  PROMPT_TEMPLATE_SELECT,
  createCustomCategory,
  createPromptTemplate,
  deleteCustomCategory,
  deletePromptTemplate,
  getCustomCategory,
  listCategoryAnalyses,
  listCustomCategories,
  listPromptTemplates,
  setCustomCategoryPublic,
  toCustomCategoryView,
  toPromptTemplateView,
  updateCustomCategory,
  updatePromptTemplate,
  type CategoryAnalysisTable,
  type CustomCategoryDb,
  type CustomCategoryRow,
  type CustomCategoryTable,
  type CustomCategoryView,
  type CustomCategoryWrite,
  type Found,
  type NotFound,
  type OwnedResult,
  type PromptTemplateRow,
  type PromptTemplateTable,
  type PromptTemplateView,
  type PromptTemplateWriteInput,
} from "./custom-categories";

// Public Custom Category sharing: scoped queries + public-safe DTOs (Slice 12, #40).
export {
  PUBLIC_ANALYSIS_CARD_SELECT,
  PUBLIC_ANALYSIS_SELECT,
  PUBLIC_CATEGORY_ANALYSES_LIMIT,
  getPublicAnalysis,
  getPublicCategory,
  toPublicAnalysisCard,
  toPublicAnalysisView,
  visibleCategoryWhere,
  type CategoryVisibilityWhere,
  type PublicAnalysisCard,
  type PublicAnalysisCardRow,
  type PublicAnalysisPage,
  type PublicAnalysisQueryRow,
  type PublicAnalysisRow,
  type PublicAnalysisView,
  type PublicCategoryPage,
  type PublicCategoryRow,
  type PublicCategorySummary,
  type PublicIngredientView,
  type PublicQueryDb,
} from "./public-analysis";
