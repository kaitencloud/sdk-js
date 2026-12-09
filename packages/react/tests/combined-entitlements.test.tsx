// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment jsdom
//
// A combined entitlement, the weighted sum of other entitlements, through the
// hooks: it is no gate of its own, it refuses reports, and its row carries what
// it sums. Against the testing double, which recomputes it from its sources.

import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vite-plus/test";
import type { EntitlementUsage, KaitenClientLike } from "@kaitencloud/client";
import { normalizeResolvedEntitlements } from "@kaitencloud/client";
import { createMockKaitenClient, demoSnapshot } from "@kaitencloud/client/testing";

import {
  KaitenProvider,
  useEntitlementCheck,
  useReportUsage,
  useUsage,
  useUsageGroup,
} from "../src/index.ts";

afterEach(cleanup);

let scope = 0;

function wrapperFor(client: KaitenClientLike) {
  // Each render its own customer: SWR's cache outlives a test.
  scope += 1;
  const customerId = `acme-combined-${scope}`;
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <KaitenProvider
        mode="authenticated"
        accessToken="tmp_combined"
        customerId={customerId}
        client={client}
        polling={{ enabled: false }}
      >
        {children}
      </KaitenProvider>
    );
  };
}

function row(slug: string, value: number, limit: number, extra: Record<string, unknown> = {}) {
  return {
    entitlementId: `ent-${slug}`,
    entitlementSlug: slug,
    licenseId: "lic-1",
    licenseSlug: "pro",
    value: { type: "number", value },
    limit: { type: "number", value: limit },
    limitCapExceededOveragePercent: 0,
    source: "license",
    ...extra,
  };
}

function grant(slug: string, name: string) {
  return {
    entitlementSlug: slug,
    entitlementName: name,
    entitlementType: "NUMBER",
    licenseSlug: "pro",
    value: { type: "number" as const, value: 100 },
    limitCapExceededOveragePercent: 0,
  };
}

/** `gpt` and `claude`, hard limits of 100, summed one for one into `ai-total`. */
function doubleWith(gpt: number, claude: number, options?: { delayMs?: number }) {
  const entitlements = normalizeResolvedEntitlements(
    [grant("gpt", "GPT credits"), grant("claude", "Claude credits")],
    [
      row("gpt", gpt, 100),
      row("claude", claude, 100),
      row("ai-total", gpt + claude, 200, {
        sources: [
          { entitlementSlug: "gpt", weight: "1", usage: gpt, limit: 100 },
          { entitlementSlug: "claude", weight: "1", usage: claude, limit: 100 },
        ],
      }),
    ] as unknown as EntitlementUsage[],
    {
      definitions: [
        {
          entitlementSlug: "ai-total",
          entitlementName: "AI credits",
          entitlementType: "NUMBER",
          entitlement: {
            slug: "ai-total",
            name: "AI credits",
            usageSource: "COMBINED_USAGE",
            entitlementGroups: [{ id: "grp-ai", name: "AI", slug: "ai" }],
          },
        },
      ],
    },
  );
  return createMockKaitenClient({
    snapshot: { ...demoSnapshot(), entitlements },
    ...options,
  });
}

describe("useEntitlementCheck on a combined entitlement", () => {
  test("is open while a source still takes usage, past the total's own limit or not", async () => {
    // gpt is spent, claude is not: the total is at 100% of its sum.
    const { result } = renderHook(() => useEntitlementCheck("ai-total", { min: 500 }), {
      wrapper: wrapperFor(doubleWith(100, 100 - 1)),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current).toMatchObject({
      allowed: true,
      current: 199,
      limit: 200,
      remaining: null,
      isUnlimited: false,
    });
    expect(result.current.entitlement).toMatchObject({ combined: true, status: "near_limit" });
  });

  test("closes once every source refuses usage", async () => {
    const { result } = renderHook(() => useEntitlementCheck("ai-total"), {
      wrapper: wrapperFor(doubleWith(100, 100)),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.allowed).toBe(false);
  });

  test("leaves a source's own check as it was", async () => {
    const { result } = renderHook(() => useEntitlementCheck("gpt"), {
      wrapper: wrapperFor(doubleWith(100, 0)),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current).toMatchObject({ allowed: false, remaining: 0 });
  });
});

describe("the usage rows", () => {
  test("useUsage carries what a combined entitlement sums", async () => {
    const { result } = renderHook(() => useUsage("ai-total"), {
      wrapper: wrapperFor(doubleWith(30, 20)),
    });

    await waitFor(() => expect(result.current.data).toBeTruthy());
    expect(result.current.data).toMatchObject({
      entitlementSlug: "ai-total",
      value: { type: "number", value: 50 },
      sources: [
        { entitlementSlug: "gpt", weight: "1", usage: 30, limit: 100 },
        { entitlementSlug: "claude", weight: "1", usage: 20, limit: 100 },
      ],
    });
  });

  test("useUsageGroup lists it under the group its definition names", async () => {
    const { result } = renderHook(() => useUsageGroup("ai"), {
      wrapper: wrapperFor(doubleWith(30, 20)),
    });

    await waitFor(() => expect(result.current.data?.length).toBeGreaterThan(0));
    expect(result.current.data?.map((each) => each.entitlementSlug)).toEqual(["ai-total"]);
  });
});

describe("useReportUsage", () => {
  test("does not move a combined entitlement's meter for a report the API refuses", async () => {
    const client = doubleWith(30, 20, { delayMs: 30 });
    const { result } = renderHook(
      () => ({ total: useUsage("ai-total"), report: useReportUsage() }),
      { wrapper: wrapperFor(client) },
    );
    await waitFor(() => expect(result.current.total.data).toBeTruthy());

    let refusal: unknown;
    let pending!: Promise<unknown>;
    act(() => {
      pending = result.current.report
        .mutateAsync({
          entitlementSlug: "ai-total",
          input: { behavior: "append", value: { type: "number", value: 10 } },
        })
        .catch((error: unknown) => {
          refusal = error;
        });
    });
    // While the report is in flight: no optimistic bump.
    expect(result.current.total.data?.value).toEqual({ type: "number", value: 50 });

    await act(async () => {
      await pending;
    });
    expect(refusal).toMatchObject({
      status: 422,
      code: "ReportEntitlementUsageMetric.EntitlementIsCombined",
    });
    expect(result.current.total.data?.value).toEqual({ type: "number", value: 50 });
  });

  test("a report to a source moves the combined total once the snapshot is read again", async () => {
    const client = doubleWith(30, 20);
    const { result } = renderHook(
      () => ({ total: useUsage("ai-total"), report: useReportUsage() }),
      { wrapper: wrapperFor(client) },
    );
    await waitFor(() => expect(result.current.total.data).toBeTruthy());

    await act(async () => {
      await result.current.report.mutateAsync({
        entitlementSlug: "gpt",
        input: { behavior: "append", value: { type: "number", value: 10 } },
      });
    });

    await waitFor(() =>
      expect(result.current.total.data?.value).toEqual({ type: "number", value: 60 }),
    );
  });
});
