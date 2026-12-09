// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// @vitest-environment jsdom
//
// The meters of an entitlement that counts per resource. Kaiten reads such an
// entitlement as its fullest resource's counter against the limit each resource
// has, so every meter draws that figure, and says beside it that it is one
// resource's, out of how many, and how many are at the limit: without it the
// figure passes for a total of the instance. Against the testing double, which
// keeps one counter per resource as the API does.

import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "vite-plus/test";
import type { LicensingSnapshot } from "@kaitencloud/client";
import { createMockKaitenClient, demoSnapshot } from "@kaitencloud/client/testing";
import { fr } from "@kaitencloud/react/locales";

import {
  BillingSummary,
  EntitlementStatusBar,
  LicenseUsage,
  Paywall,
  UsageMeters,
} from "../src/index.ts";
import { KaitenProvider } from "./support/styled-provider.tsx";

afterEach(cleanup);

/** `seats` (limit 25) counting per resource. */
function perResourceSnapshot(): LicensingSnapshot {
  const snapshot = demoSnapshot();
  return {
    ...snapshot,
    entitlements: snapshot.entitlements.map((each) =>
      each.slug === "seats" ? { ...each, limitScope: "RESOURCE" } : each,
    ),
  };
}

let customers = 0;

function Mounted({ children, locale }: { children: ReactNode; locale?: typeof fr }) {
  const client = createMockKaitenClient({
    snapshot: perResourceSnapshot(),
    resources: { seats: { "ws-1": 25, "ws-2": 4, "ws-3": 9 } },
  });
  return (
    <KaitenProvider
      mode="authenticated"
      accessToken="tmp_per_resource_meters"
      customerId={`acme-meters-${++customers}`}
      polling={{ enabled: false }}
      client={client}
      {...(locale ? { locale } : {})}
    >
      {children}
    </KaitenProvider>
  );
}

const NOTE = "Counted per resource: the fullest of 3, 1 at the limit";

test("LicenseUsage and UsageMeters say the figure is the fullest resource's", async () => {
  render(
    <Mounted>
      <LicenseUsage />
      <UsageMeters />
    </Mounted>,
  );

  await waitFor(() =>
    expect(document.querySelector('[data-slot="license-usage-resources"]')?.textContent).toBe(NOTE),
  );
  expect(document.querySelector('[data-slot="usage-meters-resources"]')?.textContent).toBe(NOTE);
  // The bar names it as well, for a reader who does not see the line.
  expect(screen.getByRole("progressbar", { name: `Seats: 25 / 25 (${NOTE})` })).toBeDefined();
  // An entitlement that counts per instance says nothing of the kind.
  expect(document.querySelectorAll('[data-slot="license-usage-resources"]')).toHaveLength(1);
});

test("EntitlementStatusBar and BillingSummary say it too, in the words of the locale", async () => {
  render(
    <Mounted locale={fr}>
      <EntitlementStatusBar />
      <BillingSummary />
    </Mounted>,
  );

  const note = "Compté par ressource : la plus remplie sur 3, 1 à la limite";
  await waitFor(() =>
    expect(
      document
        .querySelector('[data-slot="entitlement-status-bar-resources"]')
        ?.getAttribute("title"),
    ).toBe(note),
  );
  expect(document.querySelector('[data-slot="billing-summary-resources"]')?.textContent).toBe(note);
});

test("Paywall says it when it decides on the fullest resource, and not on a resource it is given", async () => {
  render(
    <Mounted>
      <div data-testid="whole">
        <Paywall entitlement="seats">
          <p>Whole</p>
        </Paywall>
      </div>
    </Mounted>,
  );

  // Beside the window the counter is measured in, on the line the compact wall lays out.
  await waitFor(() =>
    expect(document.querySelector(".ktn-paywall-usage-window")?.textContent).toContain(NOTE),
  );
  cleanup();

  render(
    <Mounted>
      <Paywall entitlement="seats" resourceKey="ws-1">
        <p>One</p>
      </Paywall>
    </Mounted>,
  );
  await waitFor(() => expect(screen.getByText("Limit reached")).toBeDefined());
  expect(document.body.textContent).not.toContain(NOTE);
});
