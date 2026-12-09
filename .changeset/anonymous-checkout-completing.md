---
"@kaitencloud/react": minor
---

`useAnonymousCheckout` no longer offers to start over a checkout that Kaiten is completing by itself. When the confirm made after the payment provider's page is refused once the payment method is saved (the provider refused Kaiten's call, say), Kaiten keeps the session open and retries the completion on its own: the hook used to put the visitor back on the step the confirm was made from with an `other` problem, where a new start would have charged them a second time once the first checkout completed.

The hook now reads the session after a refused confirm. One that has closed, or waits for its payment, goes on as it does after a confirm. One that is `OPEN` with `paymentMethodSaved` is in the new step `completing`: it is read on the schedule of a payment (`pollIntervalMs`, `giveUpAfterMs`) until it settles, `reset()` does nothing there (with a warning on the console in development), and the result's new `canReset` says whether `reset()` starts over, in every step. The address names the session meanwhile, so that a page reloaded, the one that opened the provider's page in a popup included, finds the checkout again. Once the wait gives up, `problem` is the new `completion_pending`: it may already be paid, and the buyer gets in touch with the vendor before starting another. A Kaiten older than 26.12.0, which does not serve `paymentMethodSaved`, leaves the refusal as it was.

`KaitenAnonymousCheckoutWords` gains the optional `completing`, `completingAdvice` and `completionPending`, which the French, German and Spanish packs carry.
