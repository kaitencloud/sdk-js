// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// Kaiten Sushi Shop: the restaurant software the documentation uses as its one running example,
// as the stories need it. A vendor sells three Licenses to restaurants — Starter, Standard and
// Premium — that grant menu items, monthly orders, delivery drivers, locations, delivery tracking
// and a support tier; four restaurants run on them. Every figure here is one the documentation
// quotes, so a scene drawn from it reads the same numbers as the page it illustrates.

import {
  KaitenError,
  type BillingPrice,
  type EntitlementUsage,
  type KaitenCatalog,
  type KaitenClientLike,
  type License,
  type LicenseEntitlement,
  type LicensingSnapshot,
  type Plan,
  type PlanPrice,
  type ReportUsageInput,
} from "@kaitencloud/client";
import type { MockCheckoutPlan } from "@kaitencloud/client/testing";

import {
  baseCustomer,
  baseEntitlement,
  baseInstance,
  baseLicense,
  createStoryClient,
  type KaitenFetchMockScenario,
} from "./kaiten-mock.tsx";

/** What the vendor sells. Definitions only: the grants are per License, below. */
const DEFINITIONS = {
  "menu-items": {
    name: "Menu Items",
    type: "NUMBER",
    unit: ["menu item", "menu items"],
    group: "restaurant-operations",
  },
  "monthly-orders": {
    name: "Monthly Orders",
    type: "NUMBER",
    unit: ["order", "orders"],
    group: "restaurant-operations",
  },
  "delivery-drivers": {
    name: "Delivery Drivers",
    type: "NUMBER",
    unit: ["driver", "drivers"],
    group: "delivery",
  },
  locations: {
    name: "Locations",
    type: "NUMBER",
    unit: ["location", "locations"],
    group: "restaurant-operations",
  },
  "delivery-tracking": {
    name: "Delivery Tracking",
    type: "BOOLEAN",
    unit: null,
    group: "delivery",
  },
  "support-tier": {
    name: "Support Tier",
    type: "CONFIG",
    unit: null,
    group: "restaurant-operations",
  },
} as const;

export type SushiEntitlement = keyof typeof DEFINITIONS;

const ORDER = Object.keys(DEFINITIONS) as SushiEntitlement[];

const GROUPS = {
  "restaurant-operations": {
    id: "grp-ops",
    slug: "restaurant-operations",
    name: "Restaurant operations",
  },
  delivery: { id: "grp-delivery", slug: "delivery", name: "Delivery" },
} as const;

/** A number grant: its value (`-1` unlimited) and the allowance above it, in percent. */
type NumberGrant = readonly [value: number, allowancePercent: number];
type Grants = {
  "menu-items": NumberGrant;
  "monthly-orders": NumberGrant;
  "delivery-drivers": NumberGrant;
  locations: NumberGrant;
  "delivery-tracking": boolean;
  "support-tier": { tier: string; channels: string[]; responseSlaHours: number | null };
};

/** The three versions the families serve: Starter, Standard v1 and Premium v2. */
export type SushiLicense = "starter" | "standard" | "premium-v2";

const LICENSES: Record<
  SushiLicense,
  {
    name: string;
    version: string;
    versionName: string;
    type: License["type"];
    description: string;
    grants: Grants;
  }
> = {
  starter: {
    name: "Starter",
    version: "1",
    versionName: "Starter v1",
    type: "COMMUNITY",
    description: "Entry tier for single-location restaurants getting started.",
    grants: {
      "menu-items": [5, 0],
      "monthly-orders": [20, 0],
      "delivery-drivers": [2, 0],
      locations: [1, 0],
      "delivery-tracking": false,
      "support-tier": { tier: "community", channels: ["community-forum"], responseSlaHours: null },
    },
  },
  standard: {
    name: "Standard",
    version: "1",
    versionName: "Standard v1",
    type: "DEVELOPMENT",
    description: "Growing restaurants with delivery operations.",
    grants: {
      "menu-items": [10, 10],
      "monthly-orders": [100, 10],
      "delivery-drivers": [5, 10],
      locations: [3, 10],
      "delivery-tracking": false,
      "support-tier": { tier: "standard", channels: ["email"], responseSlaHours: 48 },
    },
  },
  "premium-v2": {
    name: "Premium",
    version: "2",
    versionName: "Premium v2",
    type: "PAID",
    description:
      "Multi-location restaurant groups with larger delivery fleets and fleet analytics.",
    grants: {
      "menu-items": [50, 20],
      "monthly-orders": [1000, 20],
      "delivery-drivers": [10, 20],
      locations: [-1, -1],
      "delivery-tracking": true,
      "support-tier": { tier: "priority", channels: ["email", "slack"], responseSlaHours: 4 },
    },
  },
};

const FAMILY: Record<SushiLicense, string> = {
  starter: "fam-starter",
  standard: "fam-standard",
  "premium-v2": "fam-premium",
};

/** Where the Premium card sends a restaurant: Premium is sold on request. */
export const SUSHI_CONTACT_SALES_URL = "https://kaiten-sushi.example/contact-sales";

function sushiLicense(slug: SushiLicense): License {
  const license = LICENSES[slug];
  return baseLicense({
    id: `lic-${slug}`,
    slug,
    name: license.name,
    description: license.description,
    type: license.type,
    version: license.version,
    versionName: license.versionName,
    familyId: FAMILY[slug],
    isDefault: true,
  });
}

function grantValue(grants: Grants, slug: SushiEntitlement): LicenseEntitlement["value"] {
  const grant = grants[slug];
  if (slug === "delivery-tracking") return { type: "boolean", value: grant as boolean };
  if (slug === "support-tier") {
    const config = grant as Grants["support-tier"];
    return {
      type: "object",
      value: {
        tier: config.tier,
        channels: config.channels,
        response_sla_hours: config.responseSlaHours,
      },
    } as LicenseEntitlement["value"];
  }
  return { type: "number", value: (grant as NumberGrant)[0] };
}

/** The grant rows of a License, with the definitions the portal reads names and units from. */
function sushiEntitlements(license: License): LicenseEntitlement[] {
  const { grants } = LICENSES[license.slug as SushiLicense];
  return ORDER.map((slug, index) => {
    const definition = DEFINITIONS[slug];
    const grant = grants[slug];
    return {
      ...baseEntitlement(license, {
        entitlementName: definition.name,
        entitlementSlug: slug,
        entitlementType: definition.type,
        value: grantValue(grants, slug),
      }),
      ...(Array.isArray(grant) ? { limitCapExceededOveragePercent: grant[1] } : {}),
      entitlement: {
        slug,
        name: definition.name,
        userFacing: true,
        displayOrder: index + 1,
        entitlementGroups: [GROUPS[definition.group]],
        ...(definition.unit
          ? { unitSingular: definition.unit[0], unitPlural: definition.unit[1] }
          : {}),
      },
    };
  });
}

const EUR = "EUR";

/** A default flat fee, charged at the start of each period, as the catalogue serves it. */
const flatFee = (id: string, amount: number, interval: "month" | "year"): BillingPrice => ({
  id,
  amount,
  unitAmountDecimal: `${amount}`,
  currencyCode: EUR,
  interval,
  label: interval === "month" ? "Monthly" : "Annual",
  billingModel: "FLAT_FEE",
  billingTiming: "ADVANCE",
  displayOrder: interval === "month" ? 0 : 1,
  isDefault: true,
});

const STARTER_PRICES = [flatFee("price-starter-monthly", 0, "month")];
const STANDARD_PRICES = [
  flatFee("price-standard-monthly", 4900, "month"),
  flatFee("price-standard-annual", 49000, "year"),
];

/** The same fee as a card's headline price, the shape `prices` takes. */
const headline = ({
  id,
  amount,
  unitAmountDecimal,
  currencyCode,
  interval,
}: BillingPrice): PlanPrice => ({
  id,
  amount: amount!,
  unitAmountDecimal,
  currencyCode,
  interval,
  billingModel: "FLAT_FEE",
  isDefault: true,
});

/** What the checkout double sells: Starter for nothing, Standard by the month or by the year. */
export function sushiSales(): MockCheckoutPlan[] {
  const sale = (licenseSlug: string, price: BillingPrice): MockCheckoutPlan => ({
    licenseSlug,
    priceId: price.id,
    billingPeriod: price.interval === "year" ? "ANNUAL" : "MONTHLY",
    currencyCode: EUR,
    amount: price.amount!,
  });
  return [
    ...STARTER_PRICES.map((price) => sale("starter", price)),
    ...STANDARD_PRICES.map((price) => sale("standard", price)),
  ];
}

/** The entitlements of a License as a pricing card lists them. */
function planEntitlements(slug: SushiLicense): NonNullable<Plan["entitlements"]> {
  const { grants } = LICENSES[slug];
  return ORDER.map((entitlement, index) => {
    const definition = DEFINITIONS[entitlement];
    const value = grantValue(grants, entitlement);
    const grant = grants[entitlement];
    return {
      slug: entitlement,
      name: definition.name,
      type: definition.type,
      value: value as NonNullable<Plan["entitlements"]>[number]["value"],
      ...(Array.isArray(grant)
        ? { unlimited: grant[0] === -1, limitCapExceededOveragePercent: grant[1] }
        : {}),
      category: GROUPS[definition.group].name,
      displayOrder: index + 1,
      userFacing: true,
      ...(definition.unit
        ? { unitSingular: definition.unit[0], unitPlural: definition.unit[1] }
        : {}),
    };
  });
}

/**
 * Kaiten Sushi Shop's public catalogue: one version per family, its default. Starter is free,
 * Standard is 49.00 EUR a month or 490.00 EUR a year, and Premium is sold on request, so its card
 * leads to the sales page.
 */
export function sushiPlans(): Plan[] {
  return [
    {
      id: "lic-starter",
      slug: "starter",
      name: "Starter",
      description: LICENSES.starter.description,
      currencyCode: EUR,
      pricingType: "FREE",
      selfServe: true,
      prices: STARTER_PRICES.map(headline),
      billingPrices: STARTER_PRICES,
      entitlements: planEntitlements("starter"),
    },
    {
      id: "lic-standard",
      slug: "standard",
      name: "Standard",
      description: LICENSES.standard.description,
      currencyCode: EUR,
      pricingType: "PAID",
      selfServe: true,
      prices: STANDARD_PRICES.map(headline),
      billingPrices: STANDARD_PRICES,
      entitlements: planEntitlements("standard"),
    },
    {
      id: "lic-premium-v2",
      slug: "premium-v2",
      name: "Premium",
      description: LICENSES["premium-v2"].description,
      currencyCode: EUR,
      pricingType: "CUSTOM",
      selfServe: false,
      selfServeCtaUrl: SUSHI_CONTACT_SALES_URL,
      entitlements: planEntitlements("premium-v2"),
    },
  ];
}

/** The calendar month a monthly quota is counted in, as the API states its window. */
function currentCalendarMonth(): [start: string, end: string] {
  const now = new Date();
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return [start.toISOString(), end.toISOString()];
}

/** The restaurants of the cast, each on one instance. */
const RESTAURANTS = {
  "sakura-tokyo": {
    name: "Sakura Tokyo",
    instance: "sakura-tokyo-prod",
    instanceName: "Sakura Tokyo Production",
    license: "premium-v2",
  },
  "ninja-osaka": {
    name: "Ninja Osaka",
    instance: "ninja-osaka-prod",
    instanceName: "Ninja Osaka Production",
    license: "starter",
  },
  "demo-restaurant": {
    name: "Demo Restaurant",
    instance: "demo-restaurant-prod",
    instanceName: "Demo Restaurant Production",
    license: "standard",
  },
} as const satisfies Record<
  string,
  { name: string; instance: string; instanceName: string; license: SushiLicense }
>;

type Restaurant = keyof typeof RESTAURANTS;

/** What each restaurant has used: the numbers the documentation quotes. */
const USAGE: Record<
  Restaurant,
  Record<"menu-items" | "monthly-orders" | "delivery-drivers" | "locations", number>
> = {
  "sakura-tokyo": { "menu-items": 42, "monthly-orders": 730, "delivery-drivers": 8, locations: 3 },
  "ninja-osaka": { "menu-items": 5, "monthly-orders": 18, "delivery-drivers": 1, locations: 1 },
  "demo-restaurant": { "menu-items": 6, "monthly-orders": 41, "delivery-drivers": 2, locations: 2 },
};

function scenarioOf(
  restaurant: Restaurant,
  usage: Partial<Record<keyof (typeof USAGE)[Restaurant], number>> = {},
): KaitenFetchMockScenario {
  const cast = RESTAURANTS[restaurant];
  const license = sushiLicense(cast.license);
  const customer = baseCustomer({ id: `cust-${restaurant}`, slug: restaurant, name: cast.name });
  const instance = baseInstance({
    id: `inst-${cast.instance}`,
    slug: cast.instance,
    name: cast.instanceName,
    description: `Production environment for ${cast.name}.`,
    customerId: customer.id,
    customerSlug: customer.slug,
    licenseId: license.id,
    licenseSlug: license.slug,
  });
  const used = { ...USAGE[restaurant], ...usage };
  const month = currentCalendarMonth();
  const usageRows: EntitlementUsage[] = (Object.keys(used) as (keyof typeof used)[]).map(
    (slug) => ({
      entitlementId: `ent-${slug}`,
      entitlementSlug: slug,
      licenseId: license.id,
      licenseSlug: license.slug,
      value: { type: "number", value: used[slug] },
      // Monthly Orders resets each calendar month; the other quotas count for all time.
      ...(slug === "monthly-orders"
        ? { currentPeriodStart: month[0], currentPeriodEnd: month[1] }
        : {}),
    }),
  );

  return {
    customer,
    instance,
    license,
    entitlements: sushiEntitlements(license),
    usageRows,
    plans: sushiPlans(),
    addOns: [],
    credits: [],
    flags: [],
  };
}

/** Sakura Tokyo on `sakura-tokyo-prod`, Premium v2: 42 of 50 menu items, 730 of 1,000 orders this month. */
export function scenarioSakuraTokyo(): KaitenFetchMockScenario {
  return scenarioOf("sakura-tokyo");
}

/** Ninja Osaka on `ninja-osaka-prod`, Starter: 5 of 5 menu items, a hard limit, so the fifth closes the door. */
export function scenarioNinjaOsaka(): KaitenFetchMockScenario {
  return scenarioOf("ninja-osaka");
}

/** Demo Restaurant on `demo-restaurant-prod`, Standard v1 with its 10 % allowance: 6 of 10 menu items. */
export function scenarioDemoRestaurant(): KaitenFetchMockScenario {
  return scenarioOf("demo-restaurant");
}

/** What the stand-in server answered a usage report: the value, and whether it was counted. */
export interface ReportedUsage {
  entitlementSlug: string;
  value: number;
  accepted: boolean;
}

/**
 * A client whose server keeps the usage it is told, as Kaiten does: a `set` report replaces the
 * counter, an `append` adds to it, and a report that would take usage past the most the grant
 * lets through — the value plus its allowance — is refused with a 409, leaving the counter as it
 * was. Each answer takes `delayMs`, so the meter's optimistic move and a rollback stay visible.
 */
export function createReportingStoryClient(
  scenario: KaitenFetchMockScenario,
  options: { delayMs?: number; onReport?: (report: ReportedUsage) => void } = {},
): KaitenClientLike {
  let usageRows = scenario.usageRows.map((row) => ({ ...row }));
  const current = () => createStoryClient({ ...scenario, usageRows });
  const wait = () => new Promise((resolve) => setTimeout(resolve, options.delayMs ?? 0));

  return {
    async getCatalog(): Promise<KaitenCatalog> {
      return current().getCatalog();
    },
    async getLicensingSnapshot(): Promise<LicensingSnapshot> {
      return current().getLicensingSnapshot(scenario.customer?.id ?? "", scenario.instance.id);
    },
    async reportUsage(
      _instanceSlug: string,
      entitlementSlug: string,
      input: ReportUsageInput,
    ): Promise<EntitlementUsage> {
      await wait();
      const row = usageRows.find((entry) => entry.entitlementSlug === entitlementSlug);
      const grant = scenario.entitlements.find(
        (entry) => entry.entitlementSlug === entitlementSlug,
      );
      if (!row || !grant || grant.value.type !== "number" || row.value.type !== "number") {
        throw new KaitenError({ title: "Not Found", status: 404, detail: entitlementSlug });
      }
      const previous = row.value.value;
      const next = input.behavior === "set" ? input.value.value : previous + input.value.value;
      const limit = grant.value.value;
      const allowance = grant.limitCapExceededOveragePercent ?? 0;
      const ceiling =
        limit === -1 ? Infinity : Math.floor(limit * (1 + Math.max(allowance, 0) / 100));
      if (next > ceiling) {
        options.onReport?.({ entitlementSlug, value: next, accepted: false });
        throw new KaitenError({
          title: "Conflict",
          status: 409,
          detail: `${entitlementSlug} would reach ${next}, above the ${ceiling} the grant lets through`,
        });
      }
      const updated = { ...row, value: { type: "number" as const, value: next } };
      usageRows = usageRows.map((entry) => (entry === row ? updated : entry));
      options.onReport?.({ entitlementSlug, value: next, accepted: true });
      return updated;
    },
  };
}
