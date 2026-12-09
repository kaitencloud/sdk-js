// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// @kaitencloud/client — Kaiten JavaScript client SDK.
//
// Plumbing (generated client, transport, runtime primitives, config types)
// lives in ./core. The curated client surface and the embedded-component /
// domain types live beside it.

// The ~8000 lines of generated OpenAPI types/operations live under a
// `KaitenApi` namespace instead of flooding the top-level (collisions, snake_case
// leaks). Curated types are still promoted to the top level individually (here,
// and via ./client/types.ts which cherry-picks the few generated types the SDK
// surface exposes). Reach a raw generated type with `KaitenApi.*`.
export * as KaitenApi from "./core/index.ts";

// Curated runtime + config surface, promoted back to the top level:
export {
  BoundaryPendingError,
  CHECKOUT_SESSION_TOKEN_PREFIX,
  CheckoutSessionClosedError,
  CheckoutTokenMissingError,
  client,
  DueTodayChangedError,
  InvalidTransactionIdError,
  KaitenError,
  KaitenNetworkError,
  KaitenTransport,
  ProviderUnavailableError,
  QuotaExceededError,
  RateLimitedError,
  TransactionIdReusedError,
  TurnstileFailedError,
  TurnstileUnavailableError,
  assertPublishableKey,
  assertPublishableKeyShape,
  isCheckoutSessionToken,
  isPublishableKey,
  isPublishableKeyShape,
  retry,
} from "./core/index.ts";
export type {
  AuthenticatedKaitenProviderConfig,
  CreateClientConfig,
  KaitenAnonymousCheckoutClientConfig,
  KaitenApiError,
  KaitenAuthScheme,
  KaitenCheckoutTokenStorage,
  KaitenClientConfig,
  KaitenCustomerSession,
  KaitenCustomerSessionProvider,
  KaitenFetch,
  KaitenPollingConfig,
  KaitenProviderConfig,
  KaitenThrownError,
  KaitenSessionClientConfig,
  PublicKaitenProviderConfig,
  RetryOptions,
  TransactionIdReusedOriginal,
} from "./core/index.ts";

export { majorUnitAmount } from "./client/money.ts";
export type { MinorUnitPrice } from "./client/money.ts";

export { KaitenClient } from "./client/client.ts";
export { KaitenSessionClient } from "./client/session-client.ts";
export {
  CHECKOUT_RETURN_PARAM,
  KaitenAnonymousCheckoutClient,
  clearCheckoutReturn,
  readCheckoutReturn,
} from "./client/anonymous-checkout-client.ts";
export type { KaitenAnonymousCheckoutClientLike } from "./client/anonymous-checkout-client.ts";
export { checkStartCheckoutInput } from "./client/anonymous-checkout-input.ts";
export type { KaitenSessionClientLike } from "./client/session-client.ts";
export type {
  KaitenClientLike,
  KaitenComponentsModule,
  KaitenCustomersModule,
  KaitenInstancesModule,
  KaitenLicensesModule,
  KaitenUsageModule,
  ListEntitlementResourcesOptions,
} from "./client/client.ts";
export {
  defaultActions,
  normalizeBrandingCapability,
  normalizePlanPrices,
  normalizePlansResponse,
  normalizeResolvedEntitlements,
  // Exported for the same reason as the normaliser above: a test double or a host
  // assembling its own snapshot has to derive the licence term the way the client
  // does, and hand-rolling it is how a fixture ends up missing the field entirely.
  resolveLicenseTerm,
  withQuery,
} from "./client/normalize.ts";
// AI credits: the `ai` namespace's types, its typed errors and the provider-
// agnostic helpers the wrapper packages build on.
export { classifyProviderError, isVendorCost } from "./ai/module.ts";
export type {
  AiCommitInput,
  AiFailedCommit,
  AiRefundInput,
  AiReleaseInput,
  AiReportResult,
  AiReserveInput,
  AiRunContext,
  AiRunOptions,
  AiTarget,
  KaitenAiModule,
} from "./ai/module.ts";
export {
  AiInferenceNotCommittedError,
  AiInferenceNotFoundError,
  AiPoolNotGrantedError,
  AiRefundError,
  AiUsageUnsupportedError,
  InsufficientCreditsError,
  NotAnAiCreditPoolError,
  NothingToRefundError,
  RefundExceedsRefundableError,
  RefundIdempotencyKeyReusedError,
  ModelNotAuthorizedError,
  UnknownModelError,
} from "./ai/errors.ts";
export type { AiRefundErrorReason } from "./ai/errors.ts";
export { fromAnthropic, fromOpenAI } from "./ai/normalize.ts";
export { estimateTokens, uuidv7 } from "./ai/ids.ts";
export type {
  AiEntitlementUsage,
  AiInference,
  AiInferencePricing,
  AiInferenceRefund,
  AiOperationStatus,
  AiRequestStatus,
  AiRequestType,
  AiUsage,
  AiUsageOutcome,
  AiUsagePhase,
  AiUsageRule,
  AiUsageWarning,
  AiRuleSpecificity,
  AiVendorCost,
  NewAiInferenceRefund,
  OrganizationAiInference,
  OrganizationAiInferencePage,
} from "./ai/contract.ts";
// An entitlement business rule shared by every usage surface, not infrastructure
// — hence a domain module rather than a `lib/` helper. Exported because a host
// rendering its own meters needs the same rule the SDK's components use, and the
// alternative is each host re-deriving "both bounds or it is not a window".
export {
  getMaximumAllowedUsage,
  getUsageScope,
  isPeriodicEntitlement,
  isSoftLimit,
  isUnlimitedThreshold,
  resolveUsageScope,
  UNLIMITED_THRESHOLD,
} from "./domain/entitlement-usage.ts";
export type {
  ResolvedUsageScope,
  UsageScope,
  UsageWindowBounds,
} from "./domain/entitlement-usage.ts";

// Embedded-component and SDK domain types (curated). `client/types.ts` defines
// the domain types AND cherry-picks the handful of generated types the SDK
// surface exposes (entitlement value types, evaluation types, `User`, …) — those
// are the curated subset that stays top-level; the rest of the generated surface
// is under `KaitenApi`. Some names intentionally override the generated ones.
export type * from "./client/types.ts";
export type * from "./client/session-types.ts";
export type * from "./client/anonymous-checkout-types.ts";

export type { KaitenModelsModule, KaitenConversionRulesModule } from "./ai/catalog.ts";
