#!/usr/bin/env node
// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// Describes a contract sync that is in the working tree and not committed: writes
// its changeset, and the title and body of its pull request. The last step of the
// `sync` job of .github/workflows/sync-contracts.yml, after the snapshots were
// synced, the clients regenerated and the generated folders formatted.
//
//   OPENAPI_VERSION=5.1.1 GRAPHQL_VERSION=2.6.0 node scripts/describe-contract-sync.mjs <directory>
//
//   <directory>                 receives title.txt and body.md
//   OPENAPI_VERSION             the version of @kaitencloud/openapi synced from
//   GRAPHQL_VERSION             the version of @kaitencloud/graphql-schema synced from
//   GRAPHQL_OPERATIONS=invalid  the shipped operations no longer validate, so the
//                               GraphQL code was not regenerated
//   RUN_URL                     the workflow run, linked from the body
//
// The changeset is a draft that can ship as it is: a list of what moved in a
// contract does not say what it means to a user of the SDK. The body asks a person
// for that.

import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OPENAPI = "contracts/openapi.yaml";
const GRAPHQL = "contracts/schema.graphql";
const PACKAGES = { client: "@kaitencloud/client", server: "@kaitencloud/server" };

/** What a sync changed, from the paths it touched. */
export function readSync(paths) {
  return {
    rest: paths.includes(OPENAPI),
    graphql: paths.includes(GRAPHQL),
    packages: Object.entries(PACKAGES)
      .filter(([directory]) => paths.some((path) => path.startsWith(`packages/${directory}/`)))
      .map(([, name]) => name),
  };
}

/** The operations and webhook events a REST contract gained and lost. */
export function compareSpecs(before, after) {
  const compare = (pattern) => {
    const read = (spec) => new Set([...spec.matchAll(pattern)].map((match) => match[1]));
    const [old, now] = [read(before), read(after)];
    return {
      added: [...now].filter((name) => !old.has(name)),
      removed: [...old].filter((name) => !now.has(name)),
    };
  };
  return {
    operations: compare(/^\s*operationId:\s*["']?([\w.-]+)/gm),
    events: compare(/\b(com\.kaiten(?:\.\w+)+)/g),
  };
}

const contractsOf = ({ rest, graphql }, versions) =>
  [
    rest && { name: "REST", artifact: "@kaitencloud/openapi", version: versions.openapi },
    graphql && {
      name: "GraphQL",
      artifact: "@kaitencloud/graphql-schema",
      version: versions.graphql,
    },
  ].filter(Boolean);

/** The title of the pull request, and of its commit. */
export function renderTitle(sync, versions) {
  const contracts = contractsOf(sync, versions);
  const names = contracts.map(({ name, version }) => `${version} ${name}`).join(" and ");
  return `chore(contracts): sync the published ${names} contract${contracts.length > 1 ? "s" : ""}`;
}

/**
 * The changeset as `{ path, text }`, or `null` when the sync touches no package.
 * Its name carries the versions, so that a sync never overwrites the changeset of
 * an earlier one that is merged and not released yet.
 */
export function renderChangeset(sync, versions) {
  if (sync.packages.length === 0) return null;
  const contracts = contractsOf(sync, versions);
  const slug = contracts.map(({ name, version }) => `${name}-${version}`).join("-");
  const artifacts = contracts.map(({ artifact, version }) => `\`${artifact}\` ${version}`);
  return {
    path: `.changeset/sync-${slug.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}.md`,
    text: [
      "---",
      ...sync.packages.map((name) => `"${name}": minor`),
      "---",
      "",
      `The generated code follows the API contract Kaiten publishes as ${artifacts.join(" and ")}.`,
      "",
    ].join("\n"),
  };
}

/** The body of the pull request. */
export function renderBody({ sync, versions, specs, changeset, operationsValid, runUrl }) {
  const names = (list) => list.map((name) => `\`${name}\``).join(", ");
  const { operations, events } = specs;
  const moved = [
    ["Operations added", operations.added],
    ["Operations removed", operations.removed],
    ["Webhook events added", events.added],
    ["Webhook events removed", events.removed],
  ].filter(([, list]) => list.length > 0);
  const eventsMoved = events.added.length + events.removed.length > 0;
  const removed = operations.removed.length + events.removed.length > 0;

  const lines = [
    "Kaiten published a newer API contract than the snapshots in `contracts/`. This pull request syncs them and regenerates the clients, as CONTRIBUTING.md describes (API contracts).",
    "",
    ...contractsOf(sync, versions).map(
      ({ name, artifact, version }) => `- ${name}: \`${artifact}\` ${version}`,
    ),
    ...moved.map(([label, list]) => `- ${label}: ${names(list)}`),
  ];
  if (sync.rest && moved.length === 0) {
    lines.push("- No operation or webhook event was added or removed: the types changed.");
  }

  lines.push(
    "",
    "## Left to a person",
    "",
    "**This pull request may be red, and that can be right.** Finish it with commits on this branch:",
    "",
  );
  if (!operationsValid) {
    lines.push(
      "- [ ] **The GraphQL operations the SDK ships no longer validate against the schema**, so the GraphQL code was not regenerated. Update `packages/client/src/graphql/documents.ts`, then run `vp run generate-graphql` in `packages/client` and format its generated folder.",
    );
  }
  if (changeset) {
    lines.push(
      `- [ ] Rewrite \`${changeset.path}\`: its text is generated, and it goes to the changelogs. Say what a user of the SDK gains or has to change.`,
      `- [ ] Check its bump. It is always written as \`minor\`; a breaking change is \`major\`.${removed ? " **Something was removed here.**" : ""}`,
    );
  }
  lines.push(
    `- [ ] Update the tests that hold the contract. \`packages/server/tests/webhooks.billing.test.ts\` counts the webhook events, so it fails when one is added or removed${eventsMoved ? ", **as here**" : ""}.`,
    '- [ ] If a package now needs a newer Kaiten, raise the version the READMEs name (CONTRIBUTING.md, "The Kaiten version the READMEs name").',
    "",
    `Prepared by the [Sync contracts](${runUrl}) workflow. While this branch holds only its commits, a newer contract replaces the branch and this text. Once a person has committed on it, the workflow leaves it alone.`,
    "",
  );
  return lines.join("\n");
}

function main() {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const git = (...args) =>
    execFileSync("git", args, { cwd: repoRoot, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

  const output = process.argv[2];
  const versions = { openapi: process.env.OPENAPI_VERSION, graphql: process.env.GRAPHQL_VERSION };
  if (!output || !versions.openapi || !versions.graphql) {
    console.error(
      "✘ Usage: OPENAPI_VERSION=… GRAPHQL_VERSION=… node scripts/describe-contract-sync.mjs <directory>",
    );
    process.exit(1);
  }

  const paths = [
    ...git("diff", "--name-only", "HEAD").split("\n"),
    ...git("ls-files", "--others", "--exclude-standard").split("\n"),
  ].filter(Boolean);
  const sync = readSync(paths);
  if (!sync.rest && !sync.graphql) {
    console.error("✘ No snapshot in contracts/ changed: there is no sync to describe.");
    process.exit(1);
  }

  const specs = compareSpecs(
    git("show", `HEAD:${OPENAPI}`),
    readFileSync(join(repoRoot, OPENAPI), "utf8"),
  );
  const changeset = renderChangeset(sync, versions);
  if (changeset) writeFileSync(join(repoRoot, changeset.path), changeset.text);

  mkdirSync(output, { recursive: true });
  const title = renderTitle(sync, versions);
  writeFileSync(join(output, "title.txt"), title);
  writeFileSync(
    join(output, "body.md"),
    renderBody({
      sync,
      versions,
      specs,
      changeset,
      operationsValid: process.env.GRAPHQL_OPERATIONS !== "invalid",
      runUrl: process.env.RUN_URL || "https://github.com/kaitencloud/sdk-js/actions",
    }),
  );
  console.log(`✔ ${title}\n  changeset: ${changeset?.path ?? "none, no package changed"}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
