// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import type { KaitenLocalization, ResolvedEntitlement } from "@kaitencloud/react";

/**
 * What a meter says beside the figure of an entitlement that counts per resource,
 * or `null` for any other. Such an entitlement reads, as Kaiten reads it, as its
 * fullest resource's counter against the limit each resource has: a figure that
 * would otherwise pass for a total of the instance. The note says it is one
 * resource's, out of how many, and how many have reached the limit.
 */
export function resourceNote(
  entitlement: ResolvedEntitlement,
  localization: KaitenLocalization,
): string | null {
  const resources = entitlement.resources;
  if (!resources) return null;
  return localization.usageMeters.perResource(resources.count, resources.atLimit);
}
