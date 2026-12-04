// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment jsdom
//
// An entitlement that counts per resource, through the hooks: `useUsage(slug,
// { resourceKey })` reads one resource's counter, `useReportUsage` reports on
// it, and the entitlement's own row says how many resources there are. Against
// the testing double, which keeps one counter per resource as the API does.

import type { ReactNode } from "react";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import type { KaitenClientLike } from "@kaitencloud/client";
import { createMockKaitenClient } from "@kaitencloud/client/testing";

import { KaitenProvider, useReportUsage, useUsage } from "../src/index.ts";

function wrapperFor(client: KaitenClientLike) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <KaitenProvider
        mode="authenticated"
        accessToken="tmp_resources"
        customerId="acme"
        client={client}
        polling={{ enabled: false }}
      >
        {children}
      </KaitenProvider>
    );
  };
}

const onResource = (resourceKey: string, value: number, behavior: "append" | "set" = "append") => ({
  entitlementSlug: "seats",
  input: { behavior, value: { type: "number" as const, value }, resourceKey },
});

// Each test reads its own resource: SWR's cache outlives a test, and a key read
// by an earlier one would be served from it.
afterEach(cleanup);

test("reads one resource's counter, and takes a report's answer as its new value", async () => {
  const client = createMockKaitenClient();
  const read = vi.spyOn(client, "getInstanceEntitlementResourceUsage");
  const { result } = renderHook(
    () => ({
      resource: useUsage("seats", { resourceKey: "ws-a" }),
      seats: useUsage("seats"),
      report: useReportUsage(),
    }),
    { wrapper: wrapperFor(client) },
  );

  // A resource nothing was reported for reads 0.
  await waitFor(() =>
    expect(result.current.resource.data?.value).toEqual({ type: "number", value: 0 }),
  );
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith("acme-production", "seats", "ws-a");

  await act(async () => {
    await result.current.report.mutateAsync(onResource("ws-a", 25, "set"));
  });

  // The answer is the resource's counter: no second read.
  expect(result.current.resource.data).toMatchObject({
    resourceKey: "ws-a",
    value: { type: "number", value: 25 },
  });
  expect(read).toHaveBeenCalledTimes(1);
  // The entitlement's own row, from the revalidated snapshot: its highest
  // counter, and how many resources there are and how many are at the limit.
  await waitFor(() =>
    expect(result.current.seats.data).toMatchObject({
      value: { type: "number", value: 25 },
      resources: { count: 1, atLimit: 1 },
    }),
  );
  expect(client.usageReports.at(-1)?.input.resourceKey).toBe("ws-a");
});

test("a replayed report reads the resource again rather than trusting the first report's counter", async () => {
  const double = createMockKaitenClient();
  const client: KaitenClientLike = {
    getCatalog: () => double.getCatalog(),
    getLicensingSnapshot: (...args) => double.getLicensingSnapshot(...args),
    reportUsage: async (...args) => ({
      ...(await double.reportUsage(...args)),
      idempotentReplayed: true,
    }),
    getInstanceEntitlementResourceUsage: vi.fn((...args: [string, string, string]) =>
      double.getInstanceEntitlementResourceUsage!(...args),
    ),
  };
  const { result } = renderHook(
    () => ({
      resource: useUsage("seats", { resourceKey: "ws-replayed" }),
      report: useReportUsage(),
    }),
    { wrapper: wrapperFor(client) },
  );
  await waitFor(() => expect(result.current.resource.data).toBeDefined());

  await act(async () => {
    await result.current.report.mutateAsync(onResource("ws-replayed", 3));
  });

  await waitFor(() => expect(client.getInstanceEntitlementResourceUsage).toHaveBeenCalledTimes(2));
});

test("says why, and sends nothing, when the client cannot read a resource", async () => {
  const double = createMockKaitenClient();
  const client: KaitenClientLike = {
    getCatalog: () => double.getCatalog(),
    getLicensingSnapshot: (...args) => double.getLicensingSnapshot(...args),
    reportUsage: (...args) => double.reportUsage(...args),
  };
  const { result } = renderHook(() => useUsage("seats", { resourceKey: "ws-unread" }), {
    wrapper: wrapperFor(client),
  });

  expect(result.current.error?.message).toMatch(/getInstanceEntitlementResourceUsage/);
  expect(result.current.isLoading).toBe(false);
  expect(result.current.data).toBeNull();
});
