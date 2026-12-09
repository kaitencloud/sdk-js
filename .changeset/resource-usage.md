---
"@kaitencloud/client": minor
"@kaitencloud/react": minor
---

Per-resource entitlements in the hand-written APIs (Kaiten 26.12.0 or later). An entitlement whose `limitScope` is `RESOURCE` keeps one counter per resource of an instance, each measured against its limit.

`@kaitencloud/client`: `reportUsage` takes a `resourceKey` and reports on that resource's counter, with the same body, idempotency key, retries and errors; a malformed key, `.` and `..` included, is refused before anything is sent. `usage.getResource` (and `getInstanceEntitlementResourceUsage`) reads one resource's counter, and `usage.listResources` a page of the resources that hold one. A snapshot entitlement carries `resources: { count, atLimit }`, read over GraphQL, REST and a customer session's portal; against a Kaiten that predates per-resource entitlements, the client asks for the GraphQL snapshot without it, once that server has said it does not know the field, and the summary is absent. `KaitenClientLike` gains the optional `getInstanceEntitlementResourceUsage`, the one exception in this release to `STABILITY.md`'s promise that an interface you implement gains no member: an implementation without it still satisfies the interface, and `useUsage(slug, { resourceKey })` with it sends nothing and says why on `error`. The testing double keeps one counter per resource.

`@kaitencloud/react`: `useUsage(slug, { resourceKey })` reads one resource's counter, under `mode="authenticated"`; a row of `useUsage` carries `resources`. `useReportUsage` takes a `resourceKey` through its input: it does not bump the meter for it, and the answer becomes what `useUsage(slug, { resourceKey })` reads.

Every bundle that builds a `KaitenClient` grows by about 0.5 KB gzip for it (0.8 to 0.9 KB for the whole packages).
