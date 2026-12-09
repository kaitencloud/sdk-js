// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import type { KaitenClientLike, ListEntitlementResourcesOptions } from "../client/client.ts";
import { assertResourceKey } from "../client/resource-key.ts";
import { combinedStatus } from "../client/normalize.ts";
import type {
  EntitlementUsage,
  KaitenCatalog,
  LicensingSnapshot,
  ReportUsageInput,
  ReportUsageResult,
  ResolvedEntitlement,
} from "../client/types.ts";
import type { PageEntitlementResource } from "../core/index.ts";
import { KaitenError } from "../core/runtime/errors.ts";
import { demoCatalog, demoSnapshot } from "./fixtures.ts";

export interface MockKaitenClientOptions {
  /** Catalog returned by `getCatalog()` (public mode). Defaults to `demoCatalog()`. */
  catalog?: KaitenCatalog;
  /** Snapshot returned by `getLicensingSnapshot()`. Defaults to `demoSnapshot()`. */
  snapshot?: LicensingSnapshot;
  /**
   * Delay every call by this many milliseconds, so loading skeletons are
   * observable instead of flashing past.
   */
  delayMs?: number;
  /**
   * Reject every call with this error, to drive failure states — `KaitenFailed`,
   * a section's retry affordance, `Show`'s `onError` policy.
   */
  error?: Error;
  /** Notified on `reportUsage`, for asserting a component reported what it should. */
  onReportUsage?: (instanceSlug: string, entitlementSlug: string, input: ReportUsageInput) => void;
  /**
   * The counters to start from, on entitlements that count per resource: by
   * entitlement slug, each resource's counter, such as
   * `{ "seats-per-workspace": { "ws-1": 3, "ws-2": 10 } }`. Each entitlement
   * named counts per resource from the start, and its row in the snapshot reads
   * as its highest counter, with how many resources there are and how many are
   * at the limit, as the API's does.
   *
   * A snapshot's `resources` summary alone seeds no counter: it says how many
   * resources there are, not what each one holds.
   */
  resources?: Record<string, Record<string, number>>;
}

export interface MockKaitenClient extends KaitenClientLike {
  /** The live snapshot, including any usage reported since. */
  readonly snapshot: LicensingSnapshot;
  /** Replaces the snapshot mid-scenario — an upgrade landing, a quota topped up. */
  setSnapshot: (snapshot: LicensingSnapshot) => void;
  /** Replaces the catalog mid-scenario. */
  setCatalog: (catalog: KaitenCatalog) => void;
  /** Every `reportUsage` call, oldest first. */
  readonly usageReports: {
    instanceSlug: string;
    entitlementSlug: string;
    input: ReportUsageInput;
  }[];
  /**
   * One page of the resources that hold a counter, in `resourceKey` order, as
   * `KaitenClient.listInstanceEntitlementResources` reads them. The cursor is
   * the double's own.
   */
  listInstanceEntitlementResources: (
    instanceSlug: string,
    entitlementSlug: string,
    options?: ListEntitlementResourcesOptions,
  ) => Promise<PageEntitlementResource>;
  /**
   * Forgets one resource's counter, as
   * `KaitenClient.deleteInstanceEntitlementResource` does: the entitlement then
   * reads as the highest counter left. Safe to repeat.
   */
  deleteInstanceEntitlementResource: (
    instanceSlug: string,
    entitlementSlug: string,
    resourceKey: string,
  ) => Promise<void>;
}

// Re-derives the fields the snapshot normalizer computes, so a reported usage
// moves the meter, the percentage and the status together. A fake that updated
// only `currentValue` would let a component look correct against it and wrong
// against the API.
function applyUsage(
  entitlement: ResolvedEntitlement,
  input: ReportUsageInput,
): ResolvedEntitlement {
  if (entitlement.limitValue.type !== "number" || input.value.type !== "number") {
    return { ...entitlement, currentValue: input.value };
  }

  const previous = entitlement.currentValue?.type === "number" ? entitlement.currentValue.value : 0;
  const current = input.behavior === "set" ? input.value.value : previous + input.value.value;
  const limit = entitlement.limitValue.value;
  // What the API accepts, which a soft limit puts above the included value.
  const ceiling = entitlement.maximumAllowedUsage ?? limit;

  if (entitlement.unlimited) {
    return {
      ...entitlement,
      currentValue: { type: "number", value: current },
      remaining: null,
      percentageUsed: null,
      status: "enabled",
    };
  }

  return {
    ...entitlement,
    currentValue: { type: "number", value: current },
    remaining: Math.max(ceiling - current, 0),
    percentageUsed: limit > 0 ? (current / limit) * 100 : null,
    status:
      current >= ceiling
        ? "over_limit"
        : limit > 0 && current / limit >= 0.8
          ? "near_limit"
          : "enabled",
  };
}

/** The API's code for a report to a combined entitlement, which it refuses. */
const ENTITLEMENT_IS_COMBINED_CODE = "ReportEntitlementUsageMetric.EntitlementIsCombined";

/** The 422 the API answers a report to a combined entitlement with. */
function combinedReportRefusal(entitlementSlug: string): KaitenError {
  return new KaitenError({
    title: "Entitlement is combined",
    status: 422,
    detail:
      `Entitlement "${entitlementSlug}" is combined: its usage is the weighted sum of its ` +
      "sources, computed when it is read. Report usage to its sources.",
    code: ENTITLEMENT_IS_COMBINED_CODE,
  });
}

/**
 * Every combined entitlement recomputed from its sources as they now stand, as
 * the API computes it when it is read: each source's usage, the weighted sum of
 * them, and the state the sources put it in.
 */
function recombine(entitlements: ResolvedEntitlement[]): ResolvedEntitlement[] {
  if (!entitlements.some((entitlement) => entitlement.combined)) return entitlements;
  const recomputed = entitlements.map((entitlement): ResolvedEntitlement => {
    if (!entitlement.combined || !entitlement.sources) return entitlement;
    const sources = entitlement.sources.map((source) => {
      const own = entitlements.find((candidate) => candidate.slug === source.entitlementSlug);
      return own?.currentValue?.type === "number"
        ? { ...source, usage: own.currentValue.value }
        : source;
    });
    if (entitlement.limitValue.type !== "number") return { ...entitlement, sources };
    const total = sources.reduce((sum, source) => sum + Number(source.weight) * source.usage, 0);
    const limit = entitlement.limitValue.value;
    return {
      ...entitlement,
      sources,
      currentValue: { type: "number", value: total },
      percentageUsed: entitlement.unlimited || limit <= 0 ? null : (total / limit) * 100,
    };
  });
  return recomputed.map((entitlement) =>
    entitlement.combined
      ? { ...entitlement, status: combinedStatus(entitlement, recomputed) }
      : entitlement,
  );
}

/**
 * The row of an entitlement that counts per resource, from its counters: it
 * reads as the highest counter (0 when none is left), with how many resources
 * there are and how many have reached the limit, as the API answers.
 */
function applyCounters(
  entitlement: ResolvedEntitlement,
  counters: Map<string, number>,
): ResolvedEntitlement {
  const limit = entitlement.limitValue.type === "number" ? entitlement.limitValue.value : -1;
  const values = [...counters.values()];
  return {
    ...applyUsage(entitlement, {
      value: { type: "number", value: values.length > 0 ? Math.max(...values) : 0 },
      behavior: "set",
    }),
    resources: {
      count: counters.size,
      atLimit: limit < 0 ? 0 : values.filter((value) => value >= limit).length,
    },
  };
}

/** A refusal with the status and code the API answers. */
const refusal = (code: string, detail: string): KaitenError =>
  new KaitenError({ title: detail, status: 422, code, detail });

/**
 * A `KaitenClient` backed by in-memory fixtures instead of an API.
 *
 * Building a UI against Kaiten used to require a Kaiten account and a reachable
 * API — the first friction of adoption, and an outright blocker for an
 * end-to-end test. Anything typed `KaitenClientLike` takes this instead.
 *
 * ```ts
 * import { createMockKaitenClient } from "@kaitencloud/client/testing";
 *
 * const client = createMockKaitenClient();
 * const catalog = await client.getCatalog();
 * ```
 *
 * It is a fake, not a stub: `reportUsage` moves the usage it reports, so meters,
 * percentages and `near_limit`/`over_limit` transitions behave as they will
 * against the real API. Pass `delayMs` to hold loading states still, or `error`
 * to drive failure states.
 *
 * Entitlements that count per resource keep one counter per resource, as the
 * API does: a report with a `resourceKey` moves (or creates) that resource's
 * counter, `getInstanceEntitlementResourceUsage` reads it (0 for a resource
 * nothing was reported for), `listInstanceEntitlementResources` lists them and
 * `deleteInstanceEntitlementResource` forgets one, and the entitlement reads
 * as the highest of them. Seed counters with `resources`. The counters outlive
 * `setSnapshot`, as a resource outlives a licence change.
 *
 * It refuses what the API refuses, with the same 422 and code, once it knows
 * how an entitlement counts: per resource when its row says
 * `limitScope: "RESOURCE"`, carries a `resources` summary, or holds counters;
 * per instance when its row says `limitScope: "INSTANCE"`. A report without a
 * `resourceKey` on the first is refused (`ResourceKeyRequired`), and on the
 * second a report with one (`ResourceKeyNotAllowed`) and every read, list or
 * deletion of a resource (`NotPerResource`). A `resourceKey` outside the API's
 * format is refused as `KaitenClient` refuses it. An entitlement whose row says
 * neither takes a resource's report, and counts per resource from then on.
 *
 * A combined entitlement in the snapshot (`combined` with its `sources`) is
 * recomputed from its sources after each report, and a report to it is refused
 * with the API's 422 `ReportEntitlementUsageMetric.EntitlementIsCombined`.
 */
export function createMockKaitenClient(options: MockKaitenClientOptions = {}): MockKaitenClient {
  let catalog = options.catalog ?? demoCatalog();
  let snapshot = options.snapshot ?? demoSnapshot();
  const usageReports: MockKaitenClient["usageReports"] = [];
  // Per entitlement, the counter of each resource reported on or seeded.
  const resourceCounters = new Map<string, Map<string, number>>();
  const countersOf = (entitlementSlug: string): Map<string, number> => {
    let counters = resourceCounters.get(entitlementSlug);
    if (!counters) {
      counters = new Map();
      resourceCounters.set(entitlementSlug, counters);
    }
    return counters;
  };
  const entitlementOf = (entitlementSlug: string): ResolvedEntitlement | undefined =>
    snapshot.entitlements.find((each) => each.slug === entitlementSlug);
  // How the entitlement counts, as far as the double knows: `undefined` when
  // nothing says.
  const scopeOf = (entitlementSlug: string): "INSTANCE" | "RESOURCE" | undefined => {
    const entitlement = entitlementOf(entitlementSlug);
    if (entitlement?.limitScope === "INSTANCE") return "INSTANCE";
    if (
      entitlement?.limitScope === "RESOURCE" ||
      entitlement?.resources !== undefined ||
      resourceCounters.has(entitlementSlug)
    ) {
      return "RESOURCE";
    }
    return undefined;
  };
  const refuseInstanceScope = (entitlementSlug: string, operation: string): void => {
    if (scopeOf(entitlementSlug) === "INSTANCE") {
      throw refusal(
        `${operation}.NotPerResource`,
        `The entitlement ${entitlementSlug} counts per instance and has no resources.`,
      );
    }
  };
  const recount = (entitlementSlug: string): void => {
    const counters = countersOf(entitlementSlug);
    snapshot = {
      ...snapshot,
      entitlements: snapshot.entitlements.map((entitlement) =>
        entitlement.slug === entitlementSlug ? applyCounters(entitlement, counters) : entitlement,
      ),
    };
  };
  for (const [entitlementSlug, seeded] of Object.entries(options.resources ?? {})) {
    const counters = countersOf(entitlementSlug);
    for (const [resourceKey, value] of Object.entries(seeded)) counters.set(resourceKey, value);
    recount(entitlementSlug);
  }

  async function settle(): Promise<void> {
    if (options.delayMs && options.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    }
    if (options.error) throw options.error;
  }

  return {
    get snapshot() {
      return snapshot;
    },
    get usageReports() {
      return usageReports;
    },
    setSnapshot(next) {
      snapshot = next;
    },
    setCatalog(next) {
      catalog = next;
    },

    // The catalog it holds, whatever options a caller narrows the read with: set
    // the catalog a scenario needs with `setCatalog`.
    async getCatalog(): Promise<KaitenCatalog> {
      await settle();
      return catalog;
    },

    async getLicensingSnapshot(): Promise<LicensingSnapshot> {
      await settle();
      return snapshot;
    },

    async reportUsage(
      instanceSlug: string,
      entitlementSlug: string,
      input: ReportUsageInput,
    ): Promise<ReportUsageResult> {
      await settle();
      // Refused as the API refuses it: nothing is counted, and the report is not one.
      if (snapshot.entitlements.some((each) => each.slug === entitlementSlug && each.combined)) {
        throw combinedReportRefusal(entitlementSlug);
      }
      const { resourceKey } = input;
      // Refused before it counts, as the API refuses it: a refused report
      // creates nothing and is not recorded.
      if (resourceKey !== undefined) {
        assertResourceKey(resourceKey, "ReportEntitlementUsageMetric.InvalidResourceKey");
        if (scopeOf(entitlementSlug) === "INSTANCE") {
          throw refusal(
            "ReportEntitlementUsageMetric.ResourceKeyNotAllowed",
            `The entitlement ${entitlementSlug} counts per instance: report without a resourceKey.`,
          );
        }
      } else if (scopeOf(entitlementSlug) === "RESOURCE") {
        throw refusal(
          "ReportEntitlementUsageMetric.ResourceKeyRequired",
          `The entitlement ${entitlementSlug} counts per resource: report with a resourceKey.`,
        );
      }
      usageReports.push({ instanceSlug, entitlementSlug, input });
      options.onReportUsage?.(instanceSlug, entitlementSlug, input);

      if (resourceKey === undefined) {
        snapshot = {
          ...snapshot,
          entitlements: snapshot.entitlements.map((entitlement) =>
            entitlement.slug === entitlementSlug ? applyUsage(entitlement, input) : entitlement,
          ),
        };
      } else if (input.value.type === "number") {
        const counters = countersOf(entitlementSlug);
        const previous = counters.get(resourceKey) ?? 0;
        counters.set(
          resourceKey,
          input.behavior === "set" ? input.value.value : previous + input.value.value,
        );
        recount(entitlementSlug);
      }
      // A combined entitlement is the sum of its sources, which may have just moved.
      snapshot = { ...snapshot, entitlements: recombine(snapshot.entitlements) };

      const updated = snapshot.entitlements.find(
        (entitlement) => entitlement.slug === entitlementSlug,
      );

      // The window is carried, not recomputed. A report that lands inside the
      // current window leaves its bounds alone, which is the server's behaviour;
      // rolling one over is triggered server-side by the report crossing the
      // boundary, and this fake does not simulate it — it has no clock and no
      // reset period to roll against. So: same window in, same window out.
      //
      // The row carries no `source`, `provenance` or overage percent, which the
      // type allows: a server that predates them sends none. It echoes the key
      // the way a current server does, `transactionId` being the report's
      // `transactionId` or `null` without one, but it does not remember keys: it
      // never answers a replay or refuses a reused key, and counts every report
      // it is given. A test of those builds the row, or the error.
      //
      // `entitlementId` is the normalizer's composite `licenseSlug:slug`, not the
      // entitlement UUID the API returns. Anything asserting on that field
      // against this fake is asserting on the fake.
      const usage: ReportUsageResult = {
        entitlementId: updated?.id ?? entitlementSlug,
        entitlementSlug,
        licenseId: snapshot.license?.id ?? "",
        licenseSlug: snapshot.license?.slug ?? "",
        value:
          resourceKey === undefined
            ? ((updated?.currentValue ?? input.value) as EntitlementUsage["value"])
            : { type: "number", value: countersOf(entitlementSlug).get(resourceKey) ?? 0 },
        ...(resourceKey === undefined ? {} : { resourceKey }),
        transactionId: input.transactionId ?? null,
        ...(updated?.currentPeriodStart ? { currentPeriodStart: updated.currentPeriodStart } : {}),
        ...(updated?.currentPeriodEnd ? { currentPeriodEnd: updated.currentPeriodEnd } : {}),
      };
      return usage;
    },

    async getInstanceEntitlementResourceUsage(
      _instanceSlug: string,
      entitlementSlug: string,
      resourceKey: string,
    ): Promise<EntitlementUsage> {
      await settle();
      assertResourceKey(resourceKey, "GetEntitlementResourceUsage.InvalidResourceKey");
      refuseInstanceScope(entitlementSlug, "GetEntitlementResourceUsage");
      const entitlement = entitlementOf(entitlementSlug);
      return {
        entitlementId: entitlement?.id ?? entitlementSlug,
        entitlementSlug,
        licenseId: snapshot.license?.id ?? "",
        licenseSlug: snapshot.license?.slug ?? "",
        resourceKey,
        value: { type: "number", value: countersOf(entitlementSlug).get(resourceKey) ?? 0 },
        ...(entitlement?.limitValue.type === "number" ? { limit: entitlement.limitValue } : {}),
      };
    },

    async listInstanceEntitlementResources(
      _instanceSlug: string,
      entitlementSlug: string,
      { cursor, limit = 50 }: ListEntitlementResourcesOptions = {},
    ): Promise<PageEntitlementResource> {
      await settle();
      refuseInstanceScope(entitlementSlug, "ListEntitlementResources");
      // Bytewise order, as the API lists them; the cursor is the last key served.
      const keys = [...(resourceCounters.get(entitlementSlug)?.keys() ?? [])].sort((a, b) =>
        a < b ? -1 : a > b ? 1 : 0,
      );
      const after = cursor === undefined ? keys : keys.filter((key) => key > cursor);
      const page = after.slice(0, Math.min(Math.max(limit, 1), 200));
      const hasMore = after.length > page.length;
      const entitlement = entitlementOf(entitlementSlug);
      return {
        hasMore,
        items: page.map((resourceKey) => ({
          resourceKey,
          value: { type: "number", value: countersOf(entitlementSlug).get(resourceKey) ?? 0 },
          ...(entitlement?.currentPeriodStart
            ? { currentPeriodStart: entitlement.currentPeriodStart }
            : {}),
          ...(entitlement?.currentPeriodEnd
            ? { currentPeriodEnd: entitlement.currentPeriodEnd }
            : {}),
        })),
        ...(hasMore ? { nextCursor: page.at(-1) } : {}),
      };
    },

    async deleteInstanceEntitlementResource(
      _instanceSlug: string,
      entitlementSlug: string,
      resourceKey: string,
    ): Promise<void> {
      await settle();
      assertResourceKey(resourceKey, "DeleteEntitlementResource.InvalidResourceKey");
      refuseInstanceScope(entitlementSlug, "DeleteEntitlementResource");
      const counters = resourceCounters.get(entitlementSlug);
      if (counters?.delete(resourceKey)) recount(entitlementSlug);
    },
  };
}
