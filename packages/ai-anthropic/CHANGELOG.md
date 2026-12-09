# @kaitencloud/ai-anthropic

## 0.1.2

### Patch Changes

- [#62](https://github.com/kaitencloud/sdk-js/pull/62) [`27b8cf8`](https://github.com/kaitencloud/sdk-js/commit/27b8cf85deb77e04a0dff6114f6f71167a5f1163) Thanks [@dependabot](https://github.com/apps/dependabot)! - Accept `@anthropic-ai/sdk` 1.x: the optional peer range is now `>=0.100.0 <2.0.0`. `wrapAnthropic` reads `messages.create` and `messages.stream` as it did on 0.x, and its tests run against 1.8.0.

## 0.1.1

### Patch Changes

- [#54](https://github.com/kaitencloud/sdk-js/pull/54) [`03cddb1`](https://github.com/kaitencloud/sdk-js/commit/03cddb17a8946e7a71c0dbf8500ae18bac40ad41) Thanks [@Lleios](https://github.com/Lleios)! - Published by the release workflow, with npm provenance, a git tag and a GitHub release. The code is unchanged from 0.1.0.

## 0.1.0

First release, on npm under the Apache License 2.0. Kaiten AI credits for the Anthropic SDK. `wrapAnthropic(anthropic, { kaiten, instance, entitlement })` reserves credits before `messages.create` and `messages.stream`, then commits the input, cache and output usage.

- Needs `@kaitencloud/client` 2.0 or later, whose `ai` API it calls, and Kaiten 26.11.3 or later. AI credits stay off until they are enabled on the platform. Server-side only, Node.js 22.12 or later.
- `@anthropic-ai/sdk` (`>=0.100.0 <1`) is an optional peer, never imported at runtime.
- A refused reservation stops the call before the provider runs, and a commit that fails never replaces the provider's result.
- An entitlement that is not an AI credit pool throws `NotAnAiCreditPoolError`. An API that predates AI credits is logged once, and the calls go on unreported.
- `vendorCost` reads what the provider charged off its answer, as an exact decimal string in USD, recorded beside the cost Kaiten computes; it never changes the credits charged, and the package never computes one. `onCommitError(error, failed)` receives a commit that failed after its retries, with `failed.retry()` to resend it byte for byte; without it the failure is logged.
- A stream the provider answered is never settled `NOT_SENT`, even when closed before its first event; a cancellation is `CUSTOMER_ERROR` and a timeout `PROVIDER_ERROR`.
