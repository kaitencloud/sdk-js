---
"@kaitencloud/client": minor
"@kaitencloud/server": minor
---

The generated clients follow the API contract's OAuth connection to a payment provider, which a deployment may offer beside a pasted key. `BillingProvider` says how the connection was made (`connectionKind`), whether an OAuth connection was lost (`connectionLost`) and in which modes the deployment offers one (`oauth`, a `ProviderOAuth`); `ConnectorState` carries the connection itself (`oauth`, a `ConnectorOAuth`). The fields added to existing types are optional.

- A new webhook event, `com.kaiten.billing_provider.v1.connection_lost`, says that an OAuth connection stopped working and why (`OnBillingProviderConnectionLostWebhookPayload`, whose `data` is a `ConnectionLostDelivered`). It joins `KaitenWebhookEvent` and `KaitenWebhookType` in the server: an exhaustive `switch` on the event's `type` has one more case to handle. The connected and disconnected events carry `connectionKind` too.
- `confirmCheckoutSession` documents one more refusal, 409 `ConfirmCheckoutSession.OwnerLimitReached`.
- The API sends these fields, this event and this refusal from Kaiten 26.12.3.
