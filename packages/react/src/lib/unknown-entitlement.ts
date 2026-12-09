// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { isProduction } from "./production.ts";

/** Warn once per (hook, slug) — the entitlement hooks re-run on every poll. */
const warned = new Set<string>();

/**
 * Says, in development, that an entitlement slug matched nothing.
 *
 * A slug the org does not define resolves to `allowed: false`. That is the
 * correct answer — gating must fail closed, never reveal a feature because a
 * lookup missed — but it is indistinguishable from a genuinely denied
 * entitlement, so a typo in `<Show entitlement="api_calls_">` presents as a
 * feature that is simply switched off. Nothing to inspect, nothing in the
 * console, and the fix is a character.
 *
 * The known slugs are listed because that is what turns the message into the
 * answer rather than another question.
 *
 * Under a customer session the list is the portal's, and a slug missing from it
 * is not only a typo or a missing grant: from Kaiten 26.12.0 on, the portal
 * lists only the entitlements marked user facing (`userFacing`, false by
 * default), so one the instance holds but nobody marked is missing too. The
 * message names both causes there.
 *
 * Deliberately silent in three cases, each of which is "not found YET" rather
 * than "not found":
 *
 * - while the snapshot is loading, when nothing is known;
 * - when the read failed, since the list is missing rather than complete;
 * - for an empty slug, which is how `Show` calls the entitlement hook on its
 *   flag-condition branch.
 */
export function warnUnknownEntitlement(options: {
  hook: string;
  slug: string;
  known: readonly string[] | null | undefined;
  /** True when `known` is a customer session's portal rather than a licence's grants. */
  customerSession?: boolean;
  isLoading: boolean;
  error: unknown;
}): void {
  const { hook, slug, known, customerSession, isLoading, error } = options;

  if (isProduction()) return;
  if (!slug || isLoading || error || !known) return;
  if (known.includes(slug)) return;

  const key = `${hook}:${slug}`;
  if (warned.has(key)) return;
  warned.add(key);

  if (customerSession) {
    console.warn(
      `[@kaitencloud/react] ${hook}("${slug}"): the customer session's portal does not list ` +
        `that slug, so it resolves to "not allowed" (fail-closed). Either the instance is not ` +
        `granted it, or the entitlement is not user facing: from Kaiten 26.12.0 on, a customer ` +
        `session lists only the entitlements marked user facing (userFacing, false by default). ` +
        `Mark it user facing, or gate it from your backend. ` +
        (known.length
          ? `Listed slugs: ${known.join(", ")}.`
          : `The portal lists no entitlements at all.`),
    );
    return;
  }

  console.warn(
    `[@kaitencloud/react] ${hook}("${slug}"): no entitlement with that slug is granted by the ` +
      `current license, so it resolves to "not allowed" (fail-closed). ` +
      (known.length
        ? `Available slugs: ${known.join(", ")}.`
        : `The current license grants no entitlements at all.`),
  );
}
