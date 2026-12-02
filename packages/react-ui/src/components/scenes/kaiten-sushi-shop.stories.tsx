// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import type { Meta, StoryObj } from "@storybook/react-vite";
import * as React from "react";
import { SWRConfig } from "swr";
import { action } from "storybook/actions";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";

import { KaitenProvider, useReportUsage } from "@kaitencloud/react";

import { anonymousCheckoutDecorator } from "../../../.storybook/anonymous-checkout-mock.tsx";
import {
  KaitenPublicStoryProvider,
  KaitenStoryProvider,
  STORYBOOK_API_BASE,
  useIsolatedSWRCache,
} from "../../../.storybook/kaiten-mock.tsx";
import {
  createReportingStoryClient,
  scenarioDemoRestaurant,
  scenarioNinjaOsaka,
  scenarioSakuraTokyo,
  sushiPlans,
  sushiSales,
  SUSHI_CONTACT_SALES_URL,
  type ReportedUsage,
} from "../../../.storybook/kaiten-sushi-shop.ts";
import { KaitenStyleRoot } from "../../style-root/kaiten-style-root.tsx";
import { AnonymousCheckoutFlow } from "../anonymous-checkout/anonymous-checkout-flow.tsx";
import { CustomerPortal, UsageMeters } from "../customer-portal/customer-portal.tsx";
import { Paywall } from "../paywall/paywall.tsx";
import { PricingTable } from "../pricing-table/pricing-table.tsx";
import { Button } from "../ui/button.tsx";

/**
 * Kaiten Sushi Shop sells restaurant software under three Licenses — Starter, Standard and
 * Premium — and four restaurants run on it. Each story here is one moment of that shop, drawn
 * with the numbers its documentation quotes: what a restaurant sees in its portal, the pricing
 * page, a wall over the menu editor, usage reported from the interface, and a visitor buying
 * Standard. The data is a fixture (`.storybook/kaiten-sushi-shop.ts`); no story reaches a network.
 */
const meta: Meta = {
  title: "Scenes/Kaiten Sushi Shop",
};

export default meta;

type Story = StoryObj<typeof meta>;

const SLOW = { timeout: 5_000 };

const sakura = scenarioSakuraTokyo();
const ninja = scenarioNinjaOsaka();
const plans = sushiPlans();

/**
 * Sakura Tokyo, on Premium v2 for `sakura-tokyo-prod`, opens its portal: the four default
 * sections in two columns. Menu Items 42 of 50, Monthly Orders 730 of 1,000 this month,
 * Delivery Drivers 8 of 10, Locations unlimited, Delivery Tracking included, the support tier
 * as a configuration, and no add-on.
 */
export const SakuraTokyoPortal: Story = {
  name: "Customer portal: Sakura Tokyo on Premium",
  decorators: [
    (Story) => (
      <KaitenStoryProvider scenario={sakura}>
        <Story />
      </KaitenStoryProvider>
    ),
  ],
  render: () => (
    <CustomerPortal
      layout="two-column"
      onUpgradeVersion={action("onUpgradeVersion")}
      onAddQuota={action("onAddQuota")}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findAllByText("Premium", {}, SLOW)).not.toHaveLength(0);
    await expect(canvas.getAllByText("Menu Items").length).toBeGreaterThan(0);
    await expect(canvas.getAllByText("Monthly Orders").length).toBeGreaterThan(0);
    // Locations, unlimited on Premium, folds into one line rather than a meter.
    await expect(canvas.getAllByText("1 unlimited feature").length).toBeGreaterThan(0);
    await expect(canvas.queryByText(/Failed to load/i)).not.toBeInTheDocument();
  },
};

/**
 * The public pricing page: one card per License the families serve. Starter is free, Standard
 * is 49.00 EUR a month — 490.00 EUR a year with the toggle — and Premium is sold on request,
 * its card leading to the sales page.
 */
export const PricingPage: Story = {
  name: "Pricing table: the three Licenses",
  decorators: [
    (Story) => (
      <KaitenPublicStoryProvider scenario={sakura}>
        <Story />
      </KaitenPublicStoryProvider>
    ),
  ],
  render: () => (
    <PricingTable
      plans={plans}
      numberOfColumns={3}
      highlightPlan="standard"
      showAnnualToggle
      showFeatureComparison={false}
      onSelectPlan={action("onSelectPlan")}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("€49.00", {}, SLOW)).toBeInTheDocument();
    await expect(canvas.getByRole("link", { name: "Contact us" })).toHaveAttribute(
      "href",
      SUSHI_CONTACT_SALES_URL,
    );
    await expect(canvasElement.querySelectorAll('[data-slot="card-title"]')).toHaveLength(3);
  },
};

/** The same page with the annual toggle on: Standard reads 490.00 EUR a year. */
export const PricingPageAnnual: Story = {
  ...PricingPage,
  name: "Pricing table: the three Licenses, billed yearly",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(await canvas.findByRole("radio", { name: /annual/i }, SLOW));
    await expect(await canvas.findByText("€490.00", {}, SLOW)).toBeInTheDocument();
  },
};

const DISHES = ["Salmon nigiri", "Tuna maki", "Ebi tempura", "Miso soup", "Matcha mochi"];

/** The host's menu editor, the feature the wall covers: the five dishes Ninja Osaka has published. */
function MenuEditor() {
  return (
    <div className="flex min-h-80 w-full max-w-[32rem] flex-col gap-3 rounded-lg border border-border p-4">
      <p className="text-sm font-medium">Menu editor</p>
      <ul className="flex flex-col gap-2">
        {DISHES.map((dish) => (
          <li className="rounded-md border border-border px-3 py-2 text-sm" key={dish}>
            {dish}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * What a host reads off the wall: the `data-*` attributes of the element that carries
 * `data-slot="paywall"`, as the page holds them now. They are read from the DOM and follow it, so
 * the panel shows the component's own markup, never a copy of it.
 */
function WallAttributes({ children }: { children: React.ReactNode }) {
  const scope = React.useRef<HTMLDivElement>(null);
  const [attributes, setAttributes] = React.useState<Array<[string, string]>>([]);

  React.useEffect(() => {
    const root = scope.current;
    if (!root) return;
    const read = () => {
      const wall = root.querySelector('[data-slot="paywall"]');
      setAttributes(
        wall
          ? [...wall.attributes]
              .filter((attribute) => attribute.name.startsWith("data-"))
              .map((attribute) => [attribute.name, attribute.value])
          : [],
      );
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { subtree: true, childList: true, attributes: true });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="flex w-full flex-wrap items-start gap-6">
      <div className="relative w-full max-w-xl" ref={scope}>
        {children}
      </div>
      <section
        aria-label="Attributes of the wall"
        className="w-full rounded-lg border border-border p-4"
        style={{ maxWidth: "20rem" }}
      >
        <p className="text-sm font-medium">The wall&apos;s element</p>
        <pre
          className="mt-3 overflow-x-auto rounded-md bg-muted p-3 text-xs"
          style={{ lineHeight: 1.625 }}
        >
          {attributes.length === 0
            ? "No wall is up."
            : `<div\n${attributes.map(([name, value]) => `  ${name}="${value}"`).join("\n")}\n>`}
        </pre>
      </section>
    </div>
  );
}

/**
 * Ninja Osaka, on Starter for `ninja-osaka-prod`, has published 5 of its 5 menu items. Starter's
 * grant tolerates no overage, so the soft wall is up over the menu editor: the meter at 100 %,
 * the reason `over_limit`, and the action to add quota, because `onUpgrade` is wired.
 */
export const NinjaOsakaPaywall: Story = {
  name: "Paywall: Ninja Osaka at its menu items limit",
  decorators: [
    (Story) => (
      <KaitenStoryProvider scenario={ninja}>
        <Story />
      </KaitenStoryProvider>
    ),
  ],
  render: () => (
    <WallAttributes>
      <Paywall
        entitlement="menu-items"
        threshold={0.8}
        mode="soft"
        onUpgrade={action("onUpgrade")}
        onDismiss={action("onDismiss")}
      >
        <MenuEditor />
      </Paywall>
    </WallAttributes>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await waitFor(
      () =>
        expect(canvasElement.querySelector('[data-slot="paywall"]')).toHaveAttribute(
          "data-reason",
          "over_limit",
        ),
      SLOW,
    );
    await expect(await canvas.findByText(/data-reason="over_limit"/, {}, SLOW)).toBeInTheDocument();
  },
};

/** The answers the stand-in server gave, newest last. */
function ReportLog({ reports }: { reports: ReportedUsage[] }) {
  return (
    <ol aria-label="Reports sent" className="flex flex-col gap-1 text-sm">
      {reports.length === 0 ? (
        <li className="text-muted-foreground">No report sent yet.</li>
      ) : (
        reports.map((report, index) => (
          <li key={index}>
            {report.entitlementSlug} = {report.value}:{" "}
            {report.accepted ? "accepted" : "refused, the meter rolls back"}
          </li>
        ))
      )}
    </ol>
  );
}

/** The values the scene reports, `set` as `menu-items` aggregates by its latest count. */
const REPORTED_VALUES = [8, 11, 12];

function ReportingScene({ reports }: { reports: ReportedUsage[] }) {
  const report = useReportUsage();

  return (
    <div className="flex w-full flex-wrap items-start gap-6">
      <div className="flex w-full max-w-md flex-col gap-4">
        <section
          aria-label="Report usage"
          className="flex flex-col gap-3 rounded-lg border border-border p-4"
        >
          <p className="text-sm font-medium">Report menu items</p>
          <div className="flex flex-wrap gap-2">
            {REPORTED_VALUES.map((value) => (
              <Button
                key={value}
                onClick={() =>
                  report.mutate({
                    entitlementSlug: "menu-items",
                    input: { value: { type: "number", value }, behavior: "set" },
                  })
                }
                size="sm"
                variant="outline"
              >
                Report {value}
              </Button>
            ))}
          </div>
          <ReportLog reports={reports} />
        </section>
        <UsageMeters />
      </div>
      <div className="relative w-full max-w-xl">
        <Paywall
          entitlement="menu-items"
          threshold={0.8}
          mode="soft"
          onUpgrade={action("onUpgrade")}
        >
          <MenuEditor />
        </Paywall>
      </div>
    </div>
  );
}

/**
 * Demo Restaurant, on Standard v1 for `demo-restaurant-prod`, has 6 of its 10 menu items, with
 * a 10 % allowance. Each button reports the new count. 8 moves the meter at once and raises the
 * `near_limit` wall at 80 %; 11 is accepted inside the allowance, the meter at 110 % and the wall
 * reading `over_limit`; 12 is refused by the server, and the meter rolls back to 110 %.
 */
function ReportingStory() {
  const [reports, setReports] = React.useState<ReportedUsage[]>([]);
  const client = React.useMemo(
    () =>
      createReportingStoryClient(scenarioDemoRestaurant(), {
        delayMs: 800,
        onReport: (entry) => setReports((previous) => [...previous, entry]),
      }),
    [],
  );
  const provider = useIsolatedSWRCache();
  const scenario = React.useMemo(() => scenarioDemoRestaurant(), []);

  return (
    <SWRConfig value={{ provider }}>
      <KaitenProvider
        mode="authenticated"
        apiUrl={STORYBOOK_API_BASE}
        accessToken="storybook-token"
        customerId={scenario.customer!.id}
        instanceId={scenario.instance.id}
        polling={{ enabled: false }}
        client={client}
      >
        <KaitenStyleRoot>
          <ReportingScene reports={reports} />
        </KaitenStyleRoot>
      </KaitenProvider>
    </SWRConfig>
  );
}

const wallReason = (canvasElement: HTMLElement) =>
  canvasElement.querySelector('[data-slot="paywall"]')?.getAttribute("data-reason") ?? null;

export const DemoRestaurantReportingUsage: Story = {
  name: "Reporting usage: Demo Restaurant's menu items",
  render: () => <ReportingStory />,
};

/** The same scene played through: 8, 11, then 12, refused. */
export const DemoRestaurantReportingUsagePlayed: Story = {
  name: "Reporting usage: Demo Restaurant, played through",
  render: () => <ReportingStory />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("No report sent yet.", {}, SLOW);
    await expect(wallReason(canvasElement)).toBeNull();

    await userEvent.click(canvas.getByRole("button", { name: "Report 8" }));
    await canvas.findByText(/menu-items = 8: accepted/, {}, SLOW);
    await waitFor(() => expect(wallReason(canvasElement)).toBe("near_limit"), SLOW);

    await userEvent.click(canvas.getByRole("button", { name: "Report 11" }));
    await canvas.findByText(/menu-items = 11: accepted/, {}, SLOW);
    await waitFor(() => expect(wallReason(canvasElement)).toBe("over_limit"), SLOW);

    await userEvent.click(canvas.getByRole("button", { name: "Report 12" }));
    await canvas.findByText(/menu-items = 12: refused/, {}, SLOW);
    await waitFor(() => expect(canvas.getAllByText("110%").length).toBeGreaterThan(0), SLOW);
  },
};

const standard = plans.find((plan) => plan.slug === "standard")!;

/** Module constants: a decorator builds the checkout double once, and a new one is a new checkout. */
const visitorBuysStandard = anonymousCheckoutDecorator({
  plans,
  sales: sushiSales(),
  visitor: "saves",
  payment: "paid",
  delayMs: 400,
});
const visitorBuysStandardPlayed = anonymousCheckoutDecorator({
  plans,
  sales: sushiSales(),
  visitor: "saves",
  payment: "paid",
});

/** The restaurant group that buys Standard in the scene. */
const CHECKOUT_EMAIL = "orders@izakaya-hanami.example";

/**
 * A visitor with no account buys Standard, by the month, from the pricing page. They give their
 * company and e-mail, pass the security check, review 49.00 EUR due today, save a payment method
 * on the provider's page, and end on the completed checkout.
 */
export const AnonymousCheckoutStandard: Story = {
  name: "Anonymous checkout: Standard, monthly",
  decorators: [visitorBuysStandard],
  render: () => (
    <div className="w-full max-w-xl">
      <AnonymousCheckoutFlow
        plan={standard}
        priceId="price-standard-monthly"
        collectCompany="optional"
        onStarted={fn()}
        onSubscribed={fn()}
      />
    </div>
  ),
};

/** The same checkout played through to its end. */
export const AnonymousCheckoutStandardPlayed: Story = {
  ...AnonymousCheckoutStandard,
  name: "Anonymous checkout: Standard, monthly, played through",
  decorators: [visitorBuysStandardPlayed],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await canvas.findByText("Security check passed.", {}, SLOW);
    await userEvent.type(await canvas.findByLabelText(/Company/), "Izakaya Hanami");
    await userEvent.type(canvas.getByLabelText("Email"), CHECKOUT_EMAIL);
    const go = canvas.getByRole("button", { name: "Continue" });
    await waitFor(() => expect(go).not.toHaveAttribute("aria-disabled"), SLOW);
    await userEvent.click(go);
    await expect(await canvas.findByText(`For ${CHECKOUT_EMAIL}`, {}, SLOW)).toBeInTheDocument();
    await expect(canvas.getAllByText(/€49\.00/).length).toBeGreaterThan(0);
    await userEvent.click(canvas.getByRole("button", { name: "Continue to payment" }));
    await expect(await canvas.findByText("You're subscribed", {}, SLOW)).toBeInTheDocument();
    await expect(
      canvas.getByText(`Your order is registered for ${CHECKOUT_EMAIL}.`),
    ).toBeInTheDocument();
  },
};
