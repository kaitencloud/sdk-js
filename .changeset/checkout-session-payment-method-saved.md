---
"@kaitencloud/client": minor
"@kaitencloud/server": minor
---

A checkout session says whether the buyer's payment method is saved with the provider, as the API contract now does: `KaitenApi.CheckoutSession` in the client, and `CheckoutSession` in the server (`Public.getCheckoutSession`, and the session of `Public.confirmCheckoutSession`), gain `paymentMethodSaved`, which Kaiten serves from 26.12.0 on. A session that is `OPEN` with it `true` is one Kaiten completes by itself after the confirm that was to complete it was refused: never start another checkout for that buyer, who would be charged for both.

The client's `CheckoutSession`, as `KaitenAnonymousCheckoutClient.getCheckoutSession` and `confirmCheckout` return it, gains the optional `paymentMethodSaved`, left out when the Kaiten it reads does not serve it. The anonymous checkout double of `@kaitencloud/client/testing` says it from the confirm that finds the setup done, as Kaiten does, and plays a completion that fails once the payment method is saved with `failCompletion(sessionId, error?)`, then Kaiten's own retry of it with `retryCompletion(sessionId)`.
