// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { defineConfig, devices } from "@playwright/test";

/**
 * Visual regression for Storybook stories.
 *
 * Run locally with:
 *   pnpm test:visual                # assumes `pnpm build-storybook` already ran
 *   pnpm test:visual:update         # accept new baselines
 *
 * CI runs `vp run build-storybook` first, then this config serves the
 * `storybook-static/` directory and screenshots a curated allowlist of stories
 * (see `tests/visual/visual.spec.ts`).
 *
 * Baselines live under `tests/visual/__screenshots__/`. They are platform-
 * sensitive (Chromium on Linux); we only commit the Linux baseline since CI is
 * the source of truth — local diffs against macOS/Windows are not committed.
 */
export default defineConfig({
  testDir: "tests/visual",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  // The total, shared by the projects. The screenshots hold themselves to one worker
  // below; the layout invariants take every worker there is. CI's runner has four
  // vCPUs; locally, Playwright's default (half the cores) applies.
  workers: process.env.CI ? 4 : undefined,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    // The port `webServer` below reads from its server: each worker loads this file after that.
    baseURL: `http://127.0.0.1:${process.env.REACT_UI_TEST_PORT}`,
    trace: "retain-on-failure",
    video: "off",
    screenshot: "off",
    deviceScaleFactor: 1,
    viewport: { width: 1280, height: 800 },
    ignoreHTTPSErrors: true,
    colorScheme: "light",
    locale: "en-US",
    timezoneId: "UTC",
  },
  expect: {
    toHaveScreenshot: {
      // An absolute count, not a ratio of the page. Every screenshot is the full page at
      // 1280x720 or more, and a component fills a corner of it: 1% of 1280x720 is 9,216
      // pixels, more than the whole of the smaller components, so one could vanish and the
      // test still pass. Once the comparator has discounted anti-aliasing and near-white
      // fills, erasing the smallest component changes about 490 pixels and moving it by 2
      // pixels about 430, while a story rendered again in CI's image differs by none. When a
      // browser upgrade moves pixels, regenerate the baselines (`vp run baselines:update`)
      // rather than raise this, and never raise it to about 430, where a component moved by
      // 2 pixels would pass.
      maxDiffPixels: 200,
      animations: "disabled",
      caret: "hide",
      scale: "css",
    },
  },
  projects: [
    {
      name: "chromium",
      testDir: "tests/visual",
      // One browser at a time, as these baselines were recorded: a screenshot taken
      // while other pages compete for the CPU is one more source of drift.
      workers: 1,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      /**
       * Layout invariants (`tests/layout`) — container width in, overflow out.
       *
       * Its own project rather than another file under `tests/visual`, because the two
       * suites differ in the way that matters for where they can run: a screenshot is
       * a bitmap and drifts with font rasterisation, so its baselines are Linux-only
       * and CI owns them. An overflow is an integer. It is the same integer on macOS
       * and on the CI runner, so this project needs no baselines, has nothing to
       * update, and is meant to be run locally — `vp run test:layout`.
       *
       * For the same reason it runs in parallel, test by test: each case opens its own
       * page on the static Storybook and measures integers, so neither the order nor a
       * busy CPU can change what it reads. Serial, its ~590 cases took 11.5 minutes of CI.
       */
      name: "layout",
      testDir: "tests/layout",
      fullyParallel: true,
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    // Port 0: the system gives a free one, and the server prints it. A fixed port would let a run
    // measure whatever already listens there: a Storybook in development, another checkout's build.
    command: "node scripts/serve-storybook.mjs storybook-static 0",
    // Kept in the environment as REACT_UI_TEST_PORT, for the workers.
    wait: { stdout: /http:\/\/127\.0\.0\.1:(?<react_ui_test_port>\d+)/ },
    timeout: 30_000,
    stdout: "ignore",
    stderr: "pipe",
  },
  // Baselines are platform-sensitive (sub-pixel AA differs between macOS/Linux).
  // The Linux CI runner owns the authoritative `*-linux.png` baselines; `*-darwin.png`
  // are dev-local (gitignored, see __screenshots__/.gitignore) because they drift
  // per macOS machine/version and CI never validates them. macOS devs
  // regenerate their own with `--update-snapshots` as needed.
  snapshotPathTemplate: "{testDir}/__screenshots__/{arg}-{platform}{ext}",
});
