// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// What the Sync contracts workflow writes about a sync: its title, its changeset
// and the body of its pull request.

import { describe, expect, test } from "vite-plus/test";

import {
  compareSpecs,
  readSync,
  renderBody,
  renderChangeset,
  renderTitle,
} from "../describe-contract-sync.mjs";

const versions = { openapi: "5.1.1", graphql: "2.7.0" };
const restPaths = [
  "contracts/openapi.yaml",
  "packages/client/src/core/generated/types.gen.ts",
  "packages/server/src/generated/types.gen.ts",
];
const graphqlPaths = [
  "contracts/schema.graphql",
  "packages/client/src/graphql/generated/graphql.ts",
];
const nothing = { added: [], removed: [] };

describe("a sync of the REST contract", () => {
  const sync = readSync(restPaths);

  test("bumps both clients", () => {
    expect(renderTitle(sync, versions)).toBe(
      "chore(contracts): sync the published 5.1.1 REST contract",
    );
    const { path, text } = renderChangeset(sync, versions);
    expect(path).toBe(".changeset/sync-rest-5-1-1.md");
    expect(text).toContain(
      '---\n"@kaitencloud/client": minor\n"@kaitencloud/server": minor\n---\n',
    );
    expect(text).toContain("`@kaitencloud/openapi` 5.1.1.");
    expect(text).not.toContain("graphql");
  });
});

describe("a sync of the GraphQL contract", () => {
  test("bumps the client alone, whose code is the only one generated from it", () => {
    const sync = readSync(graphqlPaths);

    expect(renderTitle(sync, versions)).toBe(
      "chore(contracts): sync the published 2.7.0 GraphQL contract",
    );
    expect(renderChangeset(sync, versions).text).not.toContain("@kaitencloud/server");
  });

  test("has no changeset when it changes no package", () => {
    expect(renderChangeset(readSync(["contracts/schema.graphql"]), versions)).toBeNull();
  });
});

test("a sync of both contracts names both", () => {
  const sync = readSync([...restPaths, ...graphqlPaths]);

  expect(renderTitle(sync, versions)).toBe(
    "chore(contracts): sync the published 5.1.1 REST and 2.7.0 GraphQL contracts",
  );
  expect(renderChangeset(sync, versions).path).toBe(".changeset/sync-rest-5-1-1-graphql-2-7-0.md");
});

test("compareSpecs finds the operations and the webhook events that moved", () => {
  const before = "operationId: getPlan\n  type: com.kaiten.plan.v1.created\noperationId: oldOne\n";
  const after =
    "operationId: getPlan\n  type: com.kaiten.plan.v1.created\n" +
    "  type: com.kaiten.billing_provider.v1.connection_lost\n    operationId: listPlans\n";

  expect(compareSpecs(before, after)).toEqual({
    operations: { added: ["listPlans"], removed: ["oldOne"] },
    events: { added: ["com.kaiten.billing_provider.v1.connection_lost"], removed: [] },
  });
});

describe("the body of the pull request", () => {
  const sync = readSync(restPaths);
  const body = (overrides) =>
    renderBody({
      sync,
      versions,
      specs: { operations: nothing, events: nothing },
      changeset: renderChangeset(sync, versions),
      operationsValid: true,
      runUrl: "https://example.com/run",
      ...overrides,
    });

  test("says that it may be red, and what a person has to finish", () => {
    expect(body()).toContain("may be red");
    expect(body()).toContain("Rewrite `.changeset/sync-rest-5-1-1.md`");
    expect(body()).toContain("webhooks.billing.test.ts");
    expect(body()).not.toContain("no longer validate");
    expect(body()).not.toContain("Something was removed here");
  });

  test("points at a removal and at a moved event", () => {
    const text = body({
      specs: {
        operations: { added: [], removed: ["oldOne"] },
        events: { added: ["com.kaiten.plan.v1.renamed"], removed: [] },
      },
    });

    expect(text).toContain("- Operations removed: `oldOne`");
    expect(text).toContain("- Webhook events added: `com.kaiten.plan.v1.renamed`");
    expect(text).toContain("Something was removed here");
    expect(text).toContain("as here");
  });

  test("says when the shipped operations no longer validate", () => {
    expect(body({ operationsValid: false })).toContain("no longer validate against the schema");
  });
});
