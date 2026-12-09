---
"@kaitencloud/client": minor
"@kaitencloud/react": minor
---

What an entitlement's limit applies to. A snapshot entitlement (`ResolvedEntitlement.limitScope`) and a plan's entitlement in the catalogue (`PlanEntitlement.limitScope`) say `"INSTANCE"` or `"RESOURCE"`, so a page can say "10 seats per workspace" and a host can tell whether a report needs a `resourceKey`. The GraphQL snapshot and catalogue read it from the entitlement's definition, and a customer session's portal says it by whether an entitlement carries a `resources` summary. Kaiten 26.12.0 is the first release to serve it: against an older one it is absent, as on the REST composition. Read its absence as "not known". `EntitlementLimitScope` is exported by both packages.

A Kaiten older than 26.12.0 refuses a GraphQL document that names a field it does not know, `resources` and `limitScope` among them: the snapshot and the catalogue then ask once more without them, once for the client's lifetime.

Every bundle that builds a `KaitenClient` grows by 0.15 to 0.2 KB gzip for it.
