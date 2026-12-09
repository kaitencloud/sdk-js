---
"@kaitencloud/react": minor
"@kaitencloud/react-ui": minor
---

Check one resource of an entitlement that counts per resource. `useEntitlementCheck`, `usePaywallTrigger`, `Gate`, `Show` and react-ui's `Paywall` take an optional `resourceKey`: `allowed`, `current`, `remaining` and `percentage` are then that resource's counter against the entitlement's limit, and `EntitlementCheckResult.resourceKey` names it. A resource nothing was reported for reads 0, so the check before creating one works. The read is shared with `useUsage(slug, { resourceKey })`, and `useReportUsage`'s answer for that resource moves it with no request of its own. It needs `mode="authenticated"`; where the resource cannot be read (another mode, an older client, a failed read, an entitlement that counts per instance) the check keeps the entitlement's own row and says why on `error`.

Without a `resourceKey` nothing changes: such an entitlement is decided on its highest counter, as Kaiten reads it, so once one resource is full the gates refuse for every resource. The README now says so.

Every bundle that holds the checks grows by about 0.55 KB gzip (the `Paywall` by 0.6 KB, with the meters' words), and one that holds only the provider by 0.05 to 0.15 KB for those words; the size budgets rise by as much.
