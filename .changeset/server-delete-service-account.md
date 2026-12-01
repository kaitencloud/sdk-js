---
"@kaitencloud/client": minor
"@kaitencloud/server": minor
---

`ServiceAccounts.deleteServiceAccount` in the server, and `KaitenApi.deleteServiceAccount` in the client, delete a service account of the organization, as the API contract now does with `DELETE /service-accounts/{serviceAccountSlug}`. Every token the account still holds is revoked with it and stops authenticating at once; what the account wrote keeps it as its author, and its slug can be given to a new account. A slug the organization holds no account under throws a `KaitenError` with the code `ServiceAccount.NotFound`. On Kaiten Cloud, a deleted account no longer counts against the service-accounts allowance of the organization's license. The server README has a "Service accounts" section.

- It needs Kaiten 26.11.4 or later, the first release that serves `DELETE /service-accounts/{serviceAccountSlug}`.
