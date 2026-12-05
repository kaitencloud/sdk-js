// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";

import { formatKaitenDate } from "../src/localization/date.ts";

// A day written without a time ("2026-12-31": a renewal, the end of a trial) is a day of the
// calendar the reader lives in, whatever the zone. Read as UTC midnight it is the 30th to
// anyone west of Greenwich; read in local time and formatted as UTC it is the 30th to anyone
// east of it. CI's runner is in UTC, where every one of these readings agrees, so these tests
// set the zone themselves. Node re-reads `TZ` on each assignment.
const ZONES = [
  // UTC-8 in December: where a date read as UTC midnight shows the day before.
  "America/Los_Angeles",
  "UTC",
  // UTC+14, the farthest east: where a date read in local time and shown in UTC shows the day before.
  "Pacific/Kiritimati",
] as const;

const HOST_TZ = process.env.TZ;
afterEach(() => {
  if (HOST_TZ === undefined) delete process.env.TZ;
  else process.env.TZ = HOST_TZ;
});

describe.each(ZONES)("formatKaitenDate in %s", (zone) => {
  beforeEach(() => {
    process.env.TZ = zone;
  });

  test.each([
    ["2026-12-31", "Dec 31, 2026"],
    ["2026-01-01", "Jan 1, 2026"],
    ["2026-03-01", "Mar 1, 2026"],
    // A leap day, and the day a year ends: no shift of one day in either direction.
    ["2028-02-29", "Feb 29, 2028"],
  ])("a date without a time, %s, is that day of the local calendar", (value, expected) => {
    expect(formatKaitenDate(value, { locale: "en-US" })).toBe(expected);
  });

  test("a timestamp pinned to UTC is the same day everywhere", () => {
    expect(formatKaitenDate("2026-12-31T00:00:00Z", { locale: "en-US", timeZone: "UTC" })).toBe(
      "Dec 31, 2026",
    );
    expect(
      formatKaitenDate(new Date("2026-12-31T00:00:00.000Z"), { locale: "en-US", timeZone: "UTC" }),
    ).toBe("Dec 31, 2026");
  });
});

describe("formatKaitenDate, a timestamp without a zone of its own", () => {
  // The other half of the rule: an instant is shown in the host's zone, so it is the host's
  // day that moves, and only for a full timestamp.
  test.each([
    ["America/Los_Angeles", "Dec 30, 2026"],
    ["UTC", "Dec 31, 2026"],
    ["Pacific/Kiritimati", "Dec 31, 2026"],
  ])("2026-12-31T00:00:00Z in %s is %s", (zone, expected) => {
    process.env.TZ = zone;
    expect(formatKaitenDate("2026-12-31T00:00:00Z", { locale: "en-US" })).toBe(expected);
  });
});
