// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import * as React from "react";

import type { EntitlementUsage } from "../types.ts";
import { useKaitenContext } from "../providers/kaiten-provider.tsx";
import { useLicensingSnapshot } from "./use-licensing-snapshot.ts";
import { kaitenKeys } from "./query-keys.ts";
import { useKaitenQuery } from "./use-kaiten-query.ts";

export interface ResourceUsageRead {
  /** The resource's counter, once read. */
  data: EntitlementUsage | undefined;
  /** Waiting on the snapshot for the instance, then on the read itself. */
  isLoading: boolean;
  /** Why the read cannot be sent, or the error it ended with. */
  error: Error | null;
  /** True when the read cannot be sent at all; `error` says why. */
  unavailable: boolean;
  refetch: () => void;
}

/**
 * One resource's counter, on an entitlement that counts per resource. Shared by
 * `useUsage(slug, { resourceKey })` and the checks that take a `resourceKey`, so
 * that they read one cache entry, the one `useReportUsage` fills with the answer
 * to a resource's report.
 *
 * Without a `resourceKey` nothing is read. The read needs an authenticated
 * provider and a client with `getInstanceEntitlementResourceUsage`: a customer
 * session's portal has no per-resource read. In any other case nothing is sent,
 * and `error` names the hook (`caller`) and the reason.
 */
export function useResourceUsage(
  caller: string,
  entitlementSlug: string | undefined,
  resourceKey: string | undefined,
): ResourceUsageRead {
  const { client, mode, scopeKey } = useKaitenContext();
  const snapshot = useLicensingSnapshot();
  const instanceSlug = snapshot.data?.instance?.slug;
  const readResource = client.getInstanceEntitlementResourceUsage;
  const reason =
    resourceKey === undefined
      ? null
      : mode !== "authenticated"
        ? `${caller}(slug, { resourceKey }) is only available in authenticated mode, not under mode="${mode}".`
        : !readResource
          ? `${caller}(slug, { resourceKey }) needs a client with getInstanceEntitlementResourceUsage.`
          : null;
  const resource = useKaitenQuery<EntitlementUsage>({
    queryKey: kaitenKeys.usage.resource(scopeKey, entitlementSlug ?? "", resourceKey ?? ""),
    queryFn: () => readResource!.call(client, instanceSlug!, entitlementSlug!, resourceKey!),
    enabled: resourceKey !== undefined && !!entitlementSlug && !!instanceSlug && !reason,
  });

  // One error per reason, not one per render.
  const reasonError = React.useMemo(() => (reason ? new Error(reason) : null), [reason]);

  if (resourceKey === undefined) {
    return {
      data: undefined,
      isLoading: false,
      error: null,
      unavailable: false,
      refetch: resource.refetch,
    };
  }

  return {
    data: resource.data,
    isLoading: !reason && (resource.isLoading || (snapshot.isLoading && !instanceSlug)),
    error: reasonError ?? resource.error ?? snapshot.error,
    unavailable: reason !== null,
    refetch: resource.refetch,
  };
}
