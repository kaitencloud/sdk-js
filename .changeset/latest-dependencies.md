---
"@kaitencloud/ai-codex": patch
"@kaitencloud/react-ui": patch
---

`@kaitencloud/ai-codex` accepts `@openai/codex-sdk` up to 0.180: the optional peer range is now `>=0.163.0 <0.181.0`, as 0.175.0 to 0.180.0 declare the same `Thread`, `Usage` and `ThreadEvent` types as 0.174.0 (they add new kinds of thread item, which the wrapper passes through unread). `@kaitencloud/react-ui` depends on `@base-ui/react` ^1.10.0, which adds about 1 KB gzip to a bundle that includes `CheckoutFlow` or `AnonymousCheckoutFlow` and nothing to the others; three size budgets rise by as much.
