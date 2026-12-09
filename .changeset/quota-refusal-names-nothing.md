---
"@kaitencloud/react": patch
"@kaitencloud/react-ui": patch
---

`CheckoutFlow` and `CheckoutSummary` no longer print "…above what this plan includes: . Choose a larger plan" when a checkout refused for its quota names no entitlement, which Kaiten 26.12.0 and later do when every entitlement over the plan is hidden from the customer. They say the usage is over the plan without a list, with the new optional word `quotaExceededUnnamed` of `KaitenCheckoutWords`, which every language pack carries; a pack written before it says the English one.
