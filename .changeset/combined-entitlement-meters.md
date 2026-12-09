---
"@kaitencloud/react-ui": patch
---

A combined entitlement, the weighted sum of other entitlements that Kaiten computes for display and never enforces, no longer reads as over its limit while its sources still accept usage. With the licensing snapshot of `mode="authenticated"`, `LicenseUsage`, `BillingSummary`, `EntitlementStatusBar` and the customer portal's usage section take its state from its sources: past its summed grant it is inside an allowance, at or over the limit only once every source is, and near it as soon as one source is near or past its own limit. With `@kaitencloud/client` reading its definition, a combined entitlement the vendor keeps internal (`userFacing: false`) is no longer listed, and one it shows has its name and unit instead of its slug. A customer session's portal does not say that an entitlement is combined, so under `mode="customer-session"` it still reads as an ordinary quota.
