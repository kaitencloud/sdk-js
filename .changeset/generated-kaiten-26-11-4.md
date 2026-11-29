---
"@kaitencloud/client": minor
"@kaitencloud/server": minor
---

The API contract is synced with Kaiten 26.11.4 (`@kaitencloud/openapi` 4.4.0). `TargetingContextNode` gains an optional `knownValues`, a list of `TargetingKnownValue` (a `value`, with an optional `label` and `description`): the values a string fact is usually compared with, such as the organization's plans, license versions and deployment zones, as `KaitenApi.getTargetingContext` in the client and `Featureflags.getTargetingContext` in the server return them. `activateConnector` and `updateConnectorSettings` (`Connectors` in the server) can answer a 409 `ActivateConnector.EntitlementLimitReached` when the organization already has as many active connectors as its license allows, and `updateConnectorSettings` a 503 with `Retry-After` when a payment provider could not be reached; their generated error types carry them.
