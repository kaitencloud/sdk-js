---
"@kaitencloud/react": minor
"@kaitencloud/react-ui": minor
---

The meters say when their figure is one resource's. On an entitlement that counts per resource, Kaiten reads the usage as the fullest resource's counter; `LicenseUsage`, `UsageMeters`, `BillingSummary`, `EntitlementStatusBar` and `Paywall` (without a `resourceKey`) now say beside that figure that it is the fullest of how many resources, and how many are at the limit, from the row's `resources` summary. The status bar says it in its meter's accessible name and tooltip. The words are `localization.usageMeters.perResource(count, atLimit)`, in the four locale packs. Nothing changes for an entitlement that counts per instance.
