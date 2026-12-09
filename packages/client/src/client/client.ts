// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import {
  getCustomer as getCustomerApi,
  getEntitlement as getEntitlementApi,
  getEntitlementGroupUsage,
  getEntitlementUsageMetrics,
  getEntitlementsUsageMetrics,
  getInstance as getInstanceApi,
  getInstances,
  getLicense as getLicenseApi,
  getLicenseEntitlement as getLicenseEntitlementApi,
  getLicenseEntitlements,
  getLicenses,
  getEntitlementResourceUsageMetrics,
  deleteEntitlementResource,
  listCustomers,
  listEntitlementResources,
  reportEntitlementResourceUsageMetric,
  reportEntitlementUsageMetric,
} from "../core/index.ts";
import type {
  Entitlement as ApiEntitlement,
  KaitenClientConfig,
  PageEntitlementResource,
  PublicCatalog,
  ReportEntitlementUsageMetricData,
} from "../core/index.ts";
import {
  IDEMPOTENCY_KEY_LOCATION,
  INVALID_TRANSACTION_ID_CODE,
  InvalidTransactionIdError,
  KaitenError,
  TRANSACTION_ID_REUSED_CODE,
  TransactionIdReusedError,
} from "../core/runtime/errors.ts";
import { notifyHost } from "../core/runtime/host-callback.ts";
import { isProduction } from "../core/runtime/production.ts";
import {
  defaultActions,
  normalizeBrandingCapability,
  normalizePlansResponse,
  normalizeResolvedEntitlements,
  planFromLicense,
  resolveLicenseTerm,
} from "./normalize.ts";
import type { EntitlementDefinitionRow } from "./normalize.ts";
import { catalogQuery, mapPublicCatalog } from "./billing.ts";
import { KaitenTransport } from "../core/index.ts";
import { createModelsModule, createConversionRulesModule } from "../ai/catalog.ts";
import type { KaitenModelsModule, KaitenConversionRulesModule } from "../ai/catalog.ts";
import { createAiModule } from "../ai/module.ts";
import { assertResourceKey } from "./resource-key.ts";
import type { KaitenAiModule } from "../ai/module.ts";
import {
  ENTITLEMENT_DEFINITIONS_QUERY,
  LICENSING_CATALOG_QUERY,
  LICENSING_SNAPSHOT_QUERY,
} from "../graphql/documents.ts";
import { refusedSelections, withoutSelections } from "../graphql/newer-selections.ts";
import type {
  EntitlementDefinitionsQuery,
  LicensingCatalogQuery,
  LicensingSnapshotQuery,
} from "../graphql/generated/graphql.ts";
import type {
  Customer,
  EntitlementDefinitionRef,
  EntitlementGroupUsageItem,
  EntitlementProvenance,
  EntitlementUsage,
  GetCatalogOptions,
  Instance,
  KaitenCatalog,
  License,
  LicenseEntitlement,
  LicenseEntitlementRow,
  LicensingSnapshot,
  Plan,
  ReportUsageInput,
  ReportUsageResult,
  ResolvedEntitlement,
} from "./types.ts";

interface GraphQLEnvelope<T> {
  data?: T;
  errors?: { message?: string }[];
}

// The shape every cursor-paginated list endpoint returns (PageCustomer,
// PageInstance, …). Structural rather than a union of the generated aliases, so
// a new paginated endpoint needs no change here.
interface PageOf<T> {
  items: T[];
  hasMore: boolean;
  nextCursor?: string;
}

/**
 * The part of `KaitenClient` a UI actually consumes — two management reads and one usage write.
 *
 * `KaitenClient` is a class with a private field, so TypeScript types it
 * nominally: no object can satisfy it structurally, whatever its shape. That is
 * why every fake in this repo had to end in `as unknown as KaitenClient`, a cast
 * that says the type is lying and turns a swapped-in double into an unchecked
 * one. This interface is the seam stated honestly, so `@kaitencloud/client/testing`
 * — and any host with its own transport, cache or SSR arrangement — can supply
 * an implementation the compiler checks.
 *
 * `KaitenClient implements KaitenClientLike`, so the two cannot drift.
 */
export interface KaitenClientLike {
  getCatalog: (options?: GetCatalogOptions) => Promise<KaitenCatalog>;
  getLicensingSnapshot: (customerId: string, instanceId?: string) => Promise<LicensingSnapshot>;
  reportUsage: (
    instanceSlug: string,
    entitlementSlug: string,
    input: ReportUsageInput,
  ) => Promise<ReportUsageResult>;
  /**
   * One resource's counter, on an entitlement that counts per resource. What
   * `useUsage(slug, { resourceKey })` reads. Optional so that a host's own
   * implementation written before per-resource entitlements still compiles;
   * without it, that read fails with an error saying so.
   */
  getInstanceEntitlementResourceUsage?: (
    instanceSlug: string,
    entitlementSlug: string,
    resourceKey: string,
  ) => Promise<EntitlementUsage>;
}

export interface KaitenComponentsModule {
  getCatalog: (options?: GetCatalogOptions) => Promise<KaitenCatalog>;
  getSnapshot: (customerId: string, instanceId?: string) => Promise<LicensingSnapshot>;
}

export interface KaitenCustomersModule {
  get: (customerSlug: string) => Promise<Customer>;
  list: () => Promise<Customer[] | null>;
}

export interface KaitenInstancesModule {
  get: (instanceSlug: string) => Promise<Instance>;
  list: () => Promise<Instance[] | null>;
}

export interface KaitenLicensesModule {
  conversionRules: KaitenConversionRulesModule;
  get: (licenseSlug: string) => Promise<License>;
  list: () => Promise<License[] | null>;
  getEntitlement: (licenseSlug: string, entitlementSlug: string) => Promise<LicenseEntitlement>;
  listEntitlements: (licenseSlug: string) => Promise<LicenseEntitlement[] | null>;
}

export interface KaitenUsageModule {
  getByInstance: (instanceSlug: string) => Promise<EntitlementUsage[] | null>;
  getDetail: (instanceSlug: string, entitlementSlug: string) => Promise<EntitlementUsage>;
  report: (
    instanceSlug: string,
    entitlementSlug: string,
    input: ReportUsageInput,
  ) => Promise<ReportUsageResult>;
  getByGroup: (
    groupSlug: string,
    instanceSlug: string,
  ) => Promise<EntitlementGroupUsageItem[] | null>;
  /** One resource's counter, on an entitlement that counts per resource. */
  getResource: (
    instanceSlug: string,
    entitlementSlug: string,
    resourceKey: string,
  ) => Promise<EntitlementUsage>;
  /** One page of the resources that hold a counter, on an entitlement that counts per resource. */
  listResources: (
    instanceSlug: string,
    entitlementSlug: string,
    options?: ListEntitlementResourcesOptions,
  ) => Promise<PageEntitlementResource>;
  /**
   * Forgets one resource's counter, on an entitlement that counts per resource,
   * once the object it counted for is deleted in your product: see
   * {@link KaitenClient.deleteInstanceEntitlementResource}.
   */
  deleteResource: (
    instanceSlug: string,
    entitlementSlug: string,
    resourceKey: string,
  ) => Promise<void>;
}

/** A page of {@link KaitenUsageModule.listResources}. */
export interface ListEntitlementResourcesOptions {
  /** The `nextCursor` of the previous page. */
  cursor?: string;
  /** How many resources to return: 50 by default, 200 at most. */
  limit?: number;
}

// Result of buildCatalog(): the plan catalog plus the raw licenses and their
// entitlements keyed by slug, so the snapshot can reuse the active license's data
// instead of fetching it (and its entitlements) a second time.
interface CatalogData {
  plans: Plan[];
  licensesBySlug: Map<string, License>;
  entitlementsByLicense: Map<string, LicenseEntitlementRow[]>;
}

// Result of the composed LicensingSnapshot query: everything getLicensingSnapshot
// needs for management and licensing, in one round-trip.
interface SnapshotGraphQLData {
  customer: Customer;
  instances: Instance[];
  usageByInstance: Map<string, EntitlementUsage[]>;
  catalog: CatalogData;
}

/** The shape this mapping needs, rather than whatever codegen produced today. */
interface GraphQLUsageRow {
  entitlementId: string;
  entitlementSlug: string;
  licenseId: string;
  licenseSlug: string;
  value: unknown;
  limit?: unknown;
  limitCapExceededOveragePercent?: number | null;
  source?: string | null;
  provenance?: unknown;
  currentPeriodStart?: string | null;
  currentPeriodEnd?: string | null;
  resources?: { count: number; atLimit: number } | null;
}

/**
 * Maps a GraphQL usage row onto the contract's usage row.
 *
 * It was an inline object listing five fields, which is why the window bounds
 * were dropped twice over: the document did not ask for them, and this mapping
 * would have discarded them even if it did. Both halves are fixed —
 * `LICENSING_SNAPSHOT_QUERY` now selects `limit`, `currentPeriodStart` and
 * `currentPeriodEnd`, and they travel through here — so this path answers the
 * same cadence the REST one does, and `assembleSnapshotGraphQL` no longer has
 * to mark the window unknown.
 *
 * The bounds are forwarded only when present: the API populates both exactly
 * when a reset period is configured, so an absent pair is the entitlement
 * saying "lifetime counter", which the normalizer reads as such.
 *
 * The effective members, `source`, `provenance` and the overage percent, travel
 * as they come, `null` included: the normalizer reads the layer and the
 * allowance off them, and falls back to the licence grant's percent without
 * one. `provenance` is the JSON the REST read answers.
 */
function usageRowFromGraphql(row: GraphQLUsageRow): EntitlementUsage {
  return {
    entitlementId: row.entitlementId,
    entitlementSlug: row.entitlementSlug,
    licenseId: row.licenseId,
    licenseSlug: row.licenseSlug,
    value: row.value as EntitlementUsage["value"],
    ...(row.limit ? { limit: row.limit as EntitlementUsage["limit"] } : {}),
    limitCapExceededOveragePercent: row.limitCapExceededOveragePercent,
    source: row.source,
    provenance: row.provenance as EntitlementProvenance | null | undefined,
    ...(row.currentPeriodStart ? { currentPeriodStart: row.currentPeriodStart } : {}),
    ...(row.currentPeriodEnd ? { currentPeriodEnd: row.currentPeriodEnd } : {}),
    // Null on an entitlement that counts per instance, where the REST row leaves it out.
    ...(row.resources ? { resources: row.resources } : {}),
  };
}

/**
 * Every grant row of the catalog, for `normalizeResolvedEntitlements` to name an
 * entitlement the instance's licence does not grant after its definition.
 */
function catalogDefinitions(catalog: CatalogData): LicenseEntitlementRow[] {
  return [...catalog.entitlementsByLicense.values()].flat();
}

/**
 * The slugs of the usage rows no definition at hand names: what the instance
 * has beyond every licence's grants. A combined entitlement is always one, since
 * nobody is granted it, and so is an entitlement only an add-on or the
 * instance's exception grants. A row that names no layer is left out, as
 * `normalizeResolvedEntitlements` leaves it out.
 */
function undefinedUsageSlugs(
  usageRows: readonly EntitlementUsage[],
  known: readonly EntitlementDefinitionRow[],
): string[] {
  const knownSlugs = new Set(known.map((row) => row.entitlementSlug));
  return [
    ...new Set(
      usageRows
        .filter((row) => row.source != null && !knownSlugs.has(row.entitlementSlug))
        .map((row) => row.entitlementSlug),
    ),
  ];
}

/**
 * An entitlement's definition, as GraphQL or REST answers it, as a row
 * `normalizeResolvedEntitlements` reads: it takes the definition's
 * presentation, groups, `usageSource` and `limitScope` off `entitlement`.
 */
function definitionRow(
  definition: EntitlementDefinitionRef & { type?: string | null },
): EntitlementDefinitionRow {
  return {
    entitlementSlug: definition.slug,
    entitlementName: definition.name,
    ...(definition.type ? { entitlementType: definition.type } : {}),
    entitlement: definition,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Page size asked of every cursor-paginated list.
 *
 * The API clamps `limit` to its own maximum (200 — `MaxLimit` in
 * internal/shared/pagination) and falls back to 50 when it is absent. Asking for
 * the maximum is what keeps a full read to a quarter of the round-trips; sending
 * nothing made the browser walk 4× more pages to reach the same rows.
 */
const LIST_PAGE_SIZE = 200;

/**
 * Hard stop on how many pages one `list*` call will follow. Not a budget — see
 * `collectPages`, which throws rather than truncating when it is reached.
 */
const MAX_LIST_PAGES = 100;

/**
 * Licenses per page of the GraphQL documents, as `documents.ts` spells them: the
 * most that keeps them under the API's complexity limit.
 */
const GRAPHQL_LICENSE_PAGE_SIZE = 25;

/**
 * Hard stop on how many license pages the GraphQL path follows: as many
 * licenses as `MAX_LIST_PAGES` pages of the REST walk read, so that neither path
 * gives up on an organization the other one reads whole.
 */
const MAX_GRAPHQL_LICENSE_PAGES = Math.ceil(
  (MAX_LIST_PAGES * LIST_PAGE_SIZE) / GRAPHQL_LICENSE_PAGE_SIZE,
);

const listQuery = (cursor?: string) =>
  cursor ? { cursor, limit: LIST_PAGE_SIZE } : { limit: LIST_PAGE_SIZE };

/**
 * Marker for "the usage read failed", distinct from the `null` the endpoint
 * legitimately answers with when there is no content.
 */
const USAGE_UNAVAILABLE = Symbol("kaiten.usage-unavailable");

/** Warn once per (customer, instance) pair — the snapshot re-runs on every poll. */
const warnedImplicitInstance = new Set<string>();

/**
 * The instances an implicit selection may choose from, in a stable order.
 *
 * There is no soft-delete filter because there is no soft delete: `instance` has
 * no `deleted_at` column in kaiten and `DeleteInstance` is a real, cascading
 * DELETE ("no trash to restore from and no include-deleted read" —
 * instances/infrastructure/db/queries/instance.sql). A row that comes back is
 * live by construction. The SDK used to filter on an `Instance.deletedAt` that
 * neither read path could ever populate: REST because the field is absent from
 * the OpenAPI contract, GraphQL because it is absent from the schema — which is
 * one of the five field errors that killed the GraphQL path outright.
 *
 * The sort is what makes the two read paths agree, and is the real guarantee
 * here. They pick from different lists — GraphQL from the customer's own
 * `instances`, REST from the global listing filtered by owner — with no reason
 * for those to arrive in the same order. Ordering both by slug means a
 * GraphQL→REST fallback can no longer change which instance a snapshot
 * describes.
 */
function selectableInstances(instances: readonly Instance[]): Instance[] {
  return instances.slice().sort((left, right) => left.slug.localeCompare(right.slug));
}

/**
 * Picks the instance for a snapshot when the caller named none.
 *
 * One instance is the ordinary case and stays silent. More than one means the
 * SDK is choosing on the host's behalf, and the choice decides which license,
 * quotas and — once billing lands behind this — which bill the portal shows. Say
 * so in development rather than letting a multi-instance customer read another
 * instance's numbers as its own.
 */
function pickImplicitInstance(instances: readonly Instance[], customerId: string): Instance | null {
  const candidates = selectableInstances(instances);
  const chosen = candidates[0] ?? null;

  if (chosen && candidates.length > 1 && !isProduction()) {
    const warningKey = `${customerId}:${chosen.slug}`;
    if (!warnedImplicitInstance.has(warningKey)) {
      warnedImplicitInstance.add(warningKey);
      console.warn(
        `[@kaitencloud/client] No instanceId was given for customer "${customerId}", which has ` +
          `${candidates.length} instances — defaulting to "${chosen.slug}". The plan, quotas and ` +
          `usage in this snapshot describe that instance only. Pass an explicit \`instanceId\` ` +
          `(available: ${candidates.map((instance) => instance.slug).join(", ")}).`,
      );
    }
  }

  return chosen;
}

// Maps the GraphQL license list (shared selection between the LicensingCatalog
// and LicensingSnapshot documents — keep them textually identical) into the
// catalog structure the snapshot/catalog paths consume.
function catalogFromGqlLicenses(licenses: LicensingCatalogQuery["licenses"]["items"]): CatalogData {
  const licensesBySlug = new Map<string, License>();
  const entitlementsByLicense = new Map<string, LicenseEntitlementRow[]>();
  const plans: Plan[] = [];

  for (const gqlLicense of licenses) {
    const license: License = {
      id: gqlLicense.id,
      slug: gqlLicense.slug,
      name: gqlLicense.name,
      description: gqlLicense.description,
      type: gqlLicense.type,
      version: gqlLicense.version,
      versionName: gqlLicense.versionName ?? undefined,
      isDefault: gqlLicense.isDefault,
      lifecycleState: gqlLicense.lifecycleState,
      familyId: gqlLicense.family.id,
    };

    const rows: LicenseEntitlementRow[] = gqlLicense.entitlements.map((grant) => ({
      entitlementSlug: grant.entitlementSlug,
      entitlementName: grant.entitlementName,
      entitlementType: grant.entitlementType,
      licenseSlug: grant.licenseSlug,
      value: grant.value as LicenseEntitlement["value"],
      unlimited: grant.unlimited,
      limitCapExceededOveragePercent: grant.limitCapExceededOveragePercent ?? null,
      entitlement: {
        slug: grant.entitlement.slug,
        name: grant.entitlement.name,
        description: grant.entitlement.description,
        icon: grant.entitlement.icon,
        unitSingular: grant.entitlement.unitSingular,
        unitPlural: grant.entitlement.unitPlural,
        saleUnitSingular: grant.entitlement.saleUnitSingular,
        saleUnitPlural: grant.entitlement.saleUnitPlural,
        saleUnitFactor: grant.entitlement.saleUnitFactor,
        userFacing: grant.entitlement.userFacing,
        displayOrder: grant.entitlement.displayOrder,
        entitlementGroups: grant.entitlement.entitlementGroups,
        // Null on a BOOLEAN or CONFIG entitlement; not selected for an older Kaiten.
        ...(grant.entitlement.limitScope ? { limitScope: grant.entitlement.limitScope } : {}),
      },
    }));

    licensesBySlug.set(license.slug, license);
    entitlementsByLicense.set(license.slug, rows);
    plans.push(planFromLicense(license, rows));
  }

  return { plans, licensesBySlug, entitlementsByLicense };
}

const AUTH_SCHEMES: ReadonlySet<unknown> = new Set(["bearer", "publishable", "none"]);

/**
 * The statuses a keyed report is sent again after. A 500, 502, 503 or 504 says
 * the server, or something between it and the client, failed this time. A 501
 * (a method the server does not implement), a 505 or a 511 say the same thing
 * every time, and a second attempt only repeats the first.
 */
const REPORT_RETRY_STATUSES = [500, 502, 503, 504] as const;

/** The header the report's key travels in. The body has no member for it. */
const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key";

/**
 * The body of a usage report: the input without its key, which travels in a
 * header.
 *
 * `ReportUsageInput` takes the `number` variant of the route's value; the
 * `ai_usage` one is sent by `ai.reserve` / `ai.commit`, never through here. The
 * body is the caller's object as it is, checked byte for byte by
 * `tests/report-usage-transaction-id.test.ts`: a value that reaches it untyped,
 * from JavaScript or through a cast, is refused by the API with its own code,
 * not by a client that would decide for it.
 */
function reportBody(input: ReportUsageInput): ReportEntitlementUsageMetricData["body"] {
  const { transactionId: _key, resourceKey: _resource, ...body } = input;
  return body;
}

/** What the API accepts as a `transactionId`: 1 to 128 characters of `[A-Za-z0-9._:-]`. */
const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Refuses a key the API would refuse, before the request leaves. A malformed
 * string is the same `InvalidTransactionIdError` the API answers with (422), so
 * a handler written for the API's answer also catches this one, and it names the
 * same location. An empty string is refused too: the API reads an empty header
 * as no key at all, which would leave a caller who meant to send one believing
 * it is protected. A value that is not a string is a programming error, a
 * `TypeError`.
 */
function assertTransactionId(key: unknown): void {
  if (key === undefined) return;
  if (typeof key !== "string") {
    throw new TypeError(
      `Kaiten reportUsage: transactionId must be a string (received ${typeof key}).`,
    );
  }
  if (TRANSACTION_ID_PATTERN.test(key)) return;
  const message =
    "transactionId must be 1 to 128 characters of letters, digits, '.', '_', ':' and '-'";
  throw new InvalidTransactionIdError(
    {
      title: "Invalid transactionId",
      status: 422,
      detail: `${message}. It was refused before the request was sent.`,
      code: INVALID_TRANSACTION_ID_CODE,
      errors: [{ location: IDEMPOTENCY_KEY_LOCATION, message, value: key }],
    },
    key,
  );
}

/** Types the two refusals of a key; every other failure is returned as it came. */
function typedReportError(error: unknown, transactionId: string | undefined): unknown {
  if (!(error instanceof KaitenError)) return error;
  const apiError = error.raw ?? { title: error.message, status: error.status, code: error.code };
  if (error.status === 409 && error.code === TRANSACTION_ID_REUSED_CODE) {
    return new TransactionIdReusedError(apiError, transactionId);
  }
  if (error.status === 422 && error.code === INVALID_TRANSACTION_ID_CODE) {
    return new InvalidTransactionIdError(apiError, transactionId);
  }
  return error;
}

/** Adds what the report's response headers said, when they said anything. */
function withReportHeaders(usage: ReportUsageResult, headers?: Headers): ReportUsageResult {
  const replayed = headers?.get("Idempotent-Replayed")?.toLowerCase() === "true";
  const metadataDropped = headers?.get("Kaiten-Metadata-Dropped") || undefined;
  if (!replayed && !metadataDropped) return usage;
  return {
    ...usage,
    ...(replayed ? { idempotentReplayed: true as const } : {}),
    ...(metadataDropped ? { metadataDropped } : {}),
  };
}

export class KaitenClient implements KaitenClientLike {
  private readonly transport: KaitenTransport;
  private readonly onDegraded: KaitenClientConfig["onDegraded"];
  // Set once this client has read a key echoed back by its server: a response
  // to a keyed report whose `transactionId` is a string. Only a server that
  // honours the header does that, and until one has, a keyed report is not known
  // to be applied once, so it is not retried. It stays set for the life of the
  // client, and is the client's, not the process's.
  private serverEchoesKeys = false;
  // The selections only a newer Kaiten knows that this client's server refused:
  // see `newerQuery`.
  private readonly refusedFields = new Set<string>();
  // A publishable key reads the public catalogue and nothing else.
  private readonly publishable: boolean;

  public readonly components: KaitenComponentsModule;
  public readonly customers: KaitenCustomersModule;
  public readonly instances: KaitenInstancesModule;
  public readonly licenses: KaitenLicensesModule;
  public readonly usage: KaitenUsageModule;
  /**
   * AI credits: `reserve`, `commit` and `run` on an AI credit pool. The
   * provider wrappers (`@kaitencloud/ai-openai`, `@kaitencloud/ai-anthropic`, …)
   * drive it for you. Server-side: the report needs a `ksh_` token.
   */
  public readonly ai: KaitenAiModule;
  public readonly models: KaitenModelsModule;

  constructor(config: KaitenClientConfig) {
    // No default scheme: a publishable key reads the public catalogue only, and a
    // default that sent the wrong credential would fail every call without a word.
    if (!AUTH_SCHEMES.has(config.authScheme)) {
      throw new TypeError(
        'Kaiten authScheme is required: "bearer", "publishable" or "none". ' +
          'Call the API from your backend with "bearer" and a ksh_ token.',
      );
    }
    this.transport = new KaitenTransport(config);
    this.onDegraded = config.onDegraded;
    this.publishable = config.authScheme === "publishable";

    this.components = {
      getCatalog: (options) => this.getCatalog(options),
      getSnapshot: (customerId, instanceId) => this.getLicensingSnapshot(customerId, instanceId),
    };

    this.customers = {
      get: (customerSlug) => this.getCustomer(customerSlug),
      list: () => this.listCustomers(),
    };

    this.instances = {
      get: (instanceSlug) => this.getInstance(instanceSlug),
      list: () => this.listInstances(),
    };

    this.models = createModelsModule(this.transport);
    this.licenses = {
      conversionRules: createConversionRulesModule(this.transport),
      get: (licenseSlug) => this.getLicense(licenseSlug),
      list: () => this.listLicenses(),
      getEntitlement: (licenseSlug, entitlementSlug) =>
        this.getLicenseEntitlement(licenseSlug, entitlementSlug),
      listEntitlements: (licenseSlug) => this.listLicenseEntitlements(licenseSlug),
    };

    this.usage = {
      getByInstance: (instanceSlug) => this.getInstanceUsage(instanceSlug),
      getDetail: (instanceSlug, entitlementSlug) =>
        this.getInstanceEntitlementUsage(instanceSlug, entitlementSlug),
      report: (instanceSlug, entitlementSlug, input) =>
        this.reportUsage(instanceSlug, entitlementSlug, input),
      getByGroup: (groupSlug, instanceSlug) =>
        this.getEntitlementGroupUsage(groupSlug, instanceSlug),
      getResource: (instanceSlug, entitlementSlug, resourceKey) =>
        this.getInstanceEntitlementResourceUsage(instanceSlug, entitlementSlug, resourceKey),
      listResources: (instanceSlug, entitlementSlug, options) =>
        this.listInstanceEntitlementResources(instanceSlug, entitlementSlug, options),
      deleteResource: (instanceSlug, entitlementSlug, resourceKey) =>
        this.deleteInstanceEntitlementResource(instanceSlug, entitlementSlug, resourceKey),
    };

    this.ai = createAiModule(this.transport);
  }

  getCustomer(customerSlug: string): Promise<Customer> {
    return this.transport.run(
      (client) =>
        getCustomerApi({
          client,
          path: { customerSlug },
        }),
      `getCustomer(${customerSlug})`,
    ) as Promise<Customer>;
  }

  listCustomers(): Promise<Customer[] | null> {
    return this.collectPages<Customer>(
      "listCustomers()",
      (cursor) =>
        this.transport.run(
          (client) => listCustomers({ client, query: listQuery(cursor) }),
          "listCustomers()",
        ) as Promise<PageOf<Customer> | Customer[] | null>,
    );
  }

  getLicense(licenseSlug: string): Promise<License> {
    return this.transport.run(
      (client) =>
        getLicenseApi({
          client,
          path: { licenseSlug },
        }),
      `getLicense(${licenseSlug})`,
    ) as Promise<License>;
  }

  listLicenses(): Promise<License[] | null> {
    return this.collectPages<License>(
      "listLicenses()",
      (cursor) =>
        this.transport.run(
          (client) => getLicenses({ client, query: listQuery(cursor) }),
          "listLicenses()",
        ) as Promise<PageOf<License> | License[] | null>,
    );
  }

  getLicenseEntitlement(licenseSlug: string, entitlementSlug: string): Promise<LicenseEntitlement> {
    return this.transport.run(
      (client) =>
        getLicenseEntitlementApi({
          client,
          path: { licenseSlug, entitlementSlug },
        }),
      `getLicenseEntitlement(${licenseSlug}, ${entitlementSlug})`,
    );
  }

  listLicenseEntitlements(licenseSlug: string): Promise<LicenseEntitlement[] | null> {
    return this.collectPages<LicenseEntitlement>(
      `listLicenseEntitlements(${licenseSlug})`,
      (cursor) =>
        this.transport.run(
          (client) =>
            getLicenseEntitlements({
              client,
              path: { licenseSlug },
              query: listQuery(cursor),
            }),
          `listLicenseEntitlements(${licenseSlug})`,
        ),
    );
  }

  getInstance(instanceSlug: string): Promise<Instance> {
    return this.transport.run(
      (client) =>
        getInstanceApi({
          client,
          path: { instanceSlug },
        }),
      `getInstance(${instanceSlug})`,
    ) as Promise<Instance>;
  }

  listInstances(): Promise<Instance[] | null> {
    return this.collectPages<Instance>(
      "listInstances()",
      (cursor) =>
        this.transport.run(
          (client) => getInstances({ client, query: listQuery(cursor) }),
          "listInstances()",
        ) as Promise<PageOf<Instance> | Instance[] | null>,
    );
  }

  /**
   * Follows a cursor-paginated list endpoint to the end and returns every row.
   *
   * These `list*` methods promise "the list", and every caller reads them that
   * way — including `resolveSnapshotInstance`, which filters a GLOBAL instance
   * listing down to one customer. Returning only the first page would resolve a
   * snapshot with no instance as soon as the customer's instance sat past it,
   * and a snapshot without an instance opens every gate. Pagination therefore
   * stays an implementation detail here instead of leaking into the signature.
   *
   * A null first page is still null (the endpoint answered with no content); a
   * null page later means the list ended where it ended, and the rows already
   * collected are the honest answer.
   *
   * A bare array is accepted as a single complete page. These same methods feed
   * the REST fan-out this package keeps for APIs without the GraphQL aggregate —
   * those deployments predate cursor pagination and answer with the array
   * directly. Requiring the envelope would drop the compatibility the fallback
   * exists to provide.
   *
   * `MAX_PAGES` is a stop, not a page budget: a server that reports `hasMore`
   * with an unchanged cursor would otherwise spin forever. Reaching it — or
   * seeing the cursor stand still — THROWS rather than returning what was
   * collected so far. The two outcomes are indistinguishable to every caller
   * (both are "the list"), and the one that opens gates must not be the silent
   * one: an instance past the boundary would resolve a snapshot with no
   * instance, which is precisely what this method exists to prevent.
   */
  private async collectPages<T>(
    operation: string,
    fetchPage: (cursor?: string) => Promise<PageOf<T> | T[] | null>,
  ): Promise<T[] | null> {
    const rows: T[] = [];
    let cursor: string | undefined;

    for (let page = 0; page < MAX_LIST_PAGES; page += 1) {
      const result = await fetchPage(cursor);
      if (!result) {
        return page === 0 ? null : rows;
      }

      if (Array.isArray(result)) {
        rows.push(...result);
        return rows;
      }

      rows.push(...result.items);
      if (!result.hasMore || !result.nextCursor) {
        return rows;
      }
      if (result.nextCursor === cursor) {
        throw new Error(
          `${operation}: the API returned the same cursor twice (${rows.length} rows read) — ` +
            `the list cannot be followed to the end.`,
        );
      }
      cursor = result.nextCursor;
    }

    throw new Error(
      `${operation}: stopped after ${MAX_LIST_PAGES} pages (${rows.length} rows) with more to ` +
        `read. Returning a partial list here would be indistinguishable from a complete one.`,
    );
  }

  // Executes a GraphQL query against the API's /graphql endpoint through the
  // same transport (auth headers, retry, timeout). A document the API cannot
  // parse or validate is refused with a 422, which the transport throws as a
  // KaitenError whose message is the GraphQL errors' messages; one refused for
  // its complexity, or that fails while it runs, comes back as a 200 with an
  // `errors` array, checked here.
  private async graphqlRequest<T>(query: string, variables?: Record<string, unknown>): Promise<T> {
    const envelope = await this.transport.post<GraphQLEnvelope<T>>(
      "/graphql",
      { query, variables },
      // A POST by protocol, a read by intent: every GraphQL document this client
      // sends is a query, so replaying one is safe and the snapshot should still
      // survive a transient 5xx.
      { idempotent: true },
    );
    if (envelope.errors?.length) {
      throw new Error(
        envelope.errors
          .map((error) => error.message)
          .filter(Boolean)
          .join("; ") || "GraphQL error",
      );
    }
    if (!envelope.data) {
      throw new Error("GraphQL response has no data");
    }
    return envelope.data;
  }

  // Builds the plan catalog from the org's licenses and their entitlements, and
  // returns the raw licenses + per-license entitlements keyed by slug so callers
  // (getLicensingSnapshot) can REUSE them instead of re-fetching the active
  // license and its entitlements a second time.
  //
  // GraphQL-first: ONE query returns every license with its grants AND the full
  // entitlement definitions (presentation metadata: icon, units, userFacing,
  // displayOrder, groups) that the REST license-entitlement projection drops.
  // Falls back to the REST fan-out against an older API without the schema.
  private async buildCatalog(): Promise<CatalogData> {
    try {
      return await this.buildCatalogGraphQL();
    } catch (error) {
      this.reportDegraded("getCatalog", error);
      return this.buildCatalogRest();
    }
  }

  // Tells the host that a composed read just took the REST fan-out. The host's
  // callback is its own business, but it must never be able to fail the read it
  // is reporting on — degrading is already the unhappy path.
  private reportDegraded(operation: string, error: unknown): void {
    notifyHost("onDegraded", this.onDegraded, { operation, error });
  }

  private async buildCatalogGraphQL(): Promise<CatalogData> {
    const first = await this.newerQuery<LicensingCatalogQuery>(LICENSING_CATALOG_QUERY.toString());
    return catalogFromGqlLicenses(await this.collectGqlLicenses(first.licenses, "getCatalog"));
  }

  /**
   * Every license, following the cursor from the page the caller already has.
   *
   * `Query.licenses` is a cursor-paginated `LicensePage`, and the documents ask
   * for 25 licenses a page: the most that keeps them under the API's complexity
   * limit (see `LICENSING_SNAPSHOT_QUERY`). An organization with more licenses
   * is read in several pages. One page was once the whole of what this client
   * read: `hasMore` was selected only to REPORT a truncation as a
   * degradation, which left a host past the boundary with a pricing table
   * missing plans and a `licensesBySlug` that could not resolve the license an
   * instance points at — a state that reads as "no entitlements" rather than as
   * a short read. Following the cursor is what the REST fan-out has always done
   * (`collectPages`), and this is the same contract on the GraphQL path:
   *
   *   - stop when the server says there is no more, or hands back no cursor;
   *   - THROW on a cursor that does not move, and on the page cap, rather than
   *     return what was collected so far. A partial catalog and a complete one
   *     are indistinguishable to every caller, and the one that opens gates must
   *     not be the silent one.
   *
   * The extra pages come back through `LICENSING_CATALOG_QUERY`, whose license
   * selection is textually identical to the snapshot's — so a snapshot past the
   * boundary pages through the catalog document and still maps through one code
   * path, without re-reading the customer and its instances on every page.
   */
  private async collectGqlLicenses(
    first: LicensingCatalogQuery["licenses"],
    operation: string,
  ): Promise<LicensingCatalogQuery["licenses"]["items"]> {
    const items = [...first.items];
    let page = first;

    for (let index = 1; index < MAX_GRAPHQL_LICENSE_PAGES; index += 1) {
      if (!page.hasMore || !page.nextCursor) return items;
      const cursor: string = page.nextCursor;

      const next = await this.newerQuery<LicensingCatalogQuery>(
        LICENSING_CATALOG_QUERY.toString(),
        { cursor },
      );
      if (next.licenses.nextCursor === cursor) {
        throw new Error(
          `${operation}: the API returned the same cursor twice (${items.length} licenses read) — ` +
            `the catalog cannot be followed to the end.`,
        );
      }

      items.push(...next.licenses.items);
      page = next.licenses;
    }

    // The page read last may be the last one.
    if (!page.hasMore || !page.nextCursor) return items;
    throw new Error(
      `${operation}: stopped after ${MAX_GRAPHQL_LICENSE_PAGES} pages (${items.length} licenses) with more ` +
        `to read. Returning a partial catalog here would be indistinguishable from a complete one.`,
    );
  }

  private async buildCatalogRest(): Promise<CatalogData> {
    const licenses = (await this.listLicenses()) ?? [];
    const licensesBySlug = new Map<string, License>(
      licenses.map((license) => [license.slug, license]),
    );
    const entitlementsByLicense = new Map<string, LicenseEntitlementRow[]>();

    const plans = await Promise.all(
      licenses.map(async (license) => {
        const entitlements = (await this.listLicenseEntitlements(license.slug)) ?? [];
        entitlementsByLicense.set(license.slug, entitlements);
        return planFromLicense(license, entitlements);
      }),
    );

    return { plans, licensesBySlug, entitlementsByLicense };
  }

  private emptyCatalog(): CatalogData {
    return { plans: [], licensesBySlug: new Map(), entitlementsByLicense: new Map() };
  }

  // With a publishable key: the public catalogue, `GET /public/catalog`, and
  // nothing else — no GraphQL and no REST fallback, which a publishable key may
  // not read. `options` narrow that read (one family, or without the add-ons).
  // With any other credential: composed from the licenses endpoints, every
  // licence of the organization (Option A, see ARCHITECTURE.md), and `options`
  // are not read.
  async getCatalog(options?: GetCatalogOptions): Promise<KaitenCatalog> {
    if (this.publishable) {
      return mapPublicCatalog(
        await this.transport.callPublic<PublicCatalog>(
          "/public/catalog",
          "getCatalog()",
          catalogQuery(options),
        ),
      );
    }
    const { plans } = await this.buildCatalog();
    return {
      plans: normalizePlansResponse(plans),
      branding: normalizeBrandingCapability(undefined),
    };
  }

  // Commerce concepts not modelled server-side (add-ons, credits, portal actions,
  // billing capabilities, branding) are returned as defaults.
  //
  // GraphQL-first: ONE composed query returns the customer, its instances with
  // live usage, and the full plan catalog. No flag evaluation is performed.
  // Falls back to the REST fan-out
  // against an older API without the schema — also when the customer is absent,
  // so the not-found error keeps its canonical REST shape.
  async getLicensingSnapshot(customerId: string, instanceId?: string): Promise<LicensingSnapshot> {
    // Only the fetch is guarded: assembly errors (the belongs-to-customer check)
    // are domain errors and must reject, not silently re-run over REST.
    //
    // A THROW and a null are different events and only one is a degradation.
    // `buildSnapshotDataGraphQL` returns null when the customer simply is not
    // there — a deliberate route to REST so the not-found keeps its canonical
    // 404 shape, with GraphQL working fine. Reporting that as degraded would
    // fire on every lookup of an unknown customer.
    let data: SnapshotGraphQLData | null = null;
    let graphqlFailed = false;
    try {
      data = await this.buildSnapshotDataGraphQL(customerId);
    } catch (error) {
      graphqlFailed = true;
      this.reportDegraded("getLicensingSnapshot", error);
    }
    if (data) {
      return this.assembleSnapshotGraphQL(data, customerId, instanceId);
    }
    return this.getLicensingSnapshotRest(customerId, instanceId, graphqlFailed);
  }

  /**
   * Sends a snapshot or catalogue document without the selections this server
   * has said it does not know (`NEWER_SELECTIONS`: `resources`, `limitScope`).
   * A Kaiten that predates them refuses the whole document, with one message
   * per field, and would otherwise lose the GraphQL path on every read. The
   * first such answer costs one more request, and the client remembers what was
   * refused for its lifetime (a server upgraded under it is read without those
   * fields until the client is created again). Any other error is the caller's.
   */
  private async newerQuery<T>(document: string, variables?: Record<string, unknown>): Promise<T> {
    for (;;) {
      try {
        return await this.graphqlRequest<T>(
          withoutSelections(document, this.refusedFields),
          variables,
        );
      } catch (error) {
        const refused = refusedSelections(error).filter(
          (selection) => !this.refusedFields.has(selection.field),
        );
        if (refused.length === 0) throw error;
        for (const selection of refused) this.refusedFields.add(selection.field);
      }
    }
  }

  private snapshotQuery(variables: Record<string, unknown>): Promise<LicensingSnapshotQuery> {
    return this.newerQuery<LicensingSnapshotQuery>(LICENSING_SNAPSHOT_QUERY.toString(), variables);
  }

  /**
   * `known` and the definitions of what the usage rows hold beyond them: the
   * entitlements the instance has that no licence grants, a combined one above
   * all, whose usage row is all the snapshot would otherwise have of it. Without
   * its definition it would show under its slug, with no unit, icon or order,
   * and whether the vendor shows it to customers (`userFacing`) would be lost.
   *
   * One GraphQL read of the organization's definitions, following its cursor
   * only until every slug is found. A Kaiten that refuses it (one that predates
   * `usageSource` and `limitScope`, or one without GraphQL) is read one
   * definition at a time over REST. A definition that cannot be read leaves its
   * entitlement as it was before, named by its slug, and says so through
   * `onDegraded`; the snapshot itself never fails on it.
   */
  private async withMissingDefinitions(
    usageRows: readonly EntitlementUsage[],
    known: readonly EntitlementDefinitionRow[],
  ): Promise<readonly EntitlementDefinitionRow[]> {
    const missing = undefinedUsageSlugs(usageRows, known);
    if (missing.length === 0) return known;
    let found: EntitlementDefinitionRow[];
    try {
      found = await this.definitionsGraphQL(new Set(missing));
    } catch {
      const settled = await Promise.allSettled(
        missing.map((slug) => this.getEntitlementDefinition(slug)),
      );
      found = [];
      for (const result of settled) {
        if (result.status === "fulfilled") found.push(result.value);
        else this.reportDegraded("getLicensingSnapshot.definitions", result.reason);
      }
    }
    return [...known, ...found];
  }

  /** The definitions of `slugs` among the organization's, read over GraphQL. */
  private async definitionsGraphQL(
    slugs: ReadonlySet<string>,
  ): Promise<EntitlementDefinitionRow[]> {
    const found: EntitlementDefinitionRow[] = [];
    let cursor: string | undefined;
    for (let index = 0; index < MAX_LIST_PAGES; index += 1) {
      const page: EntitlementDefinitionsQuery["entitlements"] | undefined = (
        await this.graphqlRequest<EntitlementDefinitionsQuery>(
          ENTITLEMENT_DEFINITIONS_QUERY.toString(),
          cursor ? { cursor } : undefined,
        )
      ).entitlements;
      if (!Array.isArray(page?.items)) throw new Error("GraphQL response has no entitlements");
      for (const item of page.items) {
        if (slugs.has(item.slug)) found.push(definitionRow(item));
      }
      // What was not found by the last page is not defined, or not readable:
      // it keeps its slug, as before. A cursor that does not move ends the
      // read the same way, since only presentation is at stake.
      if (found.length === slugs.size || !page.hasMore || !page.nextCursor) break;
      if (page.nextCursor === cursor) break;
      cursor = page.nextCursor;
    }
    return found;
  }

  /** One entitlement's definition, `GET /entitlements/{entitlementSlug}`. */
  private async getEntitlementDefinition(
    entitlementSlug: string,
  ): Promise<EntitlementDefinitionRow> {
    const definition = (await this.transport.run(
      (client) => getEntitlementApi({ client, path: { entitlementSlug } }),
      `getEntitlement(${entitlementSlug})`,
    )) as ApiEntitlement | null;
    if (typeof definition?.name !== "string") {
      throw new Error(
        `getEntitlement(${entitlementSlug}): the answer is no entitlement definition`,
      );
    }
    return definitionRow({ ...definition, slug: definition.slug ?? entitlementSlug });
  }

  // Fetches the composed snapshot data in one GraphQL round-trip. Returns null
  // when the customer does not exist so the caller falls back to REST (whose
  // 404 is the canonical not-found error shape).
  private async buildSnapshotDataGraphQL(customer: string): Promise<SnapshotGraphQLData | null> {
    // The caller may pass a customer slug or id — route it to the right
    // GraphQL argument (id is a UUID scalar and would reject a slug).
    const looksLikeId = UUID_RE.test(customer);
    let data = await this.snapshotQuery(
      looksLikeId ? { customerId: customer } : { customerSlug: customer },
    );
    if (!data.customer && looksLikeId) {
      // A UUID-shaped value can still be a SLUG (hosts often mirror their own
      // ids into slugs). Retry as a slug before conceding, so such orgs don't
      // silently lose the GraphQL path on every snapshot.
      data = await this.snapshotQuery({ customerSlug: customer });
    }
    if (!data.customer) return null;

    const gqlCustomer = data.customer;
    const instances: Instance[] = [];
    const usageByInstance = new Map<string, EntitlementUsage[]>();

    for (const gqlInstance of gqlCustomer.instances) {
      instances.push({
        id: gqlInstance.id,
        slug: gqlInstance.slug,
        name: gqlInstance.name,
        description: gqlInstance.description,
        customerId: gqlInstance.customerId,
        customerSlug: gqlInstance.customerSlug,
        licenseId: gqlInstance.licenseId,
        licenseSlug: gqlInstance.licenseSlug,
        deploymentZoneId: gqlInstance.deploymentZoneId ?? undefined,
        startLicenseDate: gqlInstance.startLicenseDate,
        endLicenseDate: gqlInstance.endLicenseDate,
        metadata: (gqlInstance.metadata ?? {}) as Record<string, unknown>,
        createdBy: gqlInstance.createdBy,
        createdAt: gqlInstance.createdAt,
        updatedBy: gqlInstance.updatedBy,
        updatedAt: gqlInstance.updatedAt,
      });
      usageByInstance.set(gqlInstance.slug, gqlInstance.entitlementUsage.map(usageRowFromGraphql));
    }

    return {
      customer: {
        id: gqlCustomer.id,
        slug: gqlCustomer.slug,
        name: gqlCustomer.name,
        externalCustomerId: gqlCustomer.externalCustomerId ?? null,
        createdBy: gqlCustomer.createdBy,
        createdAt: gqlCustomer.createdAt,
        updatedBy: gqlCustomer.updatedBy,
        updatedAt: gqlCustomer.updatedAt,
      },
      instances,
      usageByInstance,
      catalog: catalogFromGqlLicenses(
        await this.collectGqlLicenses(data.licenses, "getLicensingSnapshot"),
      ),
    };
  }

  private async assembleSnapshotGraphQL(
    data: SnapshotGraphQLData,
    customerId: string,
    instanceId: string | undefined,
  ): Promise<LicensingSnapshot> {
    const plans = normalizePlansResponse(data.catalog.plans);

    // Same selection semantics as the REST path: the explicit instance is
    // matched by SLUG only (the REST fallback resolves GET /instances/{slug} —
    // matching by id here would work until the first fallback, then 404). The
    // query already scopes the list to the customer, so "not in the list"
    // covers both wrong-customer and nonexistent.
    let instance: Instance | null = null;
    if (instanceId) {
      instance = data.instances.find((candidate) => candidate.slug === instanceId) ?? null;
      if (!instance) {
        throw new Error(
          `Instance "${instanceId}" not found for customer "${customerId}" (it does not exist or belongs to another customer).`,
        );
      }
    } else {
      instance = pickImplicitInstance(data.instances, customerId);
    }

    let license: License | null = null;
    let entitlements: ResolvedEntitlement[] = [];
    if (instance) {
      license = data.catalog.licensesBySlug.get(instance.licenseSlug) ?? null;
      // No `usageWindowUnknown` here: `LICENSING_SNAPSHOT_QUERY` now selects
      // `currentPeriodStart` / `currentPeriodEnd`, so an absent pair is the
      // entitlement's own answer ("lifetime counter") rather than a fact about
      // what the request bothered to ask for. That is the precondition the flag
      // was waiting on, and it is the only condition under which dropping it is
      // safe — reinstate it the moment this document stops selecting the bounds.
      const usage = data.usageByInstance.get(instance.slug) ?? [];
      entitlements = normalizeResolvedEntitlements(
        data.catalog.entitlementsByLicense.get(instance.licenseSlug) ?? [],
        usage,
        { definitions: await this.withMissingDefinitions(usage, catalogDefinitions(data.catalog)) },
      );
    }

    return {
      source: "snapshot",
      plans,
      addOns: [],
      credits: [],
      entitlements,
      // Display data only; flag decisions use OpenFeature, never a licensing read.
      flags: [],
      actions: defaultActions(),
      capabilities: {
        paymentMethods: false,
        invoices: false,
        unsubscribe: false,
        checkout: false,
      },
      customer: data.customer,
      instance,
      license,
      licenseTerm: resolveLicenseTerm(instance),
      branding: normalizeBrandingCapability(undefined),
      updatedAt: new Date().toISOString(),
    };
  }

  // REST fallback: composed client-side from existing customer/instance/license/
  // usage endpoints (Option A, see ARCHITECTURE.md).
  private async getLicensingSnapshotRest(
    customerId: string,
    instanceId: string | undefined,
    graphqlFailed = false,
  ): Promise<LicensingSnapshot> {
    // Customer, instance resolution and the plan catalog are independent — fetch
    // them in parallel. Plans = the full catalog so snapshot-derived upgrade
    // options / pricing work.
    // Customer + instance are the portal's identity and stay required (and the
    // belongs-to-customer check must throw). The remaining legs degrade to empty
    // on failure so one flaky endpoint — the catalog is the most request-heavy
    // (N+1), usage the most likely to be rate-limited — doesn't reject the whole
    // snapshot and blank the entire portal.
    // When GraphQL is what sent us here, don't ask it again for the catalog: the
    // round-trip is doomed and it would report a second degradation for one
    // event. When we're here for any other reason — an unknown customer — the
    // GraphQL catalog is still the better one to build, since the presentation
    // metadata (icons, units, sale units, groups) exists only on that path.
    const catalogPromise = graphqlFailed ? this.buildCatalogRest() : this.buildCatalog();

    const [customer, instance, catalog] = await Promise.all([
      this.getCustomerByIdOrSlug(customerId),
      this.resolveSnapshotInstance(customerId, instanceId),
      catalogPromise.catch(() => this.emptyCatalog()),
    ]);
    const plans = normalizePlansResponse(catalog.plans);

    let license: License | null = null;
    let entitlements: ResolvedEntitlement[] = [];

    if (instance) {
      // The instance's license is part of the org's license list, so reuse the
      // license + its entitlements already fetched by buildCatalog instead of
      // re-fetching them here; only fall back to a fetch if the catalog couldn't
      // supply them. Usage is always fetched live.
      const cachedLicense = catalog.licensesBySlug.get(instance.licenseSlug) ?? null;
      const cachedEntitlements = catalog.entitlementsByLicense.get(instance.licenseSlug);
      // A failed usage read is NOT "nothing consumed". Reporting it as zero left
      // every numeric quota looking empty, so no paywall fired and every check
      // said allowed — the strongest fail-open in the SDK, and invisible to the
      // host because nothing on this leg reported it. The failure is now both
      // announced (onDegraded) and carried into the entitlements, where
      // `usageUnavailable` makes consumers fail closed the way a failed
      // entitlement read already does.
      const [resolvedLicense, licenseEntitlements, usage] = await Promise.all([
        cachedLicense
          ? Promise.resolve(cachedLicense)
          : this.getLicense(instance.licenseSlug).catch((error: unknown) => {
              this.reportDegraded("getLicensingSnapshot.license", error);
              return null;
            }),
        cachedEntitlements
          ? Promise.resolve(cachedEntitlements)
          : this.listLicenseEntitlements(instance.licenseSlug).catch((error: unknown) => {
              this.reportDegraded("getLicensingSnapshot.entitlements", error);
              return [];
            }),
        this.getInstanceUsage(instance.slug).catch((error: unknown) => {
          this.reportDegraded("getLicensingSnapshot.usage", error);
          return USAGE_UNAVAILABLE;
        }),
      ]);
      license = resolvedLicense;
      const usageUnavailable = usage === USAGE_UNAVAILABLE;
      const usageRows = usageUnavailable ? null : (usage as EntitlementUsage[] | null);
      const known = [...catalogDefinitions(catalog), ...(licenseEntitlements ?? [])];
      entitlements = normalizeResolvedEntitlements(licenseEntitlements, usageRows, {
        usageUnavailable,
        definitions: usageRows ? await this.withMissingDefinitions(usageRows, known) : known,
      });
    }

    return {
      source: "snapshot",
      plans,
      addOns: [],
      credits: [],
      entitlements,
      // Display data only; flag decisions use OpenFeature, never a licensing read.
      flags: [],
      actions: defaultActions(),
      capabilities: {
        paymentMethods: false,
        invoices: false,
        unsubscribe: false,
        checkout: false,
      },
      customer,
      instance,
      license,
      licenseTerm: resolveLicenseTerm(instance),
      branding: normalizeBrandingCapability(undefined),
      updatedAt: new Date().toISOString(),
    };
  }

  // Resolves the customer for the REST snapshot, by slug OR id.
  //
  // `GET /customers/{customerSlug}` addresses the customer by slug — the OpenAPI
  // says as much — while the GraphQL `customer` field takes either a slug or a
  // UUID. So a host that identifies its customers by id reads fine until the
  // snapshot falls back to REST, and then 404s: an intermittent failure that
  // reads as an outage rather than as the identifier mismatch it is.
  //
  // The slug attempt comes first and is usually the only one: a UUID-shaped
  // value can legitimately BE a slug (hosts mirror their own ids into slugs),
  // which is the same order the GraphQL path uses. Only a UUID-shaped value is
  // worth a second look, and only by id — a slug that 404s is genuinely absent.
  private async getCustomerByIdOrSlug(customerId: string): Promise<Customer> {
    try {
      return await this.getCustomer(customerId);
    } catch (error) {
      if (!UUID_RE.test(customerId)) throw error;
      // A scoped token gets 403 on the listing; then the original not-found is
      // the truthful error to surface, not a permissions one from the lookup.
      const customers = await this.listCustomers().catch(() => null);
      const matched = customers?.find((candidate) => candidate.id === customerId);
      if (!matched) throw error;
      return matched;
    }
  }

  // Resolves the instance for a snapshot: the explicit instance when given
  // (verified to belong to the customer), otherwise an implicit pick over the
  // customer's live instances. `customer` may be a customer slug or id, so
  // ownership is checked against both.
  private async resolveSnapshotInstance(
    customer: string,
    instanceSlug?: string,
  ): Promise<Instance | null> {
    const belongsToCustomer = (instance: Instance): boolean =>
      instance.customerSlug === customer || instance.customerId === customer;

    if (instanceSlug) {
      const instance = await this.getInstance(instanceSlug);
      if (!belongsToCustomer(instance)) {
        throw new Error(`Instance "${instanceSlug}" does not belong to customer "${customer}".`);
      }
      return instance;
    }

    // Filter first, then pick — `listInstances()` is the GLOBAL listing, so the
    // customer's own instances have to be selected out of it before the implicit
    // choice can match the GraphQL path's.
    const instances = (await this.listInstances()) ?? [];
    return pickImplicitInstance(instances.filter(belongsToCustomer), customer);
  }

  getInstanceUsage(instanceSlug: string): Promise<EntitlementUsage[] | null> {
    return this.transport.run(
      (client) =>
        getEntitlementsUsageMetrics({
          client,
          path: { instanceSlug },
        }),
      `getInstanceUsage(${instanceSlug})`,
    );
  }

  getInstanceEntitlementUsage(
    instanceSlug: string,
    entitlementSlug: string,
  ): Promise<EntitlementUsage> {
    return this.transport.run(
      (client) =>
        getEntitlementUsageMetrics({
          client,
          path: { instanceSlug, entitlementSlug },
        }),
      `getInstanceEntitlementUsage(${instanceSlug}, ${entitlementSlug})`,
    );
  }

  /**
   * One resource's counter on an entitlement that counts per resource: `value`
   * is the resource's counter in its current window, `limit` the entitlement's,
   * and `resourceKey` names it. A resource nothing was reported for reads 0.
   * An entitlement that counts per instance answers 422
   * `GetEntitlementResourceUsage.NotPerResource`.
   */
  getInstanceEntitlementResourceUsage(
    instanceSlug: string,
    entitlementSlug: string,
    resourceKey: string,
  ): Promise<EntitlementUsage> {
    try {
      assertResourceKey(resourceKey, "GetEntitlementResourceUsage.InvalidResourceKey");
    } catch (error) {
      return Promise.reject(error);
    }
    return this.transport.run(
      (client) =>
        getEntitlementResourceUsageMetrics({
          client,
          path: { instanceSlug, entitlementSlug, resourceKey },
        }),
      `getInstanceEntitlementResourceUsage(${instanceSlug}, ${entitlementSlug}, ${resourceKey})`,
    );
  }

  /**
   * One page of the resources that hold a counter on an entitlement that counts
   * per resource, in `resourceKey` order, each with its counter in its current
   * window. Follow `nextCursor` while `hasMore`.
   */
  listInstanceEntitlementResources(
    instanceSlug: string,
    entitlementSlug: string,
    options: ListEntitlementResourcesOptions = {},
  ): Promise<PageEntitlementResource> {
    return this.transport.run(
      (client) =>
        listEntitlementResources({
          client,
          path: { instanceSlug, entitlementSlug },
          query: { cursor: options.cursor, limit: options.limit },
        }),
      `listInstanceEntitlementResources(${instanceSlug}, ${entitlementSlug})`,
    );
  }

  /**
   * Forgets one resource's counter, on an entitlement that counts per resource,
   * when the object it counted for is deleted in your product: a workspace, a
   * project. The resource stops counting toward the ceiling of resources an
   * entitlement may count on an instance (`KAITEN_USAGE_MAX_RESOURCES`, 10000 by
   * default, past which a report that opens a new resource answers 422
   * `ReportEntitlementUsageMetric.ResourceLimitReached`), and the entitlement's
   * usage becomes the highest counter among the resources left. Its past
   * reports stay in the usage history.
   *
   * Safe to repeat: the API answers 204 whether or not the resource held a
   * counter, and announces the deletion (`resource_deleted`) only when it did.
   * Reporting for the resource again starts a new counter at zero. Needs
   * `write:instances`. An entitlement that counts per instance answers 422
   * `DeleteEntitlementResource.NotPerResource`, and a `resourceKey` the API
   * would refuse is refused before anything is sent.
   */
  async deleteInstanceEntitlementResource(
    instanceSlug: string,
    entitlementSlug: string,
    resourceKey: string,
  ): Promise<void> {
    assertResourceKey(resourceKey, "DeleteEntitlementResource.InvalidResourceKey");
    // A 204 has no body: the answer is that it was done, not a value.
    await this.transport.run(
      (client) =>
        deleteEntitlementResource({
          client,
          path: { instanceSlug, entitlementSlug, resourceKey },
        }),
      `deleteInstanceEntitlementResource(${instanceSlug}, ${entitlementSlug}, ${resourceKey})`,
    );
  }

  async reportUsage(
    instanceSlug: string,
    entitlementSlug: string,
    input: ReportUsageInput,
  ): Promise<ReportUsageResult> {
    const { transactionId, resourceKey } = input;
    // Refused here, before any request: a key the API cannot accept is a bug in
    // the caller, and it is the same error the API would answer with.
    assertTransactionId(transactionId);
    if (resourceKey !== undefined) {
      assertResourceKey(resourceKey, "ReportEntitlementUsageMetric.InvalidResourceKey");
    }

    try {
      return await this.sendUsageReport(instanceSlug, entitlementSlug, input);
    } catch (error) {
      throw typedReportError(error, transactionId);
    }
  }

  private async sendUsageReport(
    instanceSlug: string,
    entitlementSlug: string,
    input: ReportUsageInput,
  ): Promise<ReportUsageResult> {
    const { transactionId, resourceKey } = input;
    let headers: Headers | undefined;
    const usage: ReportUsageResult = await this.transport.run(
      (client) => {
        const request = {
          client,
          body: reportBody(input),
          // The key is sent whenever the caller gave one, and only then: this
          // client never makes one up, so an unkeyed report carries no header.
          ...(transactionId === undefined
            ? {}
            : { headers: { [IDEMPOTENCY_KEY_HEADER]: transactionId } }),
        };
        // The same report, body, headers and answers, on the resource's counter.
        return resourceKey === undefined
          ? reportEntitlementUsageMetric({ ...request, path: { instanceSlug, entitlementSlug } })
          : reportEntitlementResourceUsageMetric({
              ...request,
              path: { instanceSlug, entitlementSlug, resourceKey },
            });
      },
      resourceKey === undefined
        ? `reportUsage(${instanceSlug}, ${entitlementSlug})`
        : `reportUsage(${instanceSlug}, ${entitlementSlug}, ${resourceKey})`,
      {
        // Replayed only when the server is known to apply a key once. Without
        // a key, a retry after a timeout the server had already committed would
        // count the same consumption twice, and this counter is the billing
        // base. With one, a server that honours it applies the report once and
        // answers every retry with the original result; but a server that
        // ignores the header would count the retry, and nothing but an echo of a
        // key says which kind this one is. So the first keyed report of a client
        // is sent once, and the retries start after the server has echoed a key.
        idempotent: transactionId !== undefined && this.serverEchoesKeys,
        retryStatuses: REPORT_RETRY_STATUSES,
        onResponse: (response) => {
          headers = response.headers;
        },
      },
    );
    if (transactionId !== undefined && typeof usage.transactionId === "string") {
      this.serverEchoesKeys = true;
    }
    return withReportHeaders(usage, headers);
  }

  getEntitlementGroupUsage(
    groupSlug: string,
    instanceSlug: string,
  ): Promise<EntitlementGroupUsageItem[] | null> {
    return this.transport.run(
      (client) =>
        getEntitlementGroupUsage({
          client,
          path: { entitlementGroupSlug: groupSlug },
          query: { instance: instanceSlug },
        }),
      `getEntitlementGroupUsage(${groupSlug}, ${instanceSlug})`,
    );
  }
}
