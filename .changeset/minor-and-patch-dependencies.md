---
"@kaitencloud/ai-codex": patch
"@kaitencloud/react-ui": patch
---

`@kaitencloud/ai-codex` accepts `@openai/codex-sdk` up to 0.172: the optional peer range is now `>=0.163.0 <0.173.0`, as 0.172.0 declares the same `Thread`, `Usage` and `ThreadEvent` types as 0.169.0. `@kaitencloud/react-ui` depends on `tailwind-merge` ^3.7.1, which adds about 300 bytes gzip to each of its bundles; two size budgets rise by 350 bytes.
