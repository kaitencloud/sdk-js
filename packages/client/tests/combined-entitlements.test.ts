// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, test, vi } from "vite-plus/test";

import { KaitenClient, KaitenError, normalizeResolvedEntitlements } from "../src/index.ts";
import type { EntitlementUsage, LicenseEntitlementRow } from "../src/index.ts";
import { gqlgenValidationRefusal } from "./support/gqlgen.ts";
import { assertGraphqlResponseConforms } from "./support/graphql-conformance.ts";

// A combined entitlement is the weighted sum of other entitlements, its sources,
// computed by Kaiten when it is read. Nobody is granted it, nobody reports to it,
// and nothing is enforced on it: a usage row is all an instance has of it.

type FetchMock = ReturnType<
  typeof vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>
>;

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": status < 400 ? "application/json" : "application/problem+json",
    },
  });

const pathOf = (request: Request) => decodeURIComponent(new URL(request.url).pathname);
const queryOf = (text: string) => (JSON.parse(text) as { query: string }).query;

/** A recording fetch that answers every request with `reply(request)`. */
function server(reply: (request: Request, text: string) => Response | Promise<Response>) {
  const requests: { request: Request; text: string }[] = [];
  const degraded = vi.fn();
  const fetch: FetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const text = await request.clone().text();
    requests.push({ request, text });
    return reply(request, text);
  });
  const client = new KaitenClient({
    apiUrl: "https://api.test",
    authScheme: "none",
    fetch,
    timeoutMs: 0,
    onDegraded: degraded,
  });
  return { client, requests, degraded };
}

function definition(slug: string, name: string, extra: Record<string, unknown> = {}) {
  return {
    id: `ent-${slug}`,
    name,
    slug,
    description: null,
    type: "NUMBER",
    icon: null,
    unitSingular: "credit",
    unitPlural: "credits",
    saleUnitSingular: null,
    saleUnitPlural: null,
    saleUnitFactor: null,
    userFacing: true,
    displayOrder: null,
    entitlementGroups: [],
    ...extra,
  };
}

function grant(slug: string, name: string, value: number, overagePercent: number) {
  return {
    entitlementSlug: slug,
    entitlementName: name,
    entitlementType: "NUMBER",
    licenseId: "lic-1",
    licenseSlug: "pro",
    value: { type: "number", value },
    unlimited: false,
    limitCapExceededOveragePercent: overagePercent,
    entitlement: definition(slug, name),
  };
}

function usageRow(
  slug: string,
  value: number,
  limit: number,
  overagePercent: number,
  extra: Record<string, unknown> = {},
) {
  return {
    entitlementId: `ent-${slug}`,
    entitlementSlug: slug,
    licenseId: "lic-1",
    licenseSlug: "pro",
    value: { type: "number", value },
    limit: { type: "number", value: limit },
    limitCapExceededOveragePercent: overagePercent,
    source: "license",
    provenance: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
    ...extra,
  };
}

/** Two AI model counters, each with a 20% allowance, summed one for one into `ai-total`. */
function aiUsage(gpt: number, claude: number, overagePercent = 20) {
  return [
    usageRow("gpt", gpt, 100, overagePercent),
    usageRow("claude", claude, 100, overagePercent),
    usageRow("ai-total", gpt + claude, 200, 0, {
      sources: [
        { entitlementSlug: "gpt", weight: "1", usage: gpt, limit: 100 },
        { entitlementSlug: "claude", weight: "1", usage: claude, limit: 100 },
      ],
    }),
  ];
}

const AI_TOTAL = definition("ai-total", "AI credits, all models", {
  unitSingular: "AI credit",
  unitPlural: "AI credits",
  userFacing: false,
  displayOrder: 5,
  usageSource: "COMBINED_USAGE",
  limitScope: "INSTANCE",
  sources: [
    { entitlementSlug: "gpt", weight: "1" },
    { entitlementSlug: "claude", weight: "1" },
  ],
  entitlementGroups: [{ id: "grp-ai", name: "AI", slug: "ai" }],
});

function snapshotData(usage: unknown[], overagePercent = 20) {
  return {
    licenses: {
      items: [
        {
          id: "lic-1",
          name: "Pro",
          slug: "pro",
          description: null,
          type: "PAID",
          version: "1",
          versionName: null,
          isDefault: true,
          lifecycleState: "PUBLISHED",
          family: { id: "fam-1" },
          entitlements: [
            grant("gpt", "GPT credits", 100, overagePercent),
            grant("claude", "Claude credits", 100, overagePercent),
          ],
        },
      ],
      hasMore: false,
      nextCursor: null,
    },
    customer: {
      id: "cust-uuid",
      slug: "acme",
      name: "Acme",
      externalCustomerId: null,
      createdBy: { id: "u1", name: "u" },
      createdAt: "2026-01-01T00:00:00Z",
      updatedBy: { id: "u1", name: "u" },
      updatedAt: "2026-01-01T00:00:00Z",
      instances: [
        {
          id: "inst-1",
          slug: "acme-prod",
          name: "Acme prod",
          description: null,
          customerId: "cust-uuid",
          customerSlug: "acme",
          licenseId: "lic-1",
          licenseSlug: "pro",
          deploymentZoneId: null,
          startLicenseDate: "2026-01-01T00:00:00Z",
          endLicenseDate: "2027-01-01T00:00:00Z",
          metadata: {},
          createdBy: { id: "u1", name: "u" },
          createdAt: "2026-01-01T00:00:00Z",
          updatedBy: { id: "u1", name: "u" },
          updatedAt: "2026-01-01T00:00:00Z",
          entitlementUsage: usage,
        },
      ],
    },
  };
}

interface GraphqlServerOptions {
  usage?: unknown[];
  overagePercent?: number;
  /** A Kaiten that predates combined entitlements: no `sources`, `usageSource` or `limitScope`. */
  older?: boolean;
  /** The organization's definitions, over as many pages as given. */
  definitionPages?: unknown[][];
}

/** Kaiten's GraphQL endpoint, with `GET /entitlements/{slug}` behind it. */
function graphqlServer(options: GraphqlServerOptions = {}) {
  const usage = options.usage ?? aiUsage(110, 100);
  const pages = options.definitionPages ?? [[definition("gpt", "GPT credits"), AI_TOTAL]];
  return server((request, text) => {
    const path = pathOf(request);
    if (path.startsWith("/entitlements/")) {
      return json({ ...AI_TOTAL, slug: path.slice("/entitlements/".length) });
    }
    expect(path).toBe("/graphql");
    const query = queryOf(text);
    if (query.includes("query EntitlementDefinitions")) {
      if (options.older) {
        return gqlgenValidationRefusal('Cannot query field "usageSource" on type "Entitlement".');
      }
      const { cursor } = (JSON.parse(text) as { variables?: { cursor?: string } }).variables ?? {};
      const index = cursor ? Number(cursor) : 0;
      const data = {
        entitlements: {
          items: pages[index],
          hasMore: index + 1 < pages.length,
          nextCursor: index + 1 < pages.length ? String(index + 1) : null,
        },
      };
      assertGraphqlResponseConforms(data);
      return json({ data });
    }
    const data = snapshotData(usage, options.overagePercent);
    assertGraphqlResponseConforms(data);
    return json({ data });
  });
}

const combinedOf = <T extends { slug: string }>(entitlements: T[]) =>
  entitlements.find((entitlement) => entitlement.slug === "ai-total");

describe("the snapshot reads a combined entitlement's definition", () => {
  test("names and presents it after its definition, which no licence carries", async () => {
    const { client, requests } = graphqlServer();

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    expect(requests.map(({ text }) => queryOf(text).match(/query (\w+)/)?.[1])).toEqual([
      "LicensingSnapshot",
      "EntitlementDefinitions",
    ]);
    expect(combinedOf(snapshot.entitlements)).toMatchObject({
      slug: "ai-total",
      name: "AI credits, all models",
      type: "NUMBER",
      unitSingular: "AI credit",
      unitPlural: "AI credits",
      userFacing: false,
      displayOrder: 5,
      category: "AI",
      tags: ["ai"],
      usageSource: "COMBINED_USAGE",
      limitScope: "INSTANCE",
      combined: true,
    });
  });

  test("asks for no definition when every entitlement is a licence's grant", async () => {
    const { client, requests } = graphqlServer({
      usage: [usageRow("gpt", 10, 100, 20), usageRow("claude", 10, 100, 20)],
    });

    await client.getLicensingSnapshot("acme", "acme-prod");

    expect(requests).toHaveLength(1);
  });

  test("follows the definitions' cursor until it has found the entitlement", async () => {
    const { client, requests } = graphqlServer({
      definitionPages: [[definition("gpt", "GPT credits")], [AI_TOTAL]],
    });

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    expect(requests).toHaveLength(3);
    expect(combinedOf(snapshot.entitlements)?.name).toBe("AI credits, all models");
  });

  test("reads it over REST from a Kaiten that refuses the definitions' document", async () => {
    const { client, requests, degraded } = graphqlServer({
      older: true,
      usage: aiUsage(110, 100),
    });

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    expect(requests.map(({ request }) => pathOf(request))).toContain("/entitlements/ai-total");
    expect(combinedOf(snapshot.entitlements)).toMatchObject({
      name: "AI credits, all models",
      userFacing: false,
    });
    expect(degraded).not.toHaveBeenCalled();
  });

  test("keeps the slug, and says so, when no definition can be read", async () => {
    const { client, degraded } = server((request, text) => {
      const path = pathOf(request);
      if (path === "/graphql" && queryOf(text).includes("query LicensingSnapshot")) {
        return json({ data: snapshotData(aiUsage(10, 10)) });
      }
      return json({ title: "Unavailable", status: 503 }, 503);
    });

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    // The GraphQL usage row does not carry the sources: without its definition, nothing says
    // the entitlement is combined, and it reads as it did before.
    expect(combinedOf(snapshot.entitlements)).toMatchObject({ name: "ai-total" });
    expect(degraded).toHaveBeenCalledWith(
      expect.objectContaining({ operation: "getLicensingSnapshot.definitions" }),
    );
  });
});

describe("the REST snapshot", () => {
  test("reads the definition over REST and carries the sources the usage read sends", async () => {
    const instance = snapshotData([]).customer.instances[0]!;
    const { client, requests } = server((request) => {
      const path = pathOf(request);
      if (path === "/graphql") return json({ errors: [{ message: "unknown field" }] });
      if (path === "/customers/acme") return json({ id: "cust-uuid", slug: "acme", name: "Acme" });
      if (path === "/instances/acme-prod")
        return json({ ...instance, entitlementUsage: undefined });
      if (path === "/licenses") {
        return json([{ id: "lic-1", slug: "pro", name: "Pro", lifecycleState: "PUBLISHED" }]);
      }
      if (path === "/licenses/pro/entitlements") {
        return json(
          [grant("gpt", "GPT credits", 100, 20), grant("claude", "Claude credits", 100, 20)].map(
            ({ entitlement: _definition, unlimited: _unlimited, ...row }) => row,
          ),
        );
      }
      if (path === "/instances/acme-prod/entitlements/usage") return json(aiUsage(110, 100));
      if (path === "/entitlements/ai-total") return json(AI_TOTAL);
      return json({ title: "Not found", status: 404 }, 404);
    });

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    expect(requests.map(({ request }) => pathOf(request))).toContain("/entitlements/ai-total");
    expect(combinedOf(snapshot.entitlements)).toMatchObject({
      name: "AI credits, all models",
      userFacing: false,
      usageSource: "COMBINED_USAGE",
      combined: true,
      sources: [
        { entitlementSlug: "gpt", weight: "1", usage: 110, limit: 100 },
        { entitlementSlug: "claude", weight: "1", usage: 100, limit: 100 },
      ],
      maximumAllowedUsage: null,
      status: "near_limit",
    });
  });
});

describe("the snapshot carries what a combined entitlement sums", () => {
  test("its sources, named by its definition, each with its own usage and limit before its weight", async () => {
    const { client } = graphqlServer();

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    expect(combinedOf(snapshot.entitlements)?.sources).toEqual([
      { entitlementSlug: "gpt", weight: "1", usage: 110, limit: 100 },
      { entitlementSlug: "claude", weight: "1", usage: 100, limit: 100 },
    ]);
    const gpt = snapshot.entitlements.find((entitlement) => entitlement.slug === "gpt");
    expect(gpt).not.toHaveProperty("combined");
    expect(gpt).not.toHaveProperty("sources");
  });

  test("the snapshot's usage rows do not select them: the definitions read does", async () => {
    const { client, requests } = graphqlServer();

    await client.getLicensingSnapshot("acme", "acme-prod");

    // Under every instance's usage rows they would take the snapshot past the API's
    // complexity limit, and the whole document would be refused.
    expect(queryOf(requests[0]!.text)).not.toMatch(/\bsources\b/);
    expect(queryOf(requests[1]!.text)).toMatch(/sources\s*\{\s*entitlementSlug\s*weight\s*\}/);
  });
});

describe("a combined entitlement is no ceiling", () => {
  test("both sources inside their allowance: near the limit, not over it", async () => {
    const { client } = graphqlServer({ usage: aiUsage(110, 100) });

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    // Measured as a quota, 210 of a 200 total with no allowance read over_limit,
    // while each source still accepts reports up to 120.
    expect(combinedOf(snapshot.entitlements)).toMatchObject({
      currentValue: { type: "number", value: 210 },
      limitValue: { type: "number", value: 200 },
      maximumAllowedUsage: null,
      remaining: null,
      percentageUsed: 105,
      status: "near_limit",
    });
  });

  test("over the limit once every source refuses usage", async () => {
    const { client } = graphqlServer({ usage: aiUsage(120, 120) });

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    expect(combinedOf(snapshot.entitlements)?.status).toBe("over_limit");
  });

  test("near the limit as soon as one source refuses usage, whatever the total says", async () => {
    const { client } = graphqlServer({ usage: aiUsage(100, 0, 0), overagePercent: 0 });

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    expect(snapshot.entitlements.find((entitlement) => entitlement.slug === "gpt")?.status).toBe(
      "over_limit",
    );
    expect(combinedOf(snapshot.entitlements)).toMatchObject({
      percentageUsed: 50,
      status: "near_limit",
    });
  });

  test("enabled while its sources are comfortable", async () => {
    const { client } = graphqlServer({ usage: aiUsage(10, 20) });

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    expect(combinedOf(snapshot.entitlements)?.status).toBe("enabled");
  });
});

describe("normalizeResolvedEntitlements", () => {
  const grants: LicenseEntitlementRow[] = [
    {
      entitlementSlug: "gpt",
      entitlementName: "GPT credits",
      entitlementType: "NUMBER",
      licenseSlug: "pro",
      value: { type: "number", value: 100 },
      limitCapExceededOveragePercent: 0,
    },
  ];

  test("reads a source it lacks off the row's own figures, as a hard limit", () => {
    const rows = [
      usageRow("gpt", 10, 100, 0),
      usageRow("ai-total", 110, 200, 0, {
        sources: [
          { entitlementSlug: "gpt", weight: "1", usage: 10, limit: 100 },
          { entitlementSlug: "claude", weight: "1", usage: 100, limit: 100 },
        ],
      }),
    ] as unknown as EntitlementUsage[];

    const [combined] = normalizeResolvedEntitlements(grants, rows).filter(
      (entitlement) => entitlement.combined,
    );

    expect(combined?.status).toBe("near_limit");
  });

  test("marks a definition that says COMBINED_USAGE combined, though its row lacks the sources", () => {
    const rows = [usageRow("ai-total", 10, 200, 0)] as unknown as EntitlementUsage[];

    const resolved = normalizeResolvedEntitlements(grants, rows, {
      definitions: [
        {
          entitlementSlug: "ai-total",
          entitlementName: "AI credits",
          entitlementType: "NUMBER",
          entitlement: { slug: "ai-total", name: "AI credits", usageSource: "COMBINED_USAGE" },
        },
      ],
    });

    expect(combinedOf(resolved)).toMatchObject({
      combined: true,
      usageSource: "COMBINED_USAGE",
      maximumAllowedUsage: null,
      status: "enabled",
    });
    expect(combinedOf(resolved)).not.toHaveProperty("sources");
  });

  test("takes the figures of the sources its definition names from those resolved beside it", () => {
    const rows = [
      usageRow("gpt", 30, 150, 0),
      usageRow("ai-total", 15, 75, 0),
    ] as unknown as EntitlementUsage[];

    const resolved = normalizeResolvedEntitlements(grants, rows, {
      definitions: [
        {
          entitlementSlug: "ai-total",
          entitlementName: "AI credits",
          entitlementType: "NUMBER",
          entitlement: {
            slug: "ai-total",
            name: "AI credits",
            usageSource: "COMBINED_USAGE",
            // `claude` is not granted to this instance: the usage read would leave it out.
            sources: [{ entitlementSlug: "gpt", weight: "0.5" }, { entitlementSlug: "claude" }],
          },
        },
      ],
    });

    expect(combinedOf(resolved)?.sources).toEqual([
      // The effective limit, the usage row's, not the licence's 100.
      { entitlementSlug: "gpt", weight: "0.5", usage: 30, limit: 150 },
    ]);
  });

  test("an unlimited combined entitlement stays enabled", () => {
    const rows = [
      usageRow("ai-total", 500, -1, -1, {
        sources: [{ entitlementSlug: "gpt", weight: "1", usage: 500, limit: -1 }],
      }),
    ] as unknown as EntitlementUsage[];

    expect(combinedOf(normalizeResolvedEntitlements(grants, rows))).toMatchObject({
      unlimited: true,
      status: "enabled",
    });
  });
});

describe("the testing double", () => {
  async function doubleWithCombined() {
    const { createMockKaitenClient, demoSnapshot } = await import("../src/testing/index.ts");
    const base = demoSnapshot();
    const resolved = normalizeResolvedEntitlements(
      [
        {
          entitlementSlug: "gpt",
          entitlementName: "GPT credits",
          entitlementType: "NUMBER",
          licenseSlug: "pro",
          value: { type: "number", value: 100 },
          limitCapExceededOveragePercent: 0,
        },
        {
          entitlementSlug: "claude",
          entitlementName: "Claude credits",
          entitlementType: "NUMBER",
          licenseSlug: "pro",
          value: { type: "number", value: 100 },
          limitCapExceededOveragePercent: 0,
        },
      ],
      [
        usageRow("gpt", 60, 100, 0),
        usageRow("claude", 10, 100, 0),
        usageRow("ai-total", 40, 100, 0, {
          sources: [
            { entitlementSlug: "gpt", weight: "0.5", usage: 60, limit: 100 },
            { entitlementSlug: "claude", weight: "1", usage: 10, limit: 100 },
          ],
        }),
      ] as unknown as EntitlementUsage[],
    );
    return createMockKaitenClient({ snapshot: { ...base, entitlements: resolved } });
  }

  test("refuses a report to a combined entitlement as the API does, and counts nothing", async () => {
    const client = await doubleWithCombined();

    const refusal = await client
      .reportUsage("acme-prod", "ai-total", {
        value: { type: "number", value: 1 },
        behavior: "append",
      })
      .catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(KaitenError);
    expect(refusal).toMatchObject({
      status: 422,
      code: "ReportEntitlementUsageMetric.EntitlementIsCombined",
    });
    expect(client.usageReports).toHaveLength(0);
  });

  test("recomputes it from its sources after a report to one of them", async () => {
    const client = await doubleWithCombined();

    await client.reportUsage("acme-prod", "gpt", {
      value: { type: "number", value: 40 },
      behavior: "append",
    });

    expect(combinedOf(client.snapshot.entitlements)).toMatchObject({
      currentValue: { type: "number", value: 60 },
      percentageUsed: 60,
      sources: [
        { entitlementSlug: "gpt", weight: "0.5", usage: 100, limit: 100 },
        { entitlementSlug: "claude", weight: "1", usage: 10, limit: 100 },
      ],
      // gpt is spent, claude is not: a warning, not a wall.
      status: "near_limit",
    });
  });
});
