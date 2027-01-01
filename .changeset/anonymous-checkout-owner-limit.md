---
"@kaitencloud/react": minor
---

`useAnonymousCheckout` names one more refusal. A confirm refused with 409 `ConfirmCheckoutSession.OwnerLimitReached`, which Kaiten answers from 26.12.3 on when the email address already owns as many organizations on its free Starter plan as one address may, is now the `problem` `owner_limit_reached`. It was `other` until then, whose usual message asks to try again, which cannot help: the visitor uses an organization they already have, or contacts the vendor.

- A new member of `AnonymousCheckoutProblem` is a minor change, by the rule STABILITY.md sets for the unions that grow: it comes out of `other`, so a host that handles `other`, or keeps a `default` branch, goes on as before. A `switch` that ends in an exhaustiveness check has one more case to handle.
- `KaitenAnonymousCheckoutWords` gains the optional `ownerLimitReached`, which the French, German and Spanish packs carry.
