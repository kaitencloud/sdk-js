// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { defineConfig } from "vite-plus";

export default defineConfig({
  staged: {
    "*.{ts,tsx,js,jsx,mjs,cjs,json,jsonc,css,md,yml,yaml}": "vp check --fix",
  },
  fmt: {
    // `contracts/` holds verbatim copies of the API's contracts: `openapi.yaml`
    // (`vp run sync-openapi`) and `schema.graphql`, printed in a canonical form
    // (`node scripts/sync-graphql-schema.mjs`). Keeping them byte-identical to
    // their source is what makes the drift checks reliable diffs — formatting
    // them would make every sync look like a change. Treat them like the
    // generated clients (lint-ignored below): synced artifacts, not
    // hand-authored source. `DCO.md` is the Developer Certificate of Origin,
    // whose own terms allow verbatim copies only; the formatter would re-indent
    // its clauses.
    ignorePatterns: ["**/dist/**", "**/storybook-static/**", "contracts/**", "DCO.md"],
  },
  lint: {
    ignorePatterns: [
      "**/dist/**",
      "**/storybook-static/**",
      "packages/client/src/core/generated/**",
      "packages/server/src/generated/**",
      "src/generated/**",
      // Immutable 1.0 consumers are checked against their published tarball.
      "packages/client/tests/compat/**",
      "packages/client/tests/compat-1.0.test.ts",
    ],
    options: { typeAware: true, typeCheck: true },
  },
  run: {
    cache: true,
  },
  test: {
    // The host's time zone is an input of the suites that write a day as text ("Trial
    // ends on Nov 2, 2026"): CI's runner is in UTC, a laptop is not. A bare `vp test` at
    // the root does not read the per-package configs, so the zone is pinned here as well
    // as in `packages/react-ui/vitest.unit.config.ts`. A test of a zone sets its own.
    env: { TZ: "UTC" },
    // `tests/visual/` and `tests/layout/` are owned by the Playwright runner
    // (visual regression and layout invariants), and so is `e2e/` (the storefront's
    // end-to-end tests): their *.spec.ts files import `@playwright/test`, not Vitest.
    // The per-package unit project (packages/react-ui/vitest.unit.config.ts) and the
    // storefront's own config already leave them out, but a bare `vp test` at the
    // workspace root falls back to the default glob and would otherwise sweep them
    // in. Keep them out here too.
    //
    // `.claude/worktrees/` holds full checkouts of this repo made by agent
    // sessions. The root glob swept them in and collected a second copy of every
    // suite, against a different revision and without that checkout's installed
    // dependencies -- so they failed at import ("Vitest failed to find the
    // current suite", "Cannot read properties of undefined") and `vp test`
    // reported ~19 failed files that no source change could ever fix. They were
    // read as harness flakiness for weeks. A worktree is a checkout, not part of
    // this one.
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/tests/visual/**",
      "**/tests/layout/**",
      "**/e2e/**",
      "**/.claude/worktrees/**",
    ],
  },
});
