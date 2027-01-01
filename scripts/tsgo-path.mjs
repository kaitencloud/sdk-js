// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// The workspace root's TypeScript 7, whose API emits the declarations in tsdown's `tsgo`
// step. Left to itself, tsdown resolves `typescript` from the vite-plus instance that
// runs the build: `vp run -r build` runs every package through the root's, and a
// package built on its own uses its own, which is TypeScript 6 in the two packages
// that run openapi-ts and in react-ui (Storybook's docgen). Resolving it here gives
// every package TypeScript 7's declarations, however it is built.
//
// Plain JavaScript with a hand-written tsgo-path.d.mts: a .ts module imported by a
// package's vite.config.ts joins that package's TypeScript program, and tsgo then
// writes its declaration next to it, outside the package.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const require = createRequire(new URL("../package.json", import.meta.url));
const { version } = require("typescript/package.json");
const [major, minor] = version.split(".").map(Number);
if (major !== 7 || minor < 1) {
  throw new Error(
    `tsdown needs TypeScript 7.1 or later, but the workspace root installs ${version}`,
  );
}

export const tsgoModuleUrl = pathToFileURL(require.resolve("typescript")).href;
