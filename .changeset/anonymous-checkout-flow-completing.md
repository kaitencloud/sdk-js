---
"@kaitencloud/react-ui": minor
---

`AnonymousCheckoutFlow` draws a checkout that Kaiten is completing by itself (the step `completing` of `useAnonymousCheckout`, with Kaiten 26.12.0 or later): it says the payment method is saved and the order is being finished, and offers nothing, neither "Cancel" nor a new start, since a second checkout would charge the visitor twice. Once the wait gives up, it says the order may already be paid and to get in touch before starting another (`completion_pending`). Its words are in every language pack, and a pack written before them says them in English. A step a later `@kaitencloud/react` adds is drawn as a wait, never as the form that starts a checkout.
