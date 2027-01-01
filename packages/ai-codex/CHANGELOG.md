# @kaitencloud/ai-codex

## 0.1.4

### Patch Changes

- [#113](https://github.com/kaitencloud/sdk-js/pull/113) [`0c81c1b`](https://github.com/kaitencloud/sdk-js/commit/0c81c1bfe732dba3bd0a8e482a52e498a4aff61f) Thanks [@Lleios](https://github.com/Lleios)! - `@kaitencloud/ai-codex` accepts `@openai/codex-sdk` up to 0.180: the optional peer range is now `>=0.163.0 <0.181.0`, as 0.175.0 to 0.180.0 declare the same `Thread`, `Usage` and `ThreadEvent` types as 0.174.0 (they add new kinds of thread item, which the wrapper passes through unread). `@kaitencloud/react-ui` depends on `@base-ui/react` ^1.10.0, which adds about 1 KB gzip to a bundle that includes `CheckoutFlow` or `AnonymousCheckoutFlow` and nothing to the others; three size budgets rise by as much.

## 0.1.3

### Patch Changes

- [#93](https://github.com/kaitencloud/sdk-js/pull/93) [`c34964f`](https://github.com/kaitencloud/sdk-js/commit/c34964f982be1090e6f076378ff6cef8bdceb959) Thanks [@dependabot](https://github.com/apps/dependabot)! - `@kaitencloud/ai-codex` accepts `@openai/codex-sdk` up to 0.174: the optional peer range is now `>=0.163.0 <0.175.0`, as 0.173.0 and 0.174.0 declare the same `Thread`, `Usage` and `ThreadEvent` types as 0.172.0 (0.174.0 only adds `"indexed"` to `WebSearchMode`, which the wrapper does not use).

## 0.1.2

### Patch Changes

- [#71](https://github.com/kaitencloud/sdk-js/pull/71) [`323fdac`](https://github.com/kaitencloud/sdk-js/commit/323fdac3024cdfccd37ea1fc9cbde047f7a8c015) Thanks [@dependabot](https://github.com/apps/dependabot)! - `@kaitencloud/ai-codex` accepts `@openai/codex-sdk` up to 0.172: the optional peer range is now `>=0.163.0 <0.173.0`, as 0.172.0 declares the same `Thread`, `Usage` and `ThreadEvent` types as 0.169.0. `@kaitencloud/react-ui` depends on `tailwind-merge` ^3.7.1, which adds about 300 bytes gzip to each of its bundles.

## 0.1.1

### Patch Changes

- [#54](https://github.com/kaitencloud/sdk-js/pull/54) [`03cddb1`](https://github.com/kaitencloud/sdk-js/commit/03cddb17a8946e7a71c0dbf8500ae18bac40ad41) Thanks [@Lleios](https://github.com/Lleios)! - Published by the release workflow, with npm provenance, a git tag and a GitHub release. The code is unchanged from 0.1.0.

## 0.1.0

First release, on npm under the Apache License 2.0. Prompt-level gating for the Codex SDK. `wrapCodexThread(thread, { kaiten, instance, entitlement, model })` reserves credits once before each prompt a thread runs (`run`, `runStreamed`) and commits the prompt's total usage. A Codex prompt can make several model calls inside; they are not gated one by one.

- Needs `@kaitencloud/client` 2.0 or later, whose `ai` API it calls, and Kaiten 26.11.3 or later. AI credits stay off until they are enabled on the platform. Server-side only, Node.js 22.12 or later.
- `@openai/codex-sdk` (`>=0.163.0 <0.170.0`) is an optional peer, never imported at runtime.
- A refused reservation stops the prompt before it runs, and a commit that fails never replaces the thread's result.
- An entitlement that is not an AI credit pool throws `NotAnAiCreditPoolError`. An API that predates AI credits is logged once, and the calls go on unreported.
- `vendorCost` reads what the provider charged off its answer, as an exact decimal string in USD, recorded beside the cost Kaiten computes; it never changes the credits charged, and the package never computes one. `onCommitError(error, failed)` receives a commit that failed after its retries, with `failed.retry()` to resend it byte for byte; without it the failure is logged.
- A failure in the middle of a stream is `PROVIDER_ERROR`.
