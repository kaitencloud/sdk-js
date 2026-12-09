// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { KaitenError } from "../core/runtime/errors.ts";

/** What the API accepts as a `resourceKey`: 1 to 128 characters of `[A-Za-z0-9._:-]`. */
const RESOURCE_KEY_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Refuses a `resourceKey` the API would refuse, before the request leaves, with
 * the problem the API answers (`code` is the operation's `InvalidResourceKey`).
 * It is a path segment, and `.` or `..` would not reach the API as one: the
 * URL resolves them, and a report for `..` would land on the entitlement's own
 * counter. A value that is not a string is a programming error, a `TypeError`.
 *
 * Shared by `KaitenClient` and its testing double, so that the double refuses
 * what the client refuses.
 */
export function assertResourceKey(key: unknown, code: string): asserts key is string {
  if (typeof key !== "string") {
    throw new TypeError(`Kaiten: resourceKey must be a string (received ${typeof key}).`);
  }
  if (RESOURCE_KEY_PATTERN.test(key) && key !== "." && key !== "..") return;
  const message =
    "resourceKey must be 1 to 128 characters of letters, digits, '.', '_', ':' and '-', and neither '.' nor '..'";
  throw new KaitenError({
    title: "Invalid resourceKey",
    status: 422,
    detail: `${message}. It was refused before the request was sent.`,
    code,
    errors: [{ location: "path.resourceKey", message, value: key }],
  });
}
