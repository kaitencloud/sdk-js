---
"@kaitencloud/client": patch
"@kaitencloud/react": patch
---

From Kaiten 26.12.0 on, a customer session names only the entitlements the vendor marked user facing (`userFacing`, which is false by default), and the docs now say so. Under `mode="customer-session"`, `useEntitlementCheck`, `usePaywallTrigger`, `Gate`, `Show` and `Paywall` read any other entitlement as not granted, though the customer holds it, because the portal no longer lists it: mark it user facing, or decide it from your backend with a management token. In development, the warning these hooks print for a slug the portal does not list now names that cause beside a missing grant. The same release leaves hidden entitlements out of a `QuotaExceededError`'s `entitlementSlugs` (possibly empty), of a validated voucher's `boosts` (possibly absent) and of a usage price's `meteredEntitlementSlug`, which the client's README, `STABILITY.md` and JSDoc now describe. An earlier Kaiten lists every entitlement in the portal, internal counters included. The warning's new wording adds about 170 bytes gzip to a bundle that holds every gate, never reached in production.
