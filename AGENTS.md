<!--VITE PLUS START-->

# Using Vite+, the Unified Toolchain for the Web

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Imports

Import `defineConfig` from `vite-plus` in `vite.config.ts`. Import test APIs (`describe`, `it`/`test`, `expect`, `vi`, hooks) from `vite-plus/test`, not from `vitest` or `@jest/globals`. A single `vite-plus` install provides them; `vp test` resolves its bundled Vitest 5 even if `vitest` is not in `package.json`, so run `tsc` and `vp lint` to catch leftover `vitest` imports that npm hoisting masks.

- Keep test configuration in the `test` block of `vite.config.ts` and remove `vitest.config.*` — Vitest loads `vitest.config.*` before `vite.config.ts` and ignores `test` settings in `vite.config.ts` while it exists.
- Custom matchers (`expect.extend`): declare methods directly on `interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown>` inside `declare module 'vite-plus/test'` with `import 'vite-plus/test'`. Keeping `declare module 'vitest'` requires a direct `vitest` dependency pinned to Vite+'s exact bundled version. Return `R` for synchronous matchers and `Promise<void>` for asynchronous matchers. Avoid legacy `Assertion<T>` declarations that return the received type, `unknown` or `any`. Keep generic defaults identical or `tsc` reports `TS2428`.
- Register jest-dom matchers with `import '@testing-library/jest-dom/vitest'` in a file listed in `test.setupFiles` or in each test file that uses them. The root entry targets Jest. For type checking, include the TypeScript setup file in `tsconfig.json` or add `@testing-library/jest-dom/vitest` to `compilerOptions.types`. The `types` entry loads declarations only. With jest-dom `<8` or `TS2428`/`TS2320` in `node_modules` `.d.ts` files, set `skipLibCheck: true` and verify matcher types in `.ts` files with `@ts-expect-error` probes. For global test types without a direct `vitest` dependency, use `"vite-plus/test/globals"` in `tsconfig.json` `types` instead of `"vitest/globals"`.
- Migrating from Jest? Follow `node_modules/vite-plus/docs/guide/migrate-jest.md`: `vp migrate` does not convert Jest tests or config. Move `jest.config.*` into `test` in `vite.config.ts` (merge `setupFiles` + `setupFilesAfterEnv` into `test.setupFiles`), convert `jest.*` to `vi` from `vite-plus/test`, rewrite `moduleNameMapper` aliases/extension regexes (anchor with `^.*` and absolute paths), remove `'jest'` from `tsconfig` `types`, and uninstall `jest`, `ts-jest`/`babel-jest`, `@types/jest`, and `jest-environment-*`.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

<!--VITE PLUS END-->

## Repo gotchas

- **Build before you check or test, in dependency order.** The packages resolve each
  other through their built `dist/`, never their sources, so any verification run
  before a rebuild compares new source against the _previous_ build and passes on
  stale types:

  ```
  vp run -r build && vp check && vp test
  ```

  `packages/react` is checked and tested against the **built `dist/`** of `client`,
  `packages/react-ui` against that of `react`, and `examples/node` and
  `examples/react-vite` against those of the packages they use (their `exports` only
  point at `dist/`), so every hop needs the rebuild. A regenerated contract is the
  usual way to get caught: the type errors it causes stay invisible until the next
  build.

  `vp test` at the root runs every package's unit suites. `vp run -r test`, which CI
  runs, also runs react-ui's Storybook stories in Chromium.

- The API contracts live in `contracts/`: `openapi.yaml` feeds the generated REST clients of `@kaitencloud/client` and `@kaitencloud/server` (`vp run generate` in each package), and `schema.graphql` feeds the client GraphQL codegen (`packages/client/codegen.ts`, `vp run generate-graphql`). Both are committed snapshots of what the Kaiten API publishes; never edit them or the generated code by hand. `node scripts/check-graphql-drift.mjs` asserts that the shipped operations in `documents.ts` still validate against the snapshot (always hard-fails), and that the snapshot matches the API's schema, which it must be able to read: `KAITEN_GRAPHQL_SCHEMA`, `KAITEN_PATH` for a checkout of kaiten, or else `@kaitencloud/graphql-schema@latest` from npm. `--operations-only` runs the first check alone.
- **Every JavaScript and TypeScript file opens with the license header**, two `//`
  lines (after a `#!` line, if any). `node scripts/check-license-headers.mjs` fails
  `lint` on a file without it and `--fix` adds it to hand-written files; the
  generators write it into generated ones, so regenerate those instead.
- `examples/storefront` has a backend of its own, a stand-in for Kaiten, and Playwright tests that
  serve its **build**: `vp run -r build`, then `pnpm run test:e2e` in the example (`pnpm run`, not `vp run`: `vp run` hides the
  shell's variables from a script, and the live project reads them). `vp test` there
  runs its unit tests, which hold the stand-in to the API contract. Its `tests/environment.test.ts` holds the
  shell clean itself and needs the six storefront variables unset or run by `vp test`: under `vp run`
  with them exported empty, 11 of its tests fail (the `.env` files they write are no longer read),
  though nothing in the storefront is wrong. Run those tests with `vp test` in the example. `vp test` at the root leaves
  `e2e/` out, since those files are Playwright's.
- `packages/client/tests/compat/consumer-1.0.ts` is an application written against
  `@kaitencloud/client` 1.0.0. `node scripts/check-compat-1.0.mjs` compiles it against
  the published 1.0.0 and against the build of this tree. It remains unchanged and compiles against its published 1.0.0 tarball. The
  intentional 2.0 OpenFeature policy removes direct flag evaluation with no alias:
  the checker now uses `tests/compat-current` for current management consumers
  and requires major-release metadata. Never rewrite the historical fixture.
- A script that reads npm names the registry itself (`scripts/lib/npm-package.mjs`),
  the scope included: a user-level mapping of `@kaitencloud` to another registry
  outranks `--registry`. Do the same in a new one, and unpack tarballs rather than
  install them, so that no package's script runs.
- The tests of the scripts live in `scripts/tests` and run from the root with
  `vp test run scripts`, after the build.
- `pnpm run check:release-dependencies` projects Changesets' versioning in a temporary
  copy of the built tree and checks React → client and React UI → React at their
  minimum versions. Never fix a missing export by blindly substituting a local
  package: a published floor must use npm's tarball. The Release workflow allows
  only an exact public same-release tarball for an unpublished workspace floor.
- **Vite+ owns the Vite and Vitest versions.** Never bump `vite`, `vitest` or a
  `@vitest/*` package by itself: upgrade `vite-plus` as CONTRIBUTING.md describes, and
  `node scripts/check-version-invariants.mjs` checks that the pins agree.
- `@kaitencloud/react-ui` inlines the design tokens of `@kaitencloud/theme`, a published package pinned in its `devDependencies`. Token values are not edited in this repository.
- react-ui's visual baselines (`tests/visual/__screenshots__/*-linux.png`) are rendered in CI's Playwright container, never on a developer machine: `vp run baselines:update` dispatches the workflow that regenerates them.
