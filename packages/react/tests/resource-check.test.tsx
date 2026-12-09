// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment jsdom
//
// Checking one resource of an entitlement that counts per resource: without a
// `resourceKey` the check reads the entitlement's own row, its highest
// counter, as Kaiten does; with one it reads that resource's counter against
// the same limit. Against the testing double, which keeps one counter per
// resource as the API does.

import type { ReactNode } from "react";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vite-plus/test";
import type { KaitenClientLike, LicensingSnapshot } from "@kaitencloud/client";
import { createMockKaitenClient, demoSnapshot } from "@kaitencloud/client/testing";

import {
  Gate,
  KaitenProvider,
  Show,
  useEntitlementCheck,
  usePaywallTrigger,
  useReportUsage,
} from "../src/index.ts";

// A customer per test: SWR's cache outlives a test, and a snapshot read by an
// earlier one would be served from it.
let customers = 0;

function wrapperFor(client: KaitenClientLike) {
  const customerId = `acme-${++customers}`;
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <KaitenProvider
        mode="authenticated"
        accessToken="tmp_resource_check"
        customerId={customerId}
        client={client}
        polling={{ enabled: false }}
      >
        {children}
      </KaitenProvider>
    );
  };
}

/** `seats` (limit 25) counting per resource, or per instance. */
function snapshotWith(limitScope: "RESOURCE" | "INSTANCE"): LicensingSnapshot {
  const snapshot = demoSnapshot();
  return {
    ...snapshot,
    entitlements: snapshot.entitlements.map((each) =>
      each.slug === "seats" ? { ...each, limitScope } : each,
    ),
  };
}

afterEach(cleanup);

test("reads the highest counter without a resourceKey, and the resource's own with one", async () => {
  const client = createMockKaitenClient({
    snapshot: snapshotWith("RESOURCE"),
    resources: { seats: { "full-1": 25, "room-1": 7 } },
  });
  const { result } = renderHook(
    () => ({
      whole: useEntitlementCheck("seats"),
      full: useEntitlementCheck("seats", { resourceKey: "full-1" }),
      room: useEntitlementCheck("seats", { resourceKey: "room-1" }),
      fresh: useEntitlementCheck("seats", { resourceKey: "fresh-1" }),
      needy: useEntitlementCheck("seats", { resourceKey: "room-1", min: 19 }),
    }),
    { wrapper: wrapperFor(client) },
  );

  await waitFor(() => expect(result.current.fresh.resourceKey).toBe("fresh-1"));
  await waitFor(() => expect(result.current.needy.resourceKey).toBe("room-1"));

  // One resource is full, so the entitlement's own row refuses every resource.
  expect(result.current.whole).toMatchObject({ allowed: false, current: 25, remaining: 0 });
  expect(result.current.whole.resourceKey).toBeUndefined();
  expect(result.current.full).toMatchObject({ allowed: false, current: 25, remaining: 0 });
  expect(result.current.room).toMatchObject({
    allowed: true,
    current: 7,
    limit: 25,
    remaining: 18,
    error: null,
  });
  expect(result.current.room.percentage).toBeCloseTo(28);
  // A resource nothing was reported for reads 0: the check before creating it.
  expect(result.current.fresh).toMatchObject({ allowed: true, current: 0, remaining: 25 });
  expect(result.current.needy).toMatchObject({ allowed: false, remaining: 18 });
});

test("a report on the resource moves its check with no read of its own", async () => {
  const client = createMockKaitenClient({
    snapshot: snapshotWith("RESOURCE"),
    resources: { seats: { "report-1": 24 } },
  });
  const read = vi.spyOn(client, "getInstanceEntitlementResourceUsage");
  const { result } = renderHook(
    () => ({
      check: useEntitlementCheck("seats", { resourceKey: "report-1" }),
      report: useReportUsage(),
    }),
    { wrapper: wrapperFor(client) },
  );
  await waitFor(() => expect(result.current.check).toMatchObject({ allowed: true, current: 24 }));

  await act(async () => {
    await result.current.report.mutateAsync({
      entitlementSlug: "seats",
      input: { behavior: "append", value: { type: "number", value: 1 }, resourceKey: "report-1" },
    });
  });

  expect(result.current.check).toMatchObject({ allowed: false, current: 25, remaining: 0 });
  expect(read).toHaveBeenCalledTimes(1);
});

test("waits for the resource's counter rather than answering for the highest one", async () => {
  const double = createMockKaitenClient({
    snapshot: snapshotWith("RESOURCE"),
    resources: { seats: { "wait-full": 25 } },
  });
  const client: KaitenClientLike = {
    getCatalog: () => double.getCatalog(),
    getLicensingSnapshot: (...args) => double.getLicensingSnapshot(...args),
    reportUsage: (...args) => double.reportUsage(...args),
    getInstanceEntitlementResourceUsage: () => new Promise(() => {}),
  };
  const { result } = renderHook(
    () => ({
      whole: useEntitlementCheck("seats"),
      check: useEntitlementCheck("seats", { resourceKey: "wait-1" }),
    }),
    { wrapper: wrapperFor(client) },
  );

  await waitFor(() => expect(result.current.whole.isLoading).toBe(false));
  expect(result.current.check).toMatchObject({ isLoading: true, allowed: false });
});

test("falls back to the entitlement's own row, and says why, when the resource cannot be read", async () => {
  const double = createMockKaitenClient({
    snapshot: snapshotWith("RESOURCE"),
    resources: { seats: { "unread-full": 25 } },
  });
  const client: KaitenClientLike = {
    getCatalog: () => double.getCatalog(),
    getLicensingSnapshot: (...args) => double.getLicensingSnapshot(...args),
    reportUsage: (...args) => double.reportUsage(...args),
  };
  const { result } = renderHook(() => useEntitlementCheck("seats", { resourceKey: "unread-1" }), {
    wrapper: wrapperFor(client),
  });

  await waitFor(() => expect(result.current.isLoading).toBe(false));
  expect(result.current).toMatchObject({ allowed: false, current: 25, remaining: 0 });
  expect(result.current.resourceKey).toBeUndefined();
  expect(result.current.error?.message).toMatch(/getInstanceEntitlementResourceUsage/);
});

test("on an entitlement that counts per instance, the API's refusal leaves the instance's counter deciding", async () => {
  const client = createMockKaitenClient({ snapshot: snapshotWith("INSTANCE") });
  const { result } = renderHook(() => useEntitlementCheck("seats", { resourceKey: "instance-1" }), {
    wrapper: wrapperFor(client),
  });

  await waitFor(() => expect(result.current.error).not.toBeNull());
  expect(result.current.error).toMatchObject({
    code: "GetEntitlementResourceUsage.NotPerResource",
  });
  expect(result.current.resourceKey).toBeUndefined();
  // demoSnapshot's seats: 21 of 25.
  expect(result.current).toMatchObject({ allowed: true, current: 21 });
});

test("Gate, Show and the paywall trigger decide on the resource they are given", async () => {
  const client = createMockKaitenClient({
    snapshot: snapshotWith("RESOURCE"),
    resources: { seats: { "gate-full": 25, "gate-room": 3 } },
  });
  const Wrapper = wrapperFor(client);
  const { result } = renderHook(
    () => ({
      room: usePaywallTrigger("seats", { resourceKey: "gate-room" }),
      full: usePaywallTrigger("seats", { resourceKey: "gate-full" }),
    }),
    { wrapper: Wrapper },
  );
  render(
    <Wrapper>
      <Gate entitlement="seats" resourceKey="gate-room">
        {(state) => <p>room {state.isLoading ? "loading" : state.blocked ? "blocked" : "open"}</p>}
      </Gate>
      <Gate entitlement="seats">
        {(state) => <p>whole {state.isLoading ? "loading" : (state.reason ?? "open")}</p>}
      </Gate>
      <Show when="entitled" entitlement="seats" resourceKey="gate-room" fallback={<p>hidden</p>}>
        <p>shown</p>
      </Show>
    </Wrapper>,
  );

  await waitFor(() => expect(screen.getByText("room open")).toBeTruthy());
  await waitFor(() => expect(screen.getByText("whole over_limit")).toBeTruthy());
  await waitFor(() => expect(screen.getByText("shown")).toBeTruthy());
  await waitFor(() => expect(result.current.full.reason).toBe("over_limit"));
  expect(result.current.room).toMatchObject({ shouldShow: false, current: 3, remaining: 22 });
});
