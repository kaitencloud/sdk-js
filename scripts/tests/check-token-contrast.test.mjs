// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// The focus-indicator part of scripts/check-token-contrast.mjs, tried on a component of its own: the
// script reads the repository it stands in, so each case puts a copy of it in a small one.

import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, expect, test } from "vite-plus/test";

import { repoRoot } from "../lib/npm-package.mjs";

/** The installed `@kaitencloud/theme`, whose tokens the script reads. */
const theme = resolve(
  dirname(
    createRequire(join(repoRoot, "packages/react-ui/package.json")).resolve(
      "@kaitencloud/theme/global.css",
    ),
  ),
  "..",
);

const trees = [];

afterEach(() => {
  for (const tree of trees.splice(0)) rmSync(tree, { recursive: true, force: true });
});

/** Runs the script on a repository whose components are this one file. */
function check(component) {
  const tree = realpathSync(mkdtempSync(join(tmpdir(), "kaiten-contrast-test-")));
  trees.push(tree);
  const ui = join(tree, "packages/react-ui");
  mkdirSync(join(ui, "src"), { recursive: true });
  mkdirSync(join(ui, "node_modules/@kaitencloud"), { recursive: true });
  mkdirSync(join(tree, "scripts"));
  symlinkSync(theme, join(ui, "node_modules/@kaitencloud/theme"));
  writeFileSync(join(ui, "package.json"), "{}");
  writeFileSync(join(ui, "src/control.tsx"), component);
  const script = join(tree, "scripts/check-token-contrast.mjs");
  cpSync(join(repoRoot, "scripts/check-token-contrast.mjs"), script);
  return spawnSync(process.execPath, [script], { encoding: "utf8" });
}

test("a translucent focus ring fails, in a class list that holds quotes too", () => {
  const result = check(
    `const c = "[&_svg:not([class*='size-'])]:size-4 outline-none focus-visible:ring-ring/50";`,
  );

  expect(result.stderr).toContain("focus-visible:ring-ring/50");
  expect(result.stderr).toContain("on muted");
  expect(result.status).toBe(1);
});

test("a strength written as an arbitrary value is read, and fails too", () => {
  const result = check(`const c = "focus-visible:ring-ring/[0.5]";`);

  expect(result.stderr).toContain("focus-visible:ring-ring/[0.5]");
  expect(result.status).toBe(1);
});

test("a strength keeps its value before punctuation, and an important ring is read", () => {
  const quoted = check(
    `// A ring at full strength (focus-visible:ring-ring/100), quoted in prose.`,
  );
  const important = check(`const c = "focus-visible:!ring-ring/50";`);

  expect(quoted.status).toBe(0);
  expect(important.stderr).toContain("ring-ring/50");
  expect(important.status).toBe(1);
});

test("a focus ring of the dark theme is measured in dark only", () => {
  const result = check(`const c = "dark:focus-visible:ring-destructive/40";`);

  expect(result.stderr).toContain("dark:focus-visible:ring-destructive/40");
  expect(result.stderr).not.toMatch(/^\s*light/m);
  expect(result.status).toBe(1);
});

test("a card's translucent ring for the control it holds fails too", () => {
  const result = check(`const c = "has-[:focus-visible]:ring-ktn-primary/50";`);

  expect(result.stderr).toContain("has-[:focus-visible]:ring-ktn-primary/50");
  expect(result.status).toBe(1);
});

test("the ring colour at full strength passes, and a selection halo is not read", () => {
  const result = check(
    `const c = "focus-visible:outline-ring has-data-checked:ring-ktn-primary/20";`,
  );

  expect(result.stderr).toBe("");
  expect(result.stdout).toContain("1 focus indicator class(es)");
  expect(result.status).toBe(0);
});
