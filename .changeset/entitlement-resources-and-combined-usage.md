---
"@kaitencloud/client": minor
"@kaitencloud/server": minor
---

The generated clients follow the API contract's per-resource and combined entitlements. A `RESOURCE` entitlement keeps one counter per resource of an instance: `listEntitlementResources`, `getEntitlementResourceUsageMetrics`, `reportEntitlementResourceUsageMetric` and `deleteEntitlementResource` read, report and delete those counters (`KaitenApi` in the client, the `Instances` class in the server). An entitlement now says what its limit applies to (`limitScope`) and where its usage comes from (`usageSource`), and a `COMBINED_USAGE` entitlement names the entitlements it sums with their weights (`sources`). The server's webhook events gain the one sent when a resource's counter is deleted.
