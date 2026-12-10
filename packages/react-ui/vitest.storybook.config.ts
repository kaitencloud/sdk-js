// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { fileURLToPath } from "node:url";

import { storybookTest } from "@storybook/addon-vitest/vitest-plugin";
import { defineConfig } from "vite-plus/test/config";
import { playwright } from "vite-plus/test/browser-playwright";

const dirname = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  plugins: [storybookTest({ configDir: `${dirname}.storybook` })],
  test: {
    name: "storybook",
    browser: {
      enabled: true,
      headless: true,
      // The size every story is drawn at, 1200x900, as Storybook sets it. Since
      // addon-vitest 11, which supports Vitest 5, Storybook sizes the viewport itself;
      // the same value here keeps the stories' size independent of the addon.
      viewport: { width: 1200, height: 900 },
      provider: playwright(),
      instances: [{ browser: "chromium" }],
    },
  },
});
