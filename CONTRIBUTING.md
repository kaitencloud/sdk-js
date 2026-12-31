# Contributing to Kaiten SDK for JavaScript

Thank you for contributing to the Kaiten JavaScript SDK.

This project is licensed under the Apache License, Version 2.0.

## Developer Certificate of Origin

Kaiten uses the Developer Certificate of Origin 1.1 (DCO) for contributions.

Every commit must include a `Signed-off-by` trailer matching the commit author.

Use:

```bash
git commit -s -m "Describe your change"
```

This produces:

```text
Signed-off-by: Jane Doe <jane@example.com>
```

`git commit -s` is a **DCO sign-off**: it certifies the contribution under
[DCO.md](./DCO.md). `git commit -S`, with a capital S, is a **cryptographic
commit signature** made with a GPG or SSH key. They are not the same thing, and
the sign-off is what this project requires. There is nothing to install.

### Fixing a missing sign-off

A check named **DCO** verifies every commit of every pull request, and it is the
final word. If it fails, it names the commits to fix.

For the latest commit:

```bash
git commit --amend --signoff --no-edit
git push --force-with-lease
```

For several commits, sign off every commit of your branch at once:

```bash
git rebase --signoff origin/main
git push --force-with-lease
```

## Contribution rules

Please:

- keep pull requests focused;
- add or update tests when behavior changes;
- update documentation when relevant;
- do not include secrets, customer data, or confidential information;
- do not submit code or assets that you do not have the right to contribute;
- preserve required third-party license and attribution notices.

Accepted contributions are contributed under Apache-2.0.

## Security

Do not report unpatched vulnerabilities in public issues.

See [SECURITY.md](./SECURITY.md).

## Setup

You need Node.js 24 (see `.node-version`), pnpm 12 (the root `packageManager`
field; Corepack provides it) and the [Vite+](https://viteplus.dev) CLI, `vp`, which
wraps install, build, test, lint and format.

```bash
vp install
vp run -r build
```

> Everything installs from npm, with no token. CI compares contracts with the
> published npm artifacts by default; coordinated feature PRs may name a reviewed
> immutable companion commit (see [API contracts](#api-contracts)).

## Build before you check

The packages resolve each other through their built `dist/`, so rebuild upstream
before checking or testing a downstream package:

```bash
vp run -r build
vp check
vp run -r test
```

`packages/react` is tested against the build of `@kaitencloud/client`,
`packages/react-ui` against the build of `@kaitencloud/react`, and `examples/node`
against the builds of `@kaitencloud/client` and `@kaitencloud/server`. react-ui's
`test` also runs its Storybook stories in Chromium, which Playwright installs with
`vp run test:browsers:install` in `packages/react-ui`. `pnpm run ready` runs the
whole sequence, build first, with the contract and release checks; its drift checks
fetch the published contracts from npm.

The components have a Storybook playground: `vp run @kaitencloud/react-ui#storybook`.

## What CI runs

- **lint**: the license headers, formatting, lint and types (`vp check`), version
  invariants, token contrast, and the GraphQL operations against the schema snapshot.
- **build**: every package and example, the license and notice files and the
  manifest of each tarball, publint and attw on the React tarballs, the bundle-size
  budgets, and that no browser bundle carries a token, the name of a secret variable
  or code of `@kaitencloud/server`.
- **test**: the tests of every package and of the Node example, the React coverage
  ratchets, Storybook, visual regression and layout invariants, in the Playwright
  container, those of the conformance example (which skip the live suite and rehearse
  its code), and those of the repository's own scripts (`vp test run scripts`). The
  work runs side by side in three jobs, `test-unit`, `test-visual` and `test-layout`,
  and `test` passes only when all three did; the ruleset requires `test` alone.
- **storefront-e2e**: the storefront example (`examples/storefront`) in Chromium: its pricing
  table, its checkout and its customer portal, against a stand-in for Kaiten that runs in the
  same process, so it needs no stack and no secret. A card saved on a provider's page, a declined
  card and a 3-D Secure challenge are played by the stand-in; the example's `live` project
  runs the paths that need no card against a Kaiten of your own, and is not run in CI. Not
  required to merge. [`examples/storefront`](examples/storefront) says what it proves.
- **react-18-compat**: the React packages' unit tests against React 18, their peer
  floor.
- **compat-1.0**: the immutable 1.0 consumer compiles against the tarball npm serves
  for 1.0.0; a current management consumer compiles against this tree. Export checks
  permit only the documented major OpenFeature policy removals (and historical
  `MeterType` removal). Major-release metadata is required. No evaluation alias may
  be added to satisfy a historical consumer. Not required to merge, because it reads
  the npm registry. See [MIGRATION-2.md](MIGRATION-2.md).
- **release-dependencies**: the shape of what a release would publish, with npm's own
  dry run, and that React and React UI compile against their minimum client/React
  dependencies, including React's internal entries and transitive client floor.
  After the build, PR CI applies Changesets' versioning to an isolated copy and checks
  its manifests and tarballs. A version PR with consumed changesets keeps its versions.
  Published floors are checked against npm; a missing floor can use only its exact
  public same-release tarball. A missing changeset, incompatible import or registry
  failure fails CI. The Release workflow repeats the floor check as a blocking gate.
- **GraphQL admission** (its own workflow, `graphql-admission.yml`, on pull requests, on
  `main` and weekly): every GraphQL document the client ships, posted through Kaiten's own
  GraphQL handler. Not required to merge, because it reads Kaiten's public repository. See
  [GraphQL admission](#graphql-admission).
- **Conformance** (its own workflow, `conformance.yml`, run by hand or on a pull
  request): a customer's whole journey through a running Kaiten with the two packages
  alone, each answer held to the API contract. It reads the stack it runs against from the
  repository's secrets and skips without them. [`examples/conformance`](examples/conformance)
  says what it needs.

Four of these are scripts you can run yourself, after `vp run -r build`:
`pnpm run check:no-secrets`, `pnpm run check:compat-1.0`,
`pnpm run check:release-dependencies` and `pnpm run test:scripts`.

Visual baselines are Linux screenshots. When a change moves pixels on purpose,
regenerate them with the **Update visual baselines** workflow rather than locally:
`vp run baselines:update` dispatches it on your pushed branch. It commits the new
baselines through GitHub's API, as `github-actions[bot]`: GitHub signs that commit, and
the DCO check exempts bots. GitHub does not start the pull request's checks on a commit
the workflow's token made by themselves: approve them in the Actions tab, or push the
branch's next commit.

## License headers

Every JavaScript and TypeScript file opens with the project's license notice, after
its `#!` line if it has one:

```ts
// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0
```

`node scripts/check-license-headers.mjs` checks it, generated files included, and
lists the files that lack it; `--fix` adds it to hand-written ones. The generators
write it into the code they emit, so a generated file gets it by being regenerated.

## API contracts

`contracts/openapi.yaml` and `contracts/schema.graphql` are snapshots of what the
Kaiten API publishes, and the generated clients come from them:

```bash
vp run sync-openapi
(cd packages/client && vp run generate)
(cd packages/server && vp run generate)
(cd packages/client && vp run generate-graphql)
vp check --fix packages/client/src/core/generated packages/server/src/generated packages/client/src/graphql/generated
```

The generators write unformatted code, and the `generated-sdk` job of CI formats all
three folders before it checks that they match what is committed. Format all three
too: with only the REST ones formatted, the regenerated GraphQL files show as modified
when nothing in them changed.

Never edit a snapshot or generated code by hand. The contract-drift workflow
compares both snapshots with the published contracts. A drift is fixed with the
commands above for the OpenAPI contract, and with `vp run sync-graphql-schema`, then
`vp run generate-graphql` in `packages/client` and the same formatting of
`packages/client/src/graphql/generated`, for the GraphQL schema.
Both contracts are required: a drift check that cannot read one fails. Locally, both
checks fetch the published contract from npm, with no token. To sync from a contract
you already hold, set `KAITEN_OPENAPI` to its path and run `pnpm run sync-openapi`, or
set `KAITEN_GRAPHQL_SCHEMA` to a schema file, or `KAITEN_PATH` to a checkout of kaiten,
and run `pnpm run sync-graphql-schema`: `vp run` hides these variables from the scripts
and would fetch the published contract in their place.

### The sync pull request

Every day, and when it is dispatched, the Sync contracts workflow
(`.github/workflows/sync-contracts.yml`) compares both snapshots with the published
contracts. When one is behind, it runs the commands above, writes a changeset and
opens a pull request from `automation/sync-contracts`, as the `kaiten-release` GitHub
App, so that CI runs on it. When both match it does nothing, and a contract it cannot
fetch fails the run.

That pull request may be red, and it is for a person to finish, with commits on its
branch:

- rewrite the changeset, whose text is generated, and check its bump, always written
  as `minor`;
- update the tests that hold the contract: `packages/server/tests/webhooks.billing.test.ts`
  counts the webhook events;
- when the pull request says that the shipped GraphQL operations no longer validate,
  update `packages/client/src/graphql/documents.ts` and regenerate the GraphQL code.

While the branch holds only the workflow's commits, a newer contract replaces it, and
the text of the pull request with it. Once a person has committed on it, amended it or
merged `main` into it, the workflow leaves it alone: if the contract moves again before
the merge, the run fails and says so, and the sync is finished by hand with the commands
above. While a contract is behind, a pull request closed without merging comes back at
the next run.

### Coordinated, unpublished API changes

A feature PR can validate against a companion Kaiten commit **without publishing**
contracts just to pass CI. `.github/kaiten-contract-source.json` records the fixed
repository `kaitencloud/kaiten`, its full lowercase 40-hex `commit`, and the SDK
feature `headBranch`. Remove the file once that PR has merged and Kaiten has published
the contract: without it, every comparison is with npm's `latest`.

The contract-drift workflow honors this file **only** for a `pull_request` whose
head branch exactly matches `headBranch`. Other PR branches, pushes to `main`, and
scheduled checks still fetch both npm `latest` artifacts. No environment variable
or absent artifact silently skips a comparison. Invalid overrides, failed fetches,
missing contracts, and symlinks fail closed. The jobs fetch an immutable Git tree
and read only the OpenAPI blob and gqlgen schema fragments: no companion checkout,
install, build, or code execution. Logs and the job summary name the actual source,
with file hashes in the fetch output. Existing OpenAPI byte-equality, GraphQL
canonical equality **and** shipped-operation validation all still run.

When companion schemas change, update the pin to the reviewed commit and sync /
regenerate from that same source. For a local checkout of that exact commit:

```bash
KAITEN_OPENAPI=/path/to/kaiten/app/openapi.yaml node scripts/check-openapi-drift.mjs
KAITEN_PATH=/path/to/kaiten node scripts/check-graphql-drift.mjs
```

Review the pin with both PRs. Before landing/releasing the SDK, matching contracts
must be published through the ordinary Kaiten release process, then remove the
feature override and rerun the default published-contract checks. A green feature
PR check is evidence of compatibility with the named companion commit only; it
never proves the new API is published or deployed. Main and weekly checks remain
red until the published contracts really agree. Do not add tags or publish packages
just to make a coordinated development check green.

## GraphQL admission

Kaiten's GraphQL endpoint refuses a document whole when it cannot validate it (a 422)
or when its complexity is above 400,000, and the client then falls back to REST without
saying so. For a long time the documents the client shipped were refused by every Kaiten
release, and nothing noticed: the unit tests answer from fake servers, the conformance
suite does not run in CI, and the drift check validates the documents against a schema
snapshot, which does not price them.

`scripts/check-graphql-admission.mjs` holds the documents to the real handler. It
exports every document of `packages/client/src/graphql/documents.ts` with the variables
the client sends beside it (`VARIABLES_SENT` in `scripts/graphql-admission/export-documents.mjs`),
has `go test -overlay` add `scripts/graphql-admission/admission_test.go` to Kaiten's package
`graphql` (nothing is written into Kaiten's tree), posts each document through the production
handler as an organization caller with no scopes, and logs its cost and its margin to the
limit. The pass is the scope gate's own refusal, a 403 with the problem code
`Auth.MissingScope`: Kaiten checks scopes after it validated and priced the document. A 422,
a `COMPLEXITY_LIMIT_EXCEEDED`, a cost above the limit, a GraphQL `errors` array or any other
403 fails. A variable a document declares must have its value in `VARIABLES_SENT`: none is
made up, since a page taken from `$limit` is priced at its value.

```bash
mkdir -p /tmp/kaiten-26.12.0 /tmp/kaiten-26.11.3                           # or use a checkout
git -C /path/to/kaiten archive 26.12.0 api | tar -x -C /tmp/kaiten-26.12.0
git -C /path/to/kaiten archive 26.11.3 api | tar -x -C /tmp/kaiten-26.11.3
KAITEN_PATH=/tmp/kaiten-26.12.0 node scripts/check-graphql-admission.mjs         # the documents as shipped
KAITEN_PATH=/tmp/kaiten-26.11.3 node scripts/check-graphql-admission.mjs --older # without NEWER_SELECTIONS
```

`KAITEN_PATH` is a Kaiten checkout or its unpacked `api/`; Go must be installed at the
version its `api/go.mod` asks for. `--documents <file>` takes an export file (the JSON
`export-documents.mjs` writes) instead of the shipped documents, to try a document that
must fail. Run the script with `node`, setting the variable on the command: `vp run` would hide
it from the script.

The workflow runs the shipped documents against the latest stable Kaiten release (or, for
the PR `.github/kaiten-contract-source.json` names, the companion commit), and the
documents without their newer selections against the oldest release the READMEs name
(26.11.3): what the client sends again to a Kaiten that refused the full document. The full
forms are posted there too, and that Kaiten may refuse them only for a `NEWER_SELECTIONS`
field and type, the refusal the client reads to ask again.

When it fails:

- **A document is too dear.** Read the cost note in `documents.ts`: a license row
  multiplies its entitlements and their groups, so one more field, or a larger page,
  costs thousands. Remove the field, read it in another document, or lower the page.
- **A field is unknown to Kaiten.** If only an older Kaiten lacks it, add it to
  `NEWER_SELECTIONS` in `packages/client/src/graphql/newer-selections.ts`, so the client
  asks again without it, and leave it in the documents. If the latest Kaiten lacks it,
  the document is wrong: fix `documents.ts`.
- **A new document is sent through `newerQuery`.** Name it in
  `ASKED_AGAIN_WITHOUT_NEWER_SELECTIONS` in `scripts/graphql-admission/export-documents.mjs`.

## Upgrading Vite+

Vite+ decides the versions of Vite, Vitest and the `@vitest/*` packages:
`vite-plus` depends on an exact Vitest, and the `vite` catalog entry aliases its
core. Dependabot leaves them alone and opens a pull request for `vite-plus` by
itself, which fails `lint` until the others follow. To finish it, on its branch:

```bash
vp upgrade <version>    # the global vp, at the release the pull request brings
vp migrate              # re-pins vite-plus, the vite alias and vitest to that release
vp toolchain vitest     # the Vitest that release bundles
vp install
node scripts/check-version-invariants.mjs
```

Set every `@vitest/*` catalog entry to the Vitest that `vp toolchain` reports; the
invariant check fails until they match. Run `vp migrate` only after `vp upgrade`:
it re-pins to the release of the global `vp`, so an older one moves the project
back. pnpm installs nothing published less than a day ago, so a fresh release
needs its packages in `minimumReleaseAgeExclude`, in `pnpm-workspace.yaml`.

## Changesets and releases

Every pull request that changes a package includes a changeset:

```bash
pnpm changeset          # pnpm changeset --empty for a change that does not ship
```

The packages follow semantic versioning. `patch` is a fix with no API impact,
`minor` a feature that breaks nothing, and `major` a breaking change, which says
BREAKING in its summary.

On `main`, the Release workflow keeps a **chore: version packages** pull request up
to date: it bumps versions and writes the changelogs. It does so as the
`kaiten-release` GitHub App rather than with the workflow's own token, so that pull
request runs CI like any other. Merging it publishes the
bumped packages to npm, tags them and creates the GitHub releases. The publish uses
npm trusted publishing, so no npm token is stored anywhere.

A peer range on a workspace package keeps the floor it is written with: the AI
packages declare `"@kaitencloud/client": "workspace:^2.0.0"`, and pnpm publishes it
as `^2.0.0`. By default Changesets rewrites such a range to the version it is
releasing, even when that version is still in it, so `.changeset/config.json` sets
`onlyUpdatePeerDependentsWhenOutOfRange`: a peer range is rewritten only once a
release leaves it. A bare `workspace:^` would publish the release's own version as
the floor.

### The Kaiten version the READMEs name

The billing features need a Kaiten release that serves billing's routes. The root README and
those of the four packages each say which, in a "Kaiten version" section whose first sentence
is the same everywhere, and `vp test run scripts` fails when they differ. A pull request that
makes a package need a newer Kaiten, for a route, a field or a header, raises that version in
all five, in `packages/react/STABILITY.md`, and in the doc comments that name it.

### The first version of a package

npm accepts a trusted publisher only on a package that already exists, so the first
version of a package is published by hand, once, by a maintainer of the `@kaitencloud`
npm scope. Until then the package is `"private": true`: Changesets neither versions nor
publishes it, a changeset that names it bumps nothing, and CI still builds it, tests
it and checks the shape of the tarball it will ship, so making it public is a change
of one line. `@kaitencloud/react` and `@kaitencloud/react-ui` were released this way,
at 1.0.0, after `@kaitencloud/client` 1.2.0.

A public package never depends on a private one: `node scripts/check-version-invariants.mjs`
fails on it, and Changesets itself refuses a tree where a package would be released
without the workspace package it depends on. Make them public together, or the
dependency first.

1. On a branch from `main`, delete `"private": true` from the `package.json`, check
   that the `CHANGELOG.md` describes the version in it, add an empty changeset
   (`pnpm changeset --empty`), and remove whatever says the package is not on npm. A
   tarball carries its README to npmjs.com, and the release-dependencies check fails
   while it says so.
2. Push the branch and open its pull request. Once its CI is green, build, check and
   pack the commit it ran on, from a clean tree, as the Release workflow does, so the
   tarballs carry the catalog's real ranges. A published version cannot be replaced:
   anything that changes in the package after this needs the next version.

   ```bash
   pnpm install --frozen-lockfile
   vp run -r build
   vp check
   vp test
   node scripts/check-published-shape.mjs
   node scripts/check-release-dependencies.mjs --allow-unpublished-workspace
   mkdir -p /tmp/kaiten-release
   (cd packages/<name> && pnpm pack --pack-destination /tmp/kaiten-release)
   ```

   The release-dependencies check compiles what a package imports from a workspace
   dependency against the lowest version its range allows, fetched from npm, so a
   dependency that npm already has must carry those exports. For one that is part of
   the same first release, `--allow-unpublished-workspace` uses the tarball this tree
   packs for it, at that exact version.

3. Read the file list of each tarball (`tar -tzf`). Then, logged in to npmjs.com,
   publish them in dependency order with `npm publish /tmp/kaiten-release/<tarball>`.
   If your `.npmrc` maps `@kaitencloud` to another registry, add
   `--@kaitencloud:registry=https://registry.npmjs.org/`. Run each with `--dry-run`
   first and read the line it prints, "Publishing to ...": it has to name
   `https://registry.npmjs.org/`. Once a dependency is on npm,
   `node scripts/check-release-dependencies.mjs`, without the flag, checks what depends
   on it against npm's copy before you publish that.
4. On npmjs.com, add this repository's `release.yml` as the trusted publisher of
   each package: GitHub Actions, organization `kaitencloud`, repository `sdk-js`,
   workflow `release.yml`, no environment.
5. Merge the branch, and not before steps 3 and 4. While the empty changeset is
   pending, the merge publishes nothing, but the next release publishes every package
   whose current version npm lacks: it would try the new ones with no trusted
   publisher, and stop after the packages ahead of them. Once npm has their version,
   the workflow has nothing to publish for them, and publishes their later versions
   itself. It tags and releases only what it publishes, so a first version has no git
   tag or GitHub release, as `@kaitencloud/client` and `@kaitencloud/server` 1.0.0 have
   none.
6. Release a patch of each new package through the workflow, within 2 days of step 4.
   npm checks nothing when a trusted publisher is saved, so a mistake only shows at the
   first publish, and a trusted publisher that has not completed one within 2 days
   expires: it can no longer be used or edited. Delete it, create it again, and release
   within the next 2 days. The patch also gives the package what a version published
   by hand lacks: provenance, a git tag and a GitHub release. Its changeset can replace
   the empty one in the branch, since the merge only opens the version pull request.
   `@kaitencloud/react` and `@kaitencloud/react-ui` 1.0.1 were released this way. On
   npmjs.com, check that each trusted publisher no longer reads "Pending validation".

The release builds and checks all four packages before packing. Its blocking
dependency-floor check uses npm's minimum client and React, or, with
`--allow-unpublished-workspace`, the public packed dependency at that exact version in
this release if npm does not have it yet. Changesets v3 preserves the dependency
order in the packed plan and stops on failure: client/server, then React, then
react-ui. React therefore cannot be published before the client carrying its
imports. A registry error is not treated as an unpublished version.

`pnpm run check:release-dependencies` runs the same `--project` check as PR CI, after
`vp run -r build`. Projection copies the built artifacts and sources, then runs the
installed Changesets CLI with changelog generation, formatting and commits disabled
in the copy only. pnpm's workspace links point at that copy's versioned manifests.
No install or publish runs in the copy, and the working tree's versions and changesets
are untouched. An empty changeset cannot substitute for a required package bump:
if the dependency version stays published, its older npm tarball remains the probe.

## Pull requests

For substantial features, architectural changes, or changes to public APIs,
please open an issue or discussion first so the approach can be aligned before
significant implementation work begins.

Make sure `vp check` and the affected tests pass. A pull request should explain:

- what changed;
- why it changed;
- how it was tested;
- any compatibility or migration impact;
- any new third-party dependency or attribution requirement.

All required CI checks, including the DCO check, must pass before merge.

## Employer or organization-owned contributions

If your employer or another organization owns intellectual-property rights in
your work, you are responsible for confirming that you are authorized to
contribute it to Kaiten under Apache-2.0 and to make the DCO certification.

The DCO does not override your employment agreement or another party's
intellectual-property rights.

## Third-party dependencies and copied material

Before introducing a dependency or copying third-party code, assets, examples,
schemas, documentation, or generated material, verify that its license is
compatible with the way Kaiten is distributed.

Preserve all required copyright, license, attribution, and NOTICE information.
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) says when an entry belongs
there. Each published package ships a copy of it, and the build fails when a copy
differs from the root file. A test (`vp test run scripts`) also holds it against the icons
and the primitives `@kaitencloud/react-ui` copies, so that a new one is a reason to read it.

Do not assume that material found publicly online is available for inclusion in
an Apache-2.0 project.

## AI-assisted contributions

You remain responsible for the provenance and licensing of all material you
submit, including material created with AI-assisted development tools.

Do not submit generated code or content when you cannot reasonably establish
that you have the right to contribute it under the project's terms.

## Code of Conduct

Participation in the Kaiten community is governed by
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Questions

For contribution questions, open a GitHub Discussion or issue in the relevant
Kaiten repository.

## AI wrapper compatibility

AI integrations are separate server-side packages with optional provider peers.
Provider SDKs are development-only dependencies for API/type compatibility tests;
wrappers do not bundle or re-export them. Agent development dependencies include
native CLI distributions but tests must never launch them or use provider auth.
Installed compatibility versions are OpenAI 7.38.0, Anthropic 0.135.0, AI 7.0.143,
Claude Agent 0.3.303, Codex 0.163.0 and Copilot 1.0.22. Peer ranges intentionally
bound the public surface; preview agent 0.x peers are patch-range bounded.
Fixtures use synthetic usage and custom fetch/model doubles, never live providers.
See each integration README for explicit unavailable preflight guarantees.
No extra third-party attribution is required for these externally resolved peers:
no provider material is copied, bundled or distributed by the wrapper packages.

Copilot pulls `koffi@3.2.1`. Its native lifecycle script is explicitly **denied**
with `allowBuilds.koffi: false`, not approved or left undecided. Copilot imports in
the observer and its tests are type-only; tests use synthetic events and never
start the Copilot runtime. These compatibility checks need no native Koffi build.
This repository's policy does not configure a consumer's own Copilot installation.

Use the normal locked install and dependency-order verification, as CI does:

```bash
pnpm install --frozen-lockfile
vp run -r build
vp check
vp run -r test
```

Do not run `pnpm approve-builds` or approve native scripts merely to check wrappers.
The existing esbuild approval is unchanged.
