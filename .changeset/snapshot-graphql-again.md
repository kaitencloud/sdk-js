---
"@kaitencloud/client": patch
---

`getLicensingSnapshot` and `getCatalog` read Kaiten through GraphQL again. Their documents asked for pages of 200 licenses, which Kaiten's GraphQL endpoint refuses as too complex on every release, so both were composed over REST on every call: without the entitlements' icons, units, sale units, groups and `userFacing`, and with `onDegraded` called each time. They now ask for 25 licenses a page, and follow the cursor for the rest, as far as the REST walk reads.

A GraphQL document the API refuses with a 422, because it cannot parse or validate it, now throws a `KaitenError` whose message is the GraphQL errors' messages, where it said `Unknown error`. That is what lets the snapshot recognise a Kaiten older than 26.12.0, which does not know its per-resource summary, and ask again without it.
