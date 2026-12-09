// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import * as React from "react";

import type { ResolvedEntitlement } from "../types.ts";
import { useTrackHook } from "../telemetry/context.tsx";
import { useKaitenContext } from "../providers/kaiten-provider.tsx";
import { warnUnknownEntitlement } from "../lib/unknown-entitlement.ts";
import { useEntitlements } from "./use-kaiten-entitlements.ts";
import { useResourceUsage } from "./use-resource-usage.ts";

export interface EntitlementCheckOptions {
  /**
   * Minimum remaining numeric units required for NUMBER entitlements. Not read
   * on a combined entitlement, which has no remaining units: check its sources.
   */
  min?: number;
  /**
   * Check one resource, on an entitlement that counts per resource
   * (`limitScope: "RESOURCE"`): "can this workspace take one more?". `current`,
   * `remaining`, `percentage` and `allowed` are then that resource's counter
   * measured against the entitlement's limit, which is the limit of each
   * resource. A resource nothing was reported for reads 0, so the check before
   * creating its first object answers on an empty counter.
   *
   * Without it, the check reads the entitlement's own row, which for such an
   * entitlement is its highest counter, as Kaiten reads it: once one resource
   * is full, the check refuses for every resource.
   *
   * It costs one request per resource, under `mode="authenticated"` only, with
   * a client that has `getInstanceEntitlementResourceUsage`; the read is shared
   * with `useUsage(slug, { resourceKey })` and refreshed by
   * `useReportUsage`'s answer for that resource. When the resource cannot be
   * read (another mode, an older client, a failed read, or an entitlement
   * that counts per instance, which the API refuses to read per resource), the
   * check falls back to the entitlement's own row and `error` says why: that
   * row is the highest counter, so a check it allows is allowed for every
   * resource. Ignored on BOOLEAN and CONFIG entitlements.
   */
  resourceKey?: string;
}

export interface EntitlementCheckResult {
  allowed: boolean;
  current: number;
  limit: number;
  percentage: number;
  percentageUsed: number | null;
  remaining: number | null;
  /**
   * True when the entitlement's numeric limit is the "unlimited" sentinel
   * (a negative value). Unlimited entitlements are always `allowed`, have a
   * `null` `remaining`, and never drive a paywall.
   */
  isUnlimited: boolean;
  /**
   * Set when the figures are one resource's: the `resourceKey` asked for, once
   * its counter was read. Absent when the entitlement's own row decided, which
   * is also the case when the resource could not be read.
   */
  resourceKey?: string;
  entitlement: ResolvedEntitlement | null;
  isLoading: boolean;
  error: Error | null;
}

/**
 * Whether the customer may use an entitlement now, and how much of it is left, read from the
 * provider's licensing snapshot. A slug the snapshot does not hold answers `allowed: false`
 * (fail-closed), and says so in the console in development.
 *
 * Under `mode="customer-session"` the snapshot is the portal's, and from Kaiten 26.12.0 on the
 * portal lists only the entitlements marked user facing (`userFacing`, false by default): any
 * other one answers `allowed: false` though the customer holds it. Decide such an entitlement
 * from your backend, with a management token, or behind a flag. An older Kaiten lists every
 * entitlement, internal counters included.
 *
 * A combined entitlement (`entitlement.combined`, the weighted sum of other entitlements) is no
 * quota: Kaiten computes it for display, enforces nothing on it and refuses reports to it. Gate
 * on its sources, which are what a report counts against. Checked anyway, it is allowed while at
 * least one of its sources still accepts usage (`status` is not `over_limit`), `remaining` is
 * null and `min` is not read. A customer session's portal does not say that an entitlement is
 * combined, so there it reads as an ordinary quota.
 */
export function useEntitlementCheck(
  entitlementSlug: string,
  options?: EntitlementCheckOptions,
): EntitlementCheckResult {
  useTrackHook("useEntitlementCheck");

  const entitlements = useEntitlements();
  const { mode } = useKaitenContext();
  const min = options?.min;
  const resourceKey = options?.resourceKey;
  const resource = useResourceUsage("useEntitlementCheck", entitlementSlug, resourceKey);

  // A slug the org doesn't define answers `allowed: false` — right, and
  // indistinguishable from a real denial, so a typo reads as a feature that is
  // simply off. Only a customer's scope has a list to check against (an
  // authenticated one, or a customer session's portal): public and static
  // providers have no customer, so their empty list says nothing about the
  // slug, and `usePaywallTrigger` already names the mode.
  React.useEffect(() => {
    warnUnknownEntitlement({
      hook: "useEntitlementCheck",
      slug: entitlementSlug,
      known:
        mode === "authenticated" || mode === "customer-session"
          ? entitlements.data?.map((candidate) => candidate.slug)
          : undefined,
      customerSession: mode === "customer-session",
      isLoading: entitlements.isLoading,
      error: entitlements.error,
    });
  }, [entitlementSlug, entitlements.data, entitlements.error, entitlements.isLoading, mode]);

  return React.useMemo(() => {
    const isLoading = entitlements.isLoading;
    const error = entitlements.error;
    const entitlement = entitlements.data?.find((candidate) => candidate.slug === entitlementSlug);

    if (!entitlement) {
      return {
        allowed: false,
        current: 0,
        limit: 0,
        percentage: 0,
        percentageUsed: null,
        remaining: null,
        isUnlimited: false,
        entitlement: null,
        isLoading,
        error,
      };
    }

    // What the entitlement says decides, and nothing else: the instance's licence
    // term (`snapshot.licenseTerm`) is information for a screen to show. Billing
    // never moves `endLicenseDate`, so a gate that read it would close on a
    // customer whose subscription renewed, and whom the server still serves. The
    // server enforces; the SDK only reflects what it enforces. A combined
    // entitlement is the one row it enforces nothing on: see below.
    if (entitlement.limitValue.type === "boolean") {
      return {
        allowed: entitlement.limitValue.value === true,
        current: entitlement.limitValue.value ? 1 : 0,
        limit: 1,
        percentage: entitlement.limitValue.value ? 100 : 0,
        percentageUsed: entitlement.percentageUsed ?? (entitlement.limitValue.value ? 100 : 0),
        remaining: null,
        isUnlimited: false,
        entitlement,
        isLoading,
        error,
      };
    }

    if (entitlement.limitValue.type === "number") {
      const limit = entitlement.limitValue.value;
      const current =
        entitlement.currentValue?.type === "number" ? entitlement.currentValue.value : 0;

      // Unlimited: always allowed, no cap to measure against. Prefer the
      // server-computed flag (exact reporter semantics) over the raw sentinel.
      if (entitlement.unlimited ?? limit === -1) {
        return {
          allowed: true,
          current,
          limit,
          percentage: 0,
          percentageUsed: null,
          remaining: null,
          isUnlimited: true,
          entitlement,
          isLoading,
          error,
        };
      }

      // The meter reads against what was bought; the gate reads against what
      // the server accepts, which a soft limit puts higher. Every resource of
      // an entitlement that counts per resource has the same limit, so both
      // hold for one resource as for the entitlement.
      const ceiling = entitlement.maximumAllowedUsage ?? limit;
      const requiredRemaining = typeof min === "number" ? Math.max(min, 0) : undefined;

      if (resourceKey !== undefined) {
        // Waiting for the resource's counter: the entitlement's own row would
        // answer for the highest resource, not this one.
        if (resource.isLoading) {
          return {
            allowed: false,
            current: 0,
            limit,
            percentage: 0,
            percentageUsed: null,
            remaining: null,
            isUnlimited: false,
            entitlement,
            isLoading: true,
            error,
          };
        }

        const counter = resource.data?.value;
        if (counter?.type === "number") {
          const resourceCurrent = counter.value;
          const resourceRemaining = Math.max(ceiling - resourceCurrent, 0);
          const resourcePercentage = limit > 0 ? (resourceCurrent / limit) * 100 : 0;
          return {
            allowed:
              requiredRemaining === undefined
                ? resourceCurrent < ceiling
                : resourceRemaining >= requiredRemaining,
            current: resourceCurrent,
            limit,
            percentage: resourcePercentage,
            percentageUsed: resourcePercentage,
            remaining: resourceRemaining,
            isUnlimited: false,
            resourceKey,
            entitlement,
            isLoading,
            error,
          };
        }
        // Unreadable: the entitlement's own row decides, below, and the
        // reason travels on `error`.
      }
      const resourceError = resourceKey !== undefined ? resource.error : null;

      // The grant is known, its consumption is not (the usage read failed).
      // `current` would otherwise default to 0 and answer "allowed" for every
      // capped entitlement at once. Fail closed, the same way an entitlement
      // this license does not grant already does.
      if (entitlement.usageUnavailable) {
        return {
          allowed: false,
          current: 0,
          limit,
          percentage: 0,
          percentageUsed: null,
          remaining: null,
          isUnlimited: false,
          entitlement,
          isLoading,
          error: error ?? resourceError,
        };
      }

      // A combined entitlement caps nothing: the server refuses reports to its
      // sources, never to it. It is open while one of them still takes usage.
      if (entitlement.combined) {
        return {
          allowed: entitlement.status !== "over_limit",
          current,
          limit,
          percentage: limit > 0 ? (current / limit) * 100 : 0,
          percentageUsed: entitlement.percentageUsed ?? null,
          remaining: null,
          isUnlimited: false,
          entitlement,
          isLoading,
          error: error ?? resourceError,
        };
      }

      const percentage = limit > 0 ? (current / limit) * 100 : 0;
      const remaining =
        typeof entitlement.remaining === "number"
          ? entitlement.remaining
          : Math.max(ceiling - current, 0);

      return {
        allowed:
          requiredRemaining === undefined ? current < ceiling : remaining >= requiredRemaining,
        current,
        limit,
        percentage,
        percentageUsed: entitlement.percentageUsed ?? percentage,
        remaining,
        isUnlimited: false,
        entitlement,
        isLoading,
        error: error ?? resourceError,
      };
    }

    // CONFIG type -- always allowed (presence check)
    return {
      allowed: true,
      current: 0,
      limit: 0,
      percentage: 0,
      percentageUsed: entitlement.percentageUsed ?? null,
      remaining: null,
      isUnlimited: false,
      entitlement,
      isLoading,
      error,
    };
  }, [
    entitlementSlug,
    entitlements.data,
    entitlements.error,
    entitlements.isLoading,
    min,
    resourceKey,
    resource.data,
    resource.error,
    resource.isLoading,
  ]);
}
