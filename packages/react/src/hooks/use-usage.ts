// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import * as React from "react";

import type { EntitlementUsage } from "../types.ts";
import { isUnlimited } from "../lib/unlimited.ts";
import { useLocalization } from "../localization/context.tsx";
import { useKaitenContext } from "../providers/kaiten-provider.tsx";
import { useTrackHook } from "../telemetry/context.tsx";
import { useLicensingSnapshot } from "./use-licensing-snapshot.ts";
import { kaitenKeys } from "./query-keys.ts";
import { useKaitenQuery, type UseKaitenQueryResult } from "./use-kaiten-query.ts";

function toUsage(
  entitlement: import("../types.ts").ResolvedEntitlement,
  license: import("../types.ts").License | null | undefined,
): EntitlementUsage {
  return {
    entitlementId: entitlement.id,
    entitlementSlug: entitlement.slug,
    licenseId: license?.id ?? entitlement.id,
    licenseSlug: license?.slug ?? "snapshot",
    value: entitlement.currentValue ?? entitlement.limitValue,
    // `EntitlementUsage` is the contract's row and declares these bounds, so a
    // host reading `useUsage().data.currentPeriodStart` is reading a field its
    // own types promise. Dropping them here made that promise permanently
    // `undefined` — a projection that silently returns less than its type says
    // is worse than one with an honest shape.
    ...(entitlement.currentPeriodStart
      ? { currentPeriodStart: entitlement.currentPeriodStart }
      : {}),
    ...(entitlement.currentPeriodEnd ? { currentPeriodEnd: entitlement.currentPeriodEnd } : {}),
    ...(entitlement.resources ? { resources: entitlement.resources } : {}),
  };
}

export interface UseUsageOptions {
  /**
   * Read one resource's counter, on an entitlement that counts per resource
   * (`limitScope: "RESOURCE"`): `value` is that resource's counter in its
   * current window, `limit` the entitlement's, and `resourceKey` names it. A
   * resource nothing was reported for reads 0.
   *
   * A request of its own, under `mode="authenticated"` only, with a client
   * that has `getInstanceEntitlementResourceUsage`: in any other case `error`
   * says why and nothing is sent. Without it, the row is the entitlement's own,
   * whose `resources` says how many resources there are and how many have
   * reached the limit.
   */
  resourceKey?: string;
}

/** Every entitlement's usage row, read from the licensing snapshot. */
export function useUsage(): UseKaitenQueryResult<EntitlementUsage[]>;
/**
 * One entitlement's usage row, `null` when the instance has no such
 * entitlement; with `resourceKey`, one resource's counter.
 */
export function useUsage(
  entitlementSlug: string,
  options?: UseUsageOptions,
): UseKaitenQueryResult<EntitlementUsage | null>;
export function useUsage(
  entitlementSlug?: string,
  options?: UseUsageOptions,
): UseKaitenQueryResult<EntitlementUsage[] | EntitlementUsage | null>;
export function useUsage(
  entitlementSlug?: string,
  options?: UseUsageOptions,
): UseKaitenQueryResult<EntitlementUsage[] | EntitlementUsage | null> {
  useTrackHook("useUsage");

  const { client, mode, scopeKey } = useKaitenContext();
  const snapshot = useLicensingSnapshot();
  const resourceKey = options?.resourceKey;
  const instanceSlug = snapshot.data?.instance?.slug;
  const readResource = client.getInstanceEntitlementResourceUsage;
  // Why a resource read cannot be sent, when it cannot: said through `error`.
  const unavailable =
    resourceKey === undefined
      ? null
      : mode !== "authenticated"
        ? `useUsage(slug, { resourceKey }) is only available in authenticated mode, not under mode="${mode}".`
        : !readResource
          ? "useUsage(slug, { resourceKey }) needs a client with getInstanceEntitlementResourceUsage."
          : null;
  const resource = useKaitenQuery<EntitlementUsage>({
    queryKey: kaitenKeys.usage.resource(scopeKey, entitlementSlug ?? "", resourceKey ?? ""),
    queryFn: () => readResource!.call(client, instanceSlug!, entitlementSlug!, resourceKey!),
    enabled: resourceKey !== undefined && !!entitlementSlug && !!instanceSlug && !unavailable,
  });

  // One error per reason, not one per render.
  const unavailableError = React.useMemo(
    () => (unavailable ? new Error(unavailable) : null),
    [unavailable],
  );

  if (resourceKey !== undefined) {
    return {
      data: resource.data ?? (unavailable ? null : undefined),
      // Waiting on the snapshot for the instance, then on the read itself.
      isLoading: !unavailable && (resource.isLoading || (snapshot.isLoading && !instanceSlug)),
      error: unavailableError ?? resource.error ?? snapshot.error,
      refetch: resource.refetch,
    };
  }

  const usageRows =
    snapshot.data?.entitlements.map((entitlement) =>
      toUsage(entitlement, snapshot.data?.license),
    ) ?? [];

  if (entitlementSlug) {
    return {
      data: usageRows.find((usage) => usage.entitlementSlug === entitlementSlug) ?? null,
      isLoading: snapshot.isLoading,
      error: snapshot.error,
      refetch: snapshot.refetch,
    };
  }

  return {
    data: usageRows,
    isLoading: snapshot.isLoading,
    error: snapshot.error,
    refetch: snapshot.refetch,
  };
}

/**
 * A display row for {@link useUsageGroup} — every value already formatted and
 * localized for rendering.
 *
 * Deliberately NOT `EntitlementGroupUsageItem`, which is the API's row for
 * `GET /entitlement-groups/{slug}/usage`. This hook derives its rows from the
 * licensing snapshot instead, and the two only ever looked alike: the API row now
 * carries discriminated value objects and the current window bounds, where this
 * one carries strings a component can render directly. Borrowing the API type to
 * describe a projection hid that difference until the contract moved.
 */
export interface EntitlementGroupUsageRow {
  entitlementId: string;
  entitlementSlug: string;
  entitlementName: string;
  entitlementType: string;
  /** Already formatted — "Unlimited", "1,000", "true", … */
  licenseValue: string;
  /** Already formatted; the localized "unavailable" label when nothing is reported. */
  usageValue: string;
}

export function useUsageGroup(
  groupSlug: string,
): UseKaitenQueryResult<EntitlementGroupUsageRow[] | null> {
  useTrackHook("useUsageGroup");

  const snapshot = useLicensingSnapshot();
  const localization = useLocalization();
  const data =
    snapshot.data?.entitlements
      .filter(
        (entitlement) =>
          entitlement.category === groupSlug || entitlement.tags?.includes(groupSlug),
      )
      .map((entitlement) => ({
        entitlementId: entitlement.id,
        entitlementSlug: entitlement.slug,
        entitlementName: entitlement.name,
        entitlementType: entitlement.type,
        licenseValue:
          entitlement.limitValue.type === "number"
            ? (entitlement.unlimited ?? isUnlimited(entitlement.limitValue.value))
              ? localization.includedFeatures.unlimited
              : entitlement.limitValue.value.toLocaleString()
            : entitlement.limitValue.type === "boolean"
              ? String(entitlement.limitValue.value)
              : localization.includedFeatures.config,
        usageValue:
          entitlement.currentValue?.type === "number"
            ? entitlement.currentValue.value.toLocaleString()
            : entitlement.currentValue?.type === "boolean"
              ? String(entitlement.currentValue.value)
              : localization.includedFeatures.unavailable,
      })) ?? null;

  return {
    data,
    isLoading: snapshot.isLoading,
    error: snapshot.error,
    refetch: snapshot.refetch,
  };
}
