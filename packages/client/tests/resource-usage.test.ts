// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";

import { describe, expect, test, vi } from "vite-plus/test";

import { KaitenClient, KaitenError, normalizeResolvedEntitlements } from "../src/index.ts";
import type { EntitlementUsage } from "../src/index.ts";
import { mapPortal } from "../src/client/session-mapping.ts";
import type * as Api from "../src/core/generated/types.gen.ts";
import { assertGraphqlResponseConforms } from "./support/graphql-conformance.ts";

// Per-resource entitlements: one counter per resource of an instance, each
// measured against the entitlement's limit. The report and the reads go to the
// resource's routes; the snapshot carries how many resources there are.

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

/** A recording fetch that answers every request with `reply(request)`. */
function server(reply: (request: Request, text: string) => Response | Promise<Response>) {
  const requests: { request: Request; text: string }[] = [];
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
  });
  return { client, fetch, requests };
}

const RESOURCE_USAGE = {
  entitlementId: "ent-seats",
  entitlementSlug: "workspace-seats",
  licenseId: "lic-1",
  licenseSlug: "pro",
  source: "license",
  resourceKey: "ws:42",
  value: { type: "number", value: 7 },
  limit: { type: "number", value: 10 },
};

const pathOf = (request: Request) => decodeURIComponent(new URL(request.url).pathname);

describe("reportUsage with a resourceKey", () => {
  test("reports on the resource's counter, with the key in the path and never in the body", async () => {
    const { client, requests } = server(() => json({ ...RESOURCE_USAGE, transactionId: "evt-1" }));

    const result = await client.reportUsage("acme-prod", "workspace-seats", {
      value: { type: "number", value: 1 },
      behavior: "append",
      resourceKey: "ws:42",
      transactionId: "evt-1",
    });

    expect(requests).toHaveLength(1);
    const [{ request, text }] = requests;
    expect(request.method).toBe("POST");
    expect(pathOf(request)).toBe(
      "/instances/acme-prod/entitlements/workspace-seats/resources/ws:42/usage",
    );
    expect(request.headers.get("Idempotency-Key")).toBe("evt-1");
    expect(JSON.parse(text)).toEqual({ value: { type: "number", value: 1 }, behavior: "append" });
    expect(result).toMatchObject({ resourceKey: "ws:42", value: { type: "number", value: 7 } });
  });

  test("without one, reports on the entitlement's own counter as before", async () => {
    const { client, requests } = server(() => json({ ...RESOURCE_USAGE, resourceKey: undefined }));

    await client.reportUsage("acme-prod", "tokens", {
      value: { type: "number", value: 1 },
      behavior: "append",
    });

    expect(pathOf(requests[0]!.request)).toBe("/instances/acme-prod/entitlements/tokens/usage");
  });

  test.each(["", ".", "..", "ws/42", "ws 42", "é", "a".repeat(129)])(
    "refuses %j before any request, with the API's problem",
    async (resourceKey) => {
      const { client, requests } = server(() => json(RESOURCE_USAGE));

      const refusal = await client
        .reportUsage("acme-prod", "workspace-seats", {
          value: { type: "number", value: 1 },
          behavior: "append",
          resourceKey,
        })
        .catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(KaitenError);
      expect(refusal).toMatchObject({
        status: 422,
        code: "ReportEntitlementUsageMetric.InvalidResourceKey",
      });
      expect(requests).toHaveLength(0);
    },
  );

  test("refuses a key that is not a string as a programming error", async () => {
    const { client, requests } = server(() => json(RESOURCE_USAGE));

    await expect(
      client.reportUsage("acme-prod", "workspace-seats", {
        value: { type: "number", value: 1 },
        behavior: "append",
        resourceKey: 42 as unknown as string,
      }),
    ).rejects.toBeInstanceOf(TypeError);
    expect(requests).toHaveLength(0);
  });

  test("a refusal of the API keeps its code", async () => {
    const { client } = server(() =>
      json(
        {
          title: "Unprocessable Entity",
          status: 422,
          code: "ReportEntitlementUsageMetric.ResourceLimitReached",
        },
        422,
      ),
    );

    await expect(
      client.reportUsage("acme-prod", "workspace-seats", {
        value: { type: "number", value: 1 },
        behavior: "append",
        resourceKey: "ws-10001",
      }),
    ).rejects.toMatchObject({ code: "ReportEntitlementUsageMetric.ResourceLimitReached" });
  });
});

describe("reading the resources", () => {
  test("getResource reads one resource's counter", async () => {
    const { client, requests } = server(() => json(RESOURCE_USAGE));

    const usage = await client.usage.getResource("acme-prod", "workspace-seats", "ws:42");

    expect(requests[0]!.request.method).toBe("GET");
    expect(pathOf(requests[0]!.request)).toBe(
      "/instances/acme-prod/entitlements/workspace-seats/resources/ws:42/usage",
    );
    expect(usage).toMatchObject({ resourceKey: "ws:42", value: { type: "number", value: 7 } });
  });

  test("getResource refuses `..`, which the URL would resolve onto the entitlement's own usage", async () => {
    const { client, requests } = server(() => json(RESOURCE_USAGE));

    await expect(
      client.usage.getResource("acme-prod", "workspace-seats", ".."),
    ).rejects.toMatchObject({
      status: 422,
      code: "GetEntitlementResourceUsage.InvalidResourceKey",
    });
    expect(requests).toHaveLength(0);
  });

  test("listResources reads a page, with its cursor and size", async () => {
    const page = {
      items: [{ resourceKey: "ws:42", value: { type: "number", value: 7 } }],
      hasMore: true,
      nextCursor: "c2",
    };
    const { client, requests } = server(() => json(page));

    const result = await client.usage.listResources("acme-prod", "workspace-seats", {
      cursor: "c1",
      limit: 20,
    });

    const url = new URL(requests[0]!.request.url);
    expect(url.pathname).toBe("/instances/acme-prod/entitlements/workspace-seats/resources");
    expect(url.searchParams.get("cursor")).toBe("c1");
    expect(url.searchParams.get("limit")).toBe("20");
    expect(result).toEqual(page);
  });
});

const GRANT = {
  entitlementSlug: "workspace-seats",
  entitlementName: "Seats per workspace",
  entitlementType: "NUMBER",
  licenseId: "lic-1",
  licenseSlug: "pro",
  value: { type: "number", value: 10 },
  unlimited: false,
  limitCapExceededOveragePercent: 0,
  entitlement: {
    id: "ent-seats",
    name: "Seats per workspace",
    slug: "workspace-seats",
    description: null,
    type: "NUMBER",
    icon: null,
    unitSingular: "seat",
    unitPlural: "seats",
    saleUnitSingular: null,
    saleUnitPlural: null,
    saleUnitFactor: null,
    userFacing: true,
    displayOrder: 10,
    entitlementGroups: [],
  },
};

function snapshotData(resources: unknown, limitScope?: string) {
  const usage: Record<string, unknown> = {
    entitlementId: "ent-seats",
    entitlementSlug: "workspace-seats",
    licenseId: "lic-1",
    licenseSlug: "pro",
    value: { type: "number", value: 10 },
    limit: { type: "number", value: 10 },
    limitCapExceededOveragePercent: 0,
    source: "license",
    provenance: null,
    currentPeriodStart: null,
    currentPeriodEnd: null,
  };
  if (resources !== undefined) usage.resources = resources;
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
            limitScope === undefined
              ? GRANT
              : { ...GRANT, entitlement: { ...GRANT.entitlement, limitScope } },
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
          entitlementUsage: [usage],
        },
      ],
    },
  };
}

/**
 * A GraphQL server; `knowsResources: false` is a Kaiten that predates per-resource
 * entitlements, which knows neither `resources` nor `limitScope`.
 */
function graphqlServer({ knowsResources }: { knowsResources: boolean }, resources: unknown) {
  return server((request, text) => {
    expect(new URL(request.url).pathname).toBe("/graphql");
    const { query } = JSON.parse(text) as { query: string };
    const unknown = knowsResources
      ? []
      : [
          ...(/\blimitScope\b/.test(query)
            ? [
                {
                  message: 'Cannot query field "limitScope" on type "Entitlement".',
                  line: 40,
                  column: 13,
                },
              ]
            : []),
          ...(/\bresources\b/.test(query)
            ? [
                {
                  message:
                    'Cannot query field "resources" on type "EntitlementUsage". Did you mean "source"?',
                  line: 102,
                  column: 11,
                },
              ]
            : []),
        ];
    if (unknown.length > 0) {
      // What Kaiten 26.11.4 answers this document, byte for byte: gqlgen refuses
      // the fields its schema does not have before running anything, all of
      // them in one 422.
      return new Response(
        JSON.stringify({
          errors: unknown.map(({ message, line, column }) => ({
            message,
            locations: [{ line, column }],
            extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
          })),
          data: null,
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      );
    }
    const data = knowsResources
      ? snapshotData(resources, resources ? "RESOURCE" : "INSTANCE")
      : snapshotData(undefined);
    assertGraphqlResponseConforms(data);
    return json({ data });
  });
}

describe("the snapshot's summary of the resources", () => {
  test("a GraphQL usage row carries how many resources there are and how many are at the limit", async () => {
    const { client, requests } = graphqlServer({ knowsResources: true }, { count: 3, atLimit: 1 });

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    expect(requests).toHaveLength(1);
    expect(snapshot.entitlements[0]).toMatchObject({
      slug: "workspace-seats",
      resources: { count: 3, atLimit: 1 },
    });
  });

  test("an entitlement that counts per instance has none", async () => {
    const { client } = graphqlServer({ knowsResources: true }, null);

    const snapshot = await client.getLicensingSnapshot("acme", "acme-prod");

    expect(snapshot.entitlements[0]).not.toHaveProperty("resources");
  });

  test("an older Kaiten is asked again without the selection, once per client, and stays on GraphQL", async () => {
    const degraded = vi.fn();
    const { fetch, requests } = graphqlServer({ knowsResources: false }, undefined);
    const client = new KaitenClient({
      apiUrl: "https://api.test",
      authScheme: "none",
      fetch,
      timeoutMs: 0,
      onDegraded: degraded,
    });

    const first = await client.getLicensingSnapshot("acme", "acme-prod");
    expect(requests).toHaveLength(2);
    expect(first.entitlements[0]).toMatchObject({ slug: "workspace-seats" });
    expect(first.entitlements[0]).not.toHaveProperty("resources");
    expect(first.entitlements[0]).not.toHaveProperty("limitScope");
    // One refusal names both fields, and one more request goes without either.
    expect(JSON.parse(requests[1]!.text).query).not.toMatch(/\b(resources|limitScope)\b/);

    await client.getLicensingSnapshot("acme", "acme-prod");
    expect(requests).toHaveLength(3);
    expect(JSON.parse(requests[2]!.text).query).not.toMatch(/\b(resources|limitScope)\b/);
    expect(requests.every(({ request }) => new URL(request.url).pathname === "/graphql")).toBe(
      true,
    );
    expect(degraded).not.toHaveBeenCalled();
  });

  test("a REST usage row carries it the same way", () => {
    const usage: EntitlementUsage = {
      entitlementId: "ent-seats",
      entitlementSlug: "workspace-seats",
      licenseId: "lic-1",
      licenseSlug: "pro",
      value: { type: "number", value: 10 },
      limit: { type: "number", value: 10 },
      resources: { count: 3, atLimit: 1 },
    };

    const [entitlement] = normalizeResolvedEntitlements([GRANT] as never, [usage]);

    expect(entitlement).toMatchObject({ resources: { count: 3, atLimit: 1 } });
  });

  test("a customer session's portal carries it the same way", () => {
    const fixtures = JSON.parse(
      readFileSync(new URL("./fixtures/session.initech.json", import.meta.url), "utf8"),
    ) as { portal: Api.SessionPortal };
    const portal = structuredClone(fixtures.portal);
    portal.entitlements[0]!.resources = { count: 3, atLimit: 1 };

    const mapped = mapPortal(portal);

    expect(mapped.entitlements[0]).toMatchObject({ resources: { count: 3, atLimit: 1 } });
    expect(mapped.entitlements[1]).not.toHaveProperty("resources");
  });
});

describe("the testing double", () => {
  test("moves a resource's counter, and reads the entitlement as the highest of them", async () => {
    const { createMockKaitenClient } = await import("../src/testing/index.ts");
    const client = createMockKaitenClient();

    await client.reportUsage("acme-production", "seats", {
      value: { type: "number", value: 25 },
      behavior: "set",
      resourceKey: "ws-a",
    });
    const answer = await client.reportUsage("acme-production", "seats", {
      value: { type: "number", value: 3 },
      behavior: "append",
      resourceKey: "ws-b",
    });

    expect(answer).toMatchObject({ resourceKey: "ws-b", value: { type: "number", value: 3 } });
    expect(client.snapshot.entitlements.find((each) => each.slug === "seats")).toMatchObject({
      currentValue: { type: "number", value: 25 },
      resources: { count: 2, atLimit: 1 },
    });
    await expect(
      client.getInstanceEntitlementResourceUsage!("acme-production", "seats", "ws-b"),
    ).resolves.toMatchObject({ resourceKey: "ws-b", value: { type: "number", value: 3 } });
    await expect(
      client.getInstanceEntitlementResourceUsage!("acme-production", "seats", "ws-new"),
    ).resolves.toMatchObject({ value: { type: "number", value: 0 } });
  });
});

describe("forgetting a resource", () => {
  test("deleteResource forgets the resource's counter, on its own route", async () => {
    const { client, requests } = server(() => new Response(null, { status: 204 }));

    await expect(
      client.usage.deleteResource("acme-prod", "workspace-seats", "ws:42"),
    ).resolves.toBeUndefined();

    expect(requests).toHaveLength(1);
    expect(requests[0]!.request.method).toBe("DELETE");
    expect(pathOf(requests[0]!.request)).toBe(
      "/instances/acme-prod/entitlements/workspace-seats/resources/ws:42",
    );
  });

  test("refuses a key the API would refuse, before anything is sent", async () => {
    const { client, requests } = server(() => new Response(null, { status: 204 }));

    await expect(
      client.deleteInstanceEntitlementResource("acme-prod", "workspace-seats", ".."),
    ).rejects.toMatchObject({
      status: 422,
      code: "DeleteEntitlementResource.InvalidResourceKey",
    });
    expect(requests).toHaveLength(0);
  });

  test("a refusal of the API keeps its code", async () => {
    const { client } = server(() =>
      json(
        {
          title: "Not per resource",
          status: 422,
          code: "DeleteEntitlementResource.NotPerResource",
        },
        422,
      ),
    );

    const error = await client.usage
      .deleteResource("acme-prod", "seats", "ws:42")
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(KaitenError);
    expect(error).toMatchObject({ status: 422, code: "DeleteEntitlementResource.NotPerResource" });
  });
});

describe("the testing double's resources", () => {
  async function doubleWith(
    limitScope: "INSTANCE" | "RESOURCE" | undefined,
    resources?: Record<string, Record<string, number>>,
  ) {
    const { createMockKaitenClient, demoSnapshot } = await import("../src/testing/index.ts");
    const snapshot = demoSnapshot();
    return createMockKaitenClient({
      snapshot: {
        ...snapshot,
        entitlements: snapshot.entitlements.map((each) =>
          each.slug === "seats" && limitScope ? { ...each, limitScope } : each,
        ),
      },
      ...(resources ? { resources } : {}),
    });
  }
  const seatsOf = (client: { snapshot: { entitlements: { slug: string }[] } }) =>
    client.snapshot.entitlements.find((each) => each.slug === "seats");
  const onResource = (resourceKey?: string) => ({
    value: { type: "number" as const, value: 1 },
    behavior: "append" as const,
    ...(resourceKey === undefined ? {} : { resourceKey }),
  });

  test("seeds counters, and reads the entitlement as the highest of them", async () => {
    const client = await doubleWith("RESOURCE", { seats: { "ws-a": 4, "ws-b": 50 } });

    expect(seatsOf(client)).toMatchObject({
      currentValue: { type: "number", value: 50 },
      resources: { count: 2, atLimit: 1 },
    });
    await expect(
      client.getInstanceEntitlementResourceUsage!("acme-production", "seats", "ws-a"),
    ).resolves.toMatchObject({ value: { type: "number", value: 4 } });
  });

  test("lists the resources in key order, a page at a time", async () => {
    const client = await doubleWith("RESOURCE", { seats: { "ws-c": 3, "ws-a": 1, "ws-b": 2 } });

    const first = await client.listInstanceEntitlementResources("acme-production", "seats", {
      limit: 2,
    });
    expect(first.items.map((item) => [item.resourceKey, item.value.value])).toEqual([
      ["ws-a", 1],
      ["ws-b", 2],
    ]);
    expect(first.hasMore).toBe(true);

    const second = await client.listInstanceEntitlementResources("acme-production", "seats", {
      cursor: first.nextCursor,
      limit: 2,
    });
    expect(second.items.map((item) => item.resourceKey)).toEqual(["ws-c"]);
    expect(second).toMatchObject({ hasMore: false });
    expect(second.nextCursor).toBeUndefined();
  });

  test("forgets a resource, and reads the entitlement as the highest counter left; twice is safe", async () => {
    const client = await doubleWith("RESOURCE", { seats: { "ws-a": 4, "ws-b": 50 } });

    await client.deleteInstanceEntitlementResource("acme-production", "seats", "ws-b");
    await client.deleteInstanceEntitlementResource("acme-production", "seats", "ws-b");

    expect(seatsOf(client)).toMatchObject({
      currentValue: { type: "number", value: 4 },
      resources: { count: 1, atLimit: 0 },
    });
    const page = await client.listInstanceEntitlementResources("acme-production", "seats");
    expect(page.items.map((item) => item.resourceKey)).toEqual(["ws-a"]);
    // Reporting for it again starts a new counter at zero.
    await expect(
      client.reportUsage("acme-production", "seats", onResource("ws-b")),
    ).resolves.toMatchObject({ value: { type: "number", value: 1 } });
  });

  test("refuses a report without a resourceKey on an entitlement that counts per resource", async () => {
    const client = await doubleWith("RESOURCE");

    await expect(
      client.reportUsage("acme-production", "seats", onResource()),
    ).rejects.toMatchObject({
      status: 422,
      code: "ReportEntitlementUsageMetric.ResourceKeyRequired",
    });
    expect(client.usageReports).toHaveLength(0);
  });

  test("refuses a resource on an entitlement that counts per instance", async () => {
    const client = await doubleWith("INSTANCE");

    await expect(
      client.reportUsage("acme-production", "seats", onResource("ws-a")),
    ).rejects.toMatchObject({
      status: 422,
      code: "ReportEntitlementUsageMetric.ResourceKeyNotAllowed",
    });
    await expect(
      client.getInstanceEntitlementResourceUsage!("acme-production", "seats", "ws-a"),
    ).rejects.toMatchObject({ code: "GetEntitlementResourceUsage.NotPerResource" });
    await expect(
      client.listInstanceEntitlementResources("acme-production", "seats"),
    ).rejects.toMatchObject({ code: "ListEntitlementResources.NotPerResource" });
    await expect(
      client.deleteInstanceEntitlementResource("acme-production", "seats", "ws-a"),
    ).rejects.toMatchObject({ code: "DeleteEntitlementResource.NotPerResource" });
    expect(client.usageReports).toHaveLength(0);
  });

  test("refuses a key outside the API's format, as the client does", async () => {
    const client = await doubleWith(undefined);

    await expect(
      client.reportUsage("acme-production", "seats", onResource("ws/1")),
    ).rejects.toMatchObject({ code: "ReportEntitlementUsageMetric.InvalidResourceKey" });
    await expect(
      client.getInstanceEntitlementResourceUsage!("acme-production", "seats", ".."),
    ).rejects.toMatchObject({ code: "GetEntitlementResourceUsage.InvalidResourceKey" });
  });

  test("an entitlement nothing describes takes a resource, then counts per resource", async () => {
    const client = await doubleWith(undefined);

    await client.reportUsage("acme-production", "seats", onResource("ws-a"));

    await expect(
      client.reportUsage("acme-production", "seats", onResource()),
    ).rejects.toMatchObject({ code: "ReportEntitlementUsageMetric.ResourceKeyRequired" });
  });

  test("the counters outlive a new snapshot, as resources outlive a licence change", async () => {
    const { demoSnapshot } = await import("../src/testing/index.ts");
    const client = await doubleWith("RESOURCE", { seats: { "ws-a": 4 } });

    client.setSnapshot(demoSnapshot());

    await expect(
      client.getInstanceEntitlementResourceUsage!("acme-production", "seats", "ws-a"),
    ).resolves.toMatchObject({ value: { type: "number", value: 4 } });
  });
});

describe("what an entitlement's limit applies to", () => {
  test("a GraphQL snapshot reads it from the definition", async () => {
    const perResource = graphqlServer({ knowsResources: true }, { count: 3, atLimit: 1 });
    const perInstance = graphqlServer({ knowsResources: true }, null);

    const [resource] = (await perResource.client.getLicensingSnapshot("acme", "acme-prod"))
      .entitlements;
    const [instance] = (await perInstance.client.getLicensingSnapshot("acme", "acme-prod"))
      .entitlements;

    expect(resource).toMatchObject({ limitScope: "RESOURCE" });
    expect(instance).toMatchObject({ limitScope: "INSTANCE" });
    expect(JSON.parse(perResource.requests[0]!.text).query).toMatch(/\blimitScope\b/);
  });

  test("a catalogue plan carries it, and an older Kaiten's catalogue is read without it", async () => {
    const catalogData = (limitScope?: string) => ({
      licenses: snapshotData(undefined, limitScope).licenses,
    });
    const current = server(() => json({ data: catalogData("RESOURCE") }));
    const plan = (await current.client.getCatalog()).plans[0];
    expect(plan?.entitlements?.[0]).toMatchObject({
      slug: "workspace-seats",
      limitScope: "RESOURCE",
    });

    // Kaiten 26.11.4 refuses the catalogue document for `limitScope` alone.
    const older = server((_request, text) => {
      const { query } = JSON.parse(text) as { query: string };
      if (/\blimitScope\b/.test(query)) {
        return new Response(
          JSON.stringify({
            errors: [
              {
                message: 'Cannot query field "limitScope" on type "Entitlement".',
                locations: [{ line: 40, column: 13 }],
                extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
              },
            ],
            data: null,
          }),
          { status: 422, headers: { "Content-Type": "application/json" } },
        );
      }
      return json({ data: catalogData() });
    });
    const first = await older.client.getCatalog();
    await older.client.getCatalog();

    expect(first.plans[0]?.entitlements?.[0]).not.toHaveProperty("limitScope");
    // Asked again once, then never with the field.
    expect(older.requests).toHaveLength(3);
    expect(JSON.parse(older.requests[2]!.text).query).not.toMatch(/\blimitScope\b/);
  });

  test("what the snapshot learnt of the server, the catalogue does not ask again", async () => {
    const { client, requests } = graphqlServer({ knowsResources: false }, undefined);
    await client.getLicensingSnapshot("acme", "acme-prod");
    requests.length = 0;

    // The catalogue's first page goes without the field the snapshot was refused.
    await client.getCatalog().catch(() => undefined);

    expect(JSON.parse(requests[0]!.text).query).not.toMatch(/\blimitScope\b/);
  });

  test("a customer session's portal says it by whether an entitlement carries a summary", () => {
    const fixtures = JSON.parse(
      readFileSync(new URL("./fixtures/session.initech.json", import.meta.url), "utf8"),
    ) as { portal: Api.SessionPortal };
    const portal = structuredClone(fixtures.portal);
    const index = (slug: string) => portal.entitlements.findIndex((each) => each.slug === slug);
    portal.entitlements[index("workspaces")]!.resources = { count: 3, atLimit: 1 };
    // A portal older than 26.12.0 leaves the member out.
    delete (portal.entitlements[index("api-calls")] as { resources?: unknown }).resources;

    const mapped = mapPortal(portal).entitlements;
    const of = (slug: string) => mapped.find((each) => each.slug === slug);

    expect(of("workspaces")).toMatchObject({ limitScope: "RESOURCE" });
    expect(of("seats")).toMatchObject({ limitScope: "INSTANCE" });
    expect(of("api-calls")).not.toHaveProperty("limitScope");
    // A feature has no limit to apply anywhere.
    expect(of("sso")).not.toHaveProperty("limitScope");
  });
});

describe("the selections only a newer Kaiten knows", () => {
  test("a refusal names the ones to leave out, and nothing else does", async () => {
    const { refusedSelections, withoutSelections } =
      await import("../src/graphql/newer-selections.ts");
    const both = new KaitenError({
      title:
        'Cannot query field "limitScope" on type "Entitlement".; Cannot query field "resources" on type "EntitlementUsage". Did you mean "source"?',
      status: 422,
    });

    expect(refusedSelections(both).map((selection) => selection.field)).toEqual([
      "resources",
      "limitScope",
    ]);
    // Another type's field of the same name is not ours to leave out.
    expect(refusedSelections(new Error('Cannot query field "limitScope" on type "Plan".'))).toEqual(
      [],
    );
    expect(refusedSelections(new Error("Unknown error"))).toEqual([]);
    expect(refusedSelections("Cannot query field")).toEqual([]);

    const document = `{ a { limitScope b resources { count atLimit } } }`;
    expect(withoutSelections(document, new Set(["limitScope", "resources"]))).toBe("{ a { b } }");
    expect(withoutSelections(document, new Set())).toBe(document);
  });
});
