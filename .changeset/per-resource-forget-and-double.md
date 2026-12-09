---
"@kaitencloud/client": minor
---

Forget a resource's counter, and a testing double that models resources. `usage.deleteResource(instance, entitlement, resourceKey)` (and `deleteInstanceEntitlementResource`) forgets one resource's counter once the object it counted for is deleted, which frees its place under the ceiling of resources of an instance; it is safe to repeat, needs `write:instances`, and refuses a malformed key before anything is sent.

`createMockKaitenClient` takes `resources` to seed counters, lists them (`listInstanceEntitlementResources`, in key order, a page at a time) and forgets them (`deleteInstanceEntitlementResource`), and its counters outlive `setSnapshot`. It refuses what the API refuses, with the same 422 and code, once it knows how an entitlement counts: a report without a `resourceKey` on one that counts per resource (`ResourceKeyRequired`), and on one that counts per instance a report with one (`ResourceKeyNotAllowed`) or a read, list or deletion of a resource (`NotPerResource`); a malformed key is refused as the client refuses it. `ResolvedEntitlement` gains an optional `limitScope` the double reads. A test that reported on the same entitlement with and without a `resourceKey` now gets the refusal the API would answer.

The client README lists the refusals of per-resource entitlements and how to forget a resource, and the server README the `resourceKey` filter of the usage history and its exports (Kaiten 26.12.0 or later).

Every bundle that builds a `KaitenClient` grows by 0.05 to 0.1 KB gzip for it; the size budgets rise by as much.
