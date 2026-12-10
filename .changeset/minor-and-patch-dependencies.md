---
"@kaitencloud/ai-codex": patch
"@kaitencloud/react-ui": patch
---

`@kaitencloud/ai-codex` accepts `@openai/codex-sdk` up to 0.174: the optional peer range is now `>=0.163.0 <0.175.0`, as 0.173.0 and 0.174.0 declare the same `Thread`, `Usage` and `ThreadEvent` types as 0.172.0 (0.174.0 only adds `"indexed"` to `WebSearchMode`, which the wrapper does not use). `@kaitencloud/react-ui` depends on `tailwind-merge` ^3.7.3, which adds about 200 bytes gzip to each of its bundles; six size budgets rise by 200 to 250 bytes.
