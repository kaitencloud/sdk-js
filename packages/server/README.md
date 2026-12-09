# @kaitencloud/server

Server SDK for Kaiten — for **Node/TS backends** authenticating with a **secret API token
(Bearer)**. Exposes the **typed management contract** as resource classes generated from the
same OpenAPI snapshot as [`@kaitencloud/client`](../client), so coverage tracks the contract
automatically.

> **In the browser?** Use **[`@kaitencloud/client`](../client)**, which never holds a secret
> there. This package runs on servers only, and its secret token must never reach a browser
> bundle.

## Install

```bash
npm install @kaitencloud/server
```

**Requires Node 20.19 or newer.** This package ships both ESM and CommonJS, so it works
from either module system — `import` and `require` both resolve, and the types follow:

```js
const { createKaitenClient } = require("@kaitencloud/server"); // CommonJS
```

It is the only package here that is dual-built, because it is the only one meant to run on
a backend. The browser packages (`@kaitencloud/client`, `@kaitencloud/react`,
`@kaitencloud/react-ui`) are **ESM-only and require Node 22.12+**
when used outside a bundler — 22.12 is the release where Node can `require()` an ES module.
Every bundler handles them regardless of your app's module format.

## Kaiten version

Minimum Kaiten version for the billing features: **26.11.3**, the first Kaiten release that serves all of them.

The resource classes are generated from the API contract, so a call to a route that a Kaiten
release does not have is answered with an error and throws a `KaitenError`. Billing's routes
are the ones that need it: the classes `Addons`, `Billing`, `CustomerSessions`, `Public`,
`PublishableKeys` and `Vouchers`, the operations the other classes gained, the helpers of
`KaitenBilling`, billing's webhook events, and the `Idempotency-Key` header of a usage report,
which a release without it ignores: the report is counted at every sending and its answer has
no `transactionId`. Kaiten serves billing's routes from 26.10.7 on. `Public.getPublicCatalog`
and `Public.createCheckoutSession` send a publishable key given in `auth` as
`Kaiten-Publishable-Key`, which Kaiten reads from 26.11.3 on, and the AI credit routes are in
Kaiten from 26.11.3 on. The `metadata` member of `Instances.patchInstance`'s body needs
Kaiten 26.11.4 or later, and an earlier release refuses it with a 422.
`ServiceAccounts.deleteServiceAccount` needs Kaiten 26.11.4 or later, the first release that
serves `DELETE /service-accounts/{serviceAccountSlug}`. Kaiten 26.12.0 is the first release
that serves the per-resource counters of `Instances` (`listEntitlementResources`,
`getEntitlementResourceUsageMetrics`, `reportEntitlementResourceUsageMetric` and
`deleteEntitlementResource`), an entitlement's `limitScope`, `usageSource` and `sources`, the
webhook event sent when a resource's counter is deleted, and a checkout session's
`paymentMethodSaved`: an earlier release answers those routes with an error and leaves those
members out. The classes and operations of 1.0.0,
OFREP's excepted, are still there and work against the Kaiten releases they worked against.

## Quick start

```ts
import { createKaitenClient, Customers, Licenses } from "@kaitencloud/server";

const client = createKaitenClient({
  baseUrl: process.env.KAITEN_API_URL!, // the URL of your Kaiten API
  token: process.env.KAITEN_API_TOKEN!, // secret key, sent as Bearer
});

const customers = await Customers.listCustomers({ client });
const license = await Licenses.getLicense({ client, path: { licenseSlug: "pro" } });
```

`createKaitenClient({ baseUrl, token, fetch? })` returns a Bearer-authenticated client you
pass to each resource call via `{ client }`. `token` may be a string or a (sync/async)
function, and each factory call yields an independent client — so one process can talk to
the API with several tokens.

`baseUrl` is the URL of your Kaiten API, and it is required: there is no default. The
contract is served under `/api` (`servers: - url: /api`), so that prefix is appended when
your value does not already end with it: `https://kaiten.example.com`,
`https://kaiten.example.com/` and `https://kaiten.example.com/api` all resolve the same way.
A missing or non-absolute value throws.

## Errors

**Failed calls throw.** Errors are normalized to `KaitenError` (the API answered with a
failure status) or `KaitenNetworkError` (the request never got there), both real `Error`
subclasses carrying a `kind` discriminant:

```ts
import { Instances, isThresholdExceeded, KaitenError } from "@kaitencloud/server";

try {
  await Instances.reportEntitlementUsageMetric({
    client,
    path: { instanceSlug, entitlementSlug: "seats" },
    body: { value: { type: "number", value: 1 }, behavior: "append" },
  });
} catch (error) {
  // The increment would cross the license limit: the enforcement signal.
  if (isThresholdExceeded(error)) return denyAndPromptUpgrade();
  if (error instanceof KaitenError) {
    log.warn({ status: error.status, code: error.code, errorId: error.errorId }, error.detail);
  }
  throw error;
}
```

`isThresholdExceeded` recognizes that refusal by its code,
`ReportEntitlementUsageMetric.ThresholdExceeded`. Other operations answer 409 for other
conflicts, such as a slug already taken, so the predicate is safe in a shared error handler.
That refusal is the single most important response this package can return, and the easiest
one to miss.

A usage report sent under an `Idempotency-Key` header is applied once per key, instance and
entitlement over the API's idempotency window, 35 days by default: sent again with the same
`behavior` and value it answers its original result (with `Idempotent-Replayed: true`), and a
key older than the window is forgotten and counts as new. The key is a header of the generated
operation, never a member of its body, and the answer, a `ReportedEntitlementUsage`, names it:
its `transactionId` is the key the report was accepted under, `null` for a report sent without
one. A malformed key is refused with a 422 located at `header.Idempotency-Key`.

```ts
await Instances.reportEntitlementUsageMetric({
  client,
  path: { instanceSlug, entitlementSlug },
  headers: { "Idempotency-Key": `llm-call:${callId}:tokens` },
  body: { value: { type: "number", value: 1_250 }, behavior: "append" },
});
```

Under a key the API already accepted for another `behavior` or value, the report is refused
with a `TransactionIdReusedError` (409 `ReportEntitlementUsageMetric.TransactionIdReused`), a
`KaitenError` whose `transactionId` is the key the request's `Idempotency-Key` header carried
and whose `original` names the report the key was first accepted with. `isTransactionIdReused`
recognizes it. It is a bug in the caller, never a transient failure: retrying it under the
same key loops. A correction is a new report under a new key, with `behavior: "set"` for an
absolute value, never the original key again.

Four refusals of the billing routes call for a reaction of their own, and each has a predicate
like `isThresholdExceeded`, which narrows to `KaitenError`. They test the status and the end of
the code, so they are safe in a shared error handler:

| Predicate                      | The API refused with                                                                                                      | What to do                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `isQuotaExceeded(error)`       | 422 `*.QuotaExceeded`: the instance already uses more than the plan a checkout would move it to allows, on a `dryRun` too | name the entitlements, `error.errors?.[0]?.value` is `{ entitlementSlugs: string[] }`, and offer a larger plan |
| `isRateLimited(error)`         | 429 `*.RateLimited`, such as `CreateCustomerSession.RateLimited`                                                          | wait `error.retryAfterSeconds`                                                                                 |
| `isBoundaryPending(error)`     | 409 `*.BoundaryPending`: the billing period that just ended is still being closed                                         | send the same call again once, after `error.retryAfterSeconds`; nothing was changed                            |
| `isProviderUnavailable(error)` | 503 `*.ProviderUnavailable`: the payment provider could not be reached                                                    | wait `error.retryAfterSeconds`, at least 30 seconds from the API; the call was neither carried out nor refused |

```ts
import { CustomerSessions, isRateLimited } from "@kaitencloud/server";

try {
  return await CustomerSessions.createCustomerSession({ client, body });
} catch (error) {
  if (isRateLimited(error)) {
    res.set("Retry-After", String(error.retryAfterSeconds ?? 1));
    return res.sendStatus(429);
  }
  throw error;
}
```

`retryAfterSeconds` is the `Retry-After` the API sent, in seconds: a whole number, or an HTTP
date read as the seconds from now. It is absent when the response had none. This client never
sends a call again by itself, so the wait is yours to keep. The browser package
[`@kaitencloud/client`](../client) has a class for each of these refusals instead.

Every `KaitenError` also carries the problem's `code`, a stable machine-readable identifier
such as `License.NotFound`, and its `errorId`, the correlation id of the API's log entry for
the failure: quote it when you report a problem.

## AI credits (preview)

The generated `Instances` operations cover the AI credit routes: usage reports with
`value.type: "ai_usage"` (with `vendorCost` on a commit), `listAiInferences`,
`listOrganizationAiInferences` and `refundAiInference`. `refundAiInference` requires an
`Idempotency-Key` header: generate one per refund and reuse it when you retry that
refund. For the reserve/commit flow, retries and typed refusals, use `kaiten.ai` in
[`@kaitencloud/client`](../client) with a `ksh_` token on your backend.

## Usage history and exports

The API keeps every usage report it accepts for your organization's usage history retention,
with the counter before and after it and the limit in force. Three generated operations read
that history, and the SDK adds no helper over them:

- `Instances.listUsageReports` pages one instance's entitlement, oldest report first: `afterSeq`
  (the `nextAfterSeq` of the previous page), `limit` (500 at most), `from`, `to`,
  `transactionId` to find the report sent under a key (the `Idempotency-Key` it carried), and
  `resourceKey` to keep the reports of one resource of an entitlement that counts per resource.
- `Instances.exportUsageReports` streams the same reports as CSV, or as NDJSON with
  `format: "json"`, over at most 366 days. It takes `resourceKey` too.
- `Instances.exportOrganizationUsageReports` streams the reports of the whole organization,
  across instances and entitlements, over at most 31 days. `instanceSlug`, `entitlementSlug`
  or their ids narrow it.

```ts
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { Instances } from "@kaitencloud/server";

// The reports of one entitlement, oldest first, a page at a time.
let afterSeq: number | undefined;
do {
  const { data: page } = await Instances.listUsageReports({
    client,
    throwOnError: true,
    path: { instanceSlug, entitlementSlug: "tokens" },
    query: { from: "2026-10-01T00:00:00Z", afterSeq, limit: 500 },
  });
  for (const report of page.items) {
    console.log(report.reportSeq, report.behavior, report.delta, report.valueAfter);
  }
  afterSeq = page.nextAfterSeq; // absent on the last page
} while (afterSeq !== undefined);

// The same reports as a file: CSV by default, `format: "json"` for NDJSON.
const { data: csv } = await Instances.exportUsageReports({
  client,
  throwOnError: true,
  parseAs: "stream",
  path: { instanceSlug, entitlementSlug: "tokens" },
  query: { from: "2026-10-01T00:00:00Z", format: "csv" },
});
await pipeline(Readable.fromWeb(csv as unknown as ReadableStream), createWriteStream("tokens.csv"));

// Every report of the organization in the range.
const { data: all } = await Instances.exportOrganizationUsageReports({
  client,
  throwOnError: true,
  parseAs: "stream",
  query: { from: "2026-10-01T00:00:00Z", to: "2026-10-15T00:00:00Z", format: "json" },
});
await pipeline(
  Readable.fromWeb(all as unknown as ReadableStream),
  createWriteStream("usage.ndjson"),
);
```

On an entitlement that counts per resource, each report carries the `resourceKey` it counted
for (the `resource_key` column of a CSV export), and the reports of one resource keep the pair's
`reportSeq`, so they are not contiguous in it. A `resourceKey` that names no resource matches
nothing. The filter needs Kaiten 26.12.0 or later: an earlier release does not know the
parameter, and a server that ignores it answers every report of the entitlement.

When the object a resource counted for is deleted in your product, forget its counter: it
stops counting toward the ceiling of resources of the instance (10000 by default), past which a
report that opens a new resource is refused with `ReportEntitlementUsageMetric.ResourceLimitReached`.
Its past reports stay in this history. The API answers 204 whether or not a counter existed.

```ts
await Instances.deleteEntitlementResource({
  client,
  throwOnError: true,
  path: { instanceSlug, entitlementSlug: "seats-per-workspace", resourceKey: `workspace:${id}` },
});
```

The contract types the body of an export as text; `parseAs: "stream"` returns the stream
itself, so a long range is never held in memory. The file name the API suggests is in the
`Content-Disposition` header of the `response` the call also returns. A `from` before the start
of the retention is refused with a 422, `ListUsageReports.OutsideRetention` or
`ExportUsageReports.OutsideRetention`.

## Instance metadata

`Instances.updateInstance` replaces the whole instance, metadata included, so changing one
metadata key through it means reading the instance first, and a key someone else changed
in the meantime is overwritten. `Instances.patchInstance` takes the keys to change instead,
with no read first:

```ts
import { Instances } from "@kaitencloud/server";

// Set "region", remove "legacy-plan", keep every other key as it is.
await Instances.patchInstance({
  client,
  path: { instanceSlug: "sakura-tokyo-prod" },
  body: { metadata: { region: "eu-west", "legacy-plan": null } },
});
```

`metadata` is merged at the first level: each key sent is set, its value replacing the
stored one whole (lists and objects included); a key whose value is `null` is removed; keys
it does not name are kept. An empty object, or none, leaves the metadata as it is. The same
body may carry `status` and `lifecycleStage`, each changed only when present. The merged
metadata is validated as on `updateInstance`: a declared metadata field that refuses it throws
a `KaitenError` with the code `MetadataValidation.Failed`, and nothing of the patch is
written.

`metadata` needs Kaiten 26.11.4 or later, the first release whose
`PATCH /instances/{instanceSlug}` merges it; an earlier one refuses the key with a 422.

## Service accounts

A service account is a machine user of your organization, and its tokens are what a backend
or a CI job calls the API with. `ServiceAccounts.deleteServiceAccountToken` revokes one token.
`ServiceAccounts.deleteServiceAccount` deletes the account and revokes every token it still
holds, which stop authenticating at once:

```ts
import { ServiceAccounts } from "@kaitencloud/server";

await ServiceAccounts.deleteServiceAccount({
  client,
  path: { serviceAccountSlug: "ci-deployer" },
});
```

It answers a 204 with no body, and needs a token that holds `write:tokens`, as creating,
renaming and revoking do. What the account wrote keeps it as its author, and its slug can be
given to a new account. A slug the organization holds no account under, one already deleted
included, throws a `KaitenError` with the status 404 and the code `ServiceAccount.NotFound`.

`ServiceAccounts.createServiceAccount` is refused with a 409
`CreateServiceAccount.EntitlementLimitReached` when the organization already holds as many
service accounts as its license allows. On Kaiten Cloud, a deleted account no longer counts
against that allowance.

`deleteServiceAccount` needs Kaiten 26.11.4 or later, the first release that serves
`DELETE /service-accounts/{serviceAccountSlug}`.

## Invoices and the handoff queue

An organization that collects its own invoices, or that keeps its books elsewhere, reads
them from Kaiten. The invoices a NoOp provider issues wait in a **handoff queue** until the
accounting system books them; Stripe invoices wait there too when the organization's
billing settings ask for it (`handoffStripeInvoices`). `KaitenBilling` is a small set of
helpers over the generated `Billing` class that drains it and reads the invoices. It needs
a token that holds `write:billing` to claim and acknowledge, and `read:billing` to list.

```ts
import { createKaitenClient, KaitenBilling } from "@kaitencloud/server";

const client = createKaitenClient({
  baseUrl: process.env.KAITEN_API_URL!,
  token: process.env.KAITEN_API_TOKEN!,
});
const billing = new KaitenBilling(client);

// Every few minutes: hand the invoices to the ledger.
const claim = await billing.handoff.claim({ limit: 50, leaseSeconds: 900 });
for (const invoice of claim.invoices) {
  const reference = await upsertInLedger(invoice); // idempotent on invoice.id
  await billing.handoff.ack(invoice.id, {
    leaseId: claim.leaseId,
    externalReference: reference,
  });
}

// Then what changed after the handoff: a void, a write-off, a payment.
for await (const invoice of billing.invoices.listAll({ updatedSince: lastSeenUpdatedAt })) {
  await applyChangeInLedger(invoice);
  lastSeenUpdatedAt = invoice.updatedAt;
}
```

- `billing.handoff.claim({ limit?, leaseSeconds? })` leases the oldest invoices of the queue
  under one lease and answers `{ leaseId, leasedUntil, invoices }`, possibly with no invoice.
  `limit` is 1 to 100 (25 when omitted) and `leaseSeconds` 60 to 3600 (900 when omitted);
  anything else is a 422, `ClaimHandoff.InvalidLimit` or `ClaimHandoff.InvalidLeaseSeconds`.
  Two consumers claiming at once get different invoices.
- `billing.handoff.ack(invoiceId, { leaseId?, externalReference? })` records that the ledger
  booked the invoice, under the number it gave it. Acknowledging again is safe. Passing the
  `leaseId` makes the call fail with a 409 `AckHandoff.LeaseMismatch` when another claim has
  taken the invoice since. A different `externalReference` than the one it was acknowledged
  under is a 409 `AckHandoff.ReferenceMismatch`: the invoice is already handed off.
- `billing.invoices.list(filters)` is one page of invoices, newest first, as the contract
  answers it: `{ items, hasMore, nextCursor }`. `listAll(filters)` is the same as an async
  generator that follows `nextCursor` to the last page, and asks for a page only when the
  invoices of the one before are used up. `status` takes several values. With `updatedSince`
  the invoices changed since an instant come **oldest change first**, so keeping the
  `updatedAt` of the last one you read misses none.
- `billing.invoices.get(invoiceId)` is one invoice with its lines, the customer and instance
  as they were when it was composed, its hold and its handoff.
- An invoice read from the list or by id says whether it is `overdue` at that moment, the
  grace period of automatic collection included: it is what the `overdue: true` filter
  selects. The invoice a write answers, and the one an event carries, say `false`, so read it
  from the list or the invoice itself.
- A DRAFT that is held names why in `holdReason`: its usage journal failed a consistency check
  (`LEDGER_SEQUENCE_GAP`, `LEDGER_CHAIN_BREAK`, `LEDGER_COUNTER_MISMATCH`), or its payment
  provider cannot take that many lines (`PROVIDER_ITEM_LIMIT`).
- `billing.invoices.markPaid(invoiceId, { paidAt?, externalReference?, note? })` records
  that a manual invoice was paid, and acknowledges it in the same write when it was still in
  the queue. An invoice a payment provider collects is settled there: a 409
  `MarkInvoicePaid.ProviderManaged`.

**The queue delivers at least once.** An invoice that is not acknowledged before its lease
ends is claimed again, and a claim is not idempotent: when its response is lost, its
invoices stay leased until `leasedUntil`. Book on the invoice `id`, which does not change.

Every amount of an invoice is an integer number of the currency's minor units, next to the
invoice's `currency` (`total: 2900` and `currency: "USD"` is $29.00). The helpers never
convert them. They throw for every failure, as the rest of this package does, and send
nothing again by themselves. Write-off, void, recompose, release-hold and the export are not
wrapped: they are `Billing.writeOffInvoice`, `Billing.voidInvoice`, `Billing.recomposeInvoice`,
`Billing.releaseInvoiceHold` and `Billing.exportInvoices`, which take the same `client`.

## Publishable keys

A web page that shows your plans reads your public catalog with a **publishable key**
(`pk_`). It reads that catalog and nothing else, so it can ship in the page source. Issue one
from your backend, with a token that holds `write:publishable_keys`:

```ts
import { PublishableKeys } from "@kaitencloud/server";

const { data: issued } = await PublishableKeys.createPublishableKey({
  client,
  throwOnError: true,
  body: { label: "Marketing site", allowedOrigins: ["https://www.example.com"] },
});

issued.key; // "pk_…": the key, in this answer only
```

- **The key is shown once.** Kaiten keeps a digest of it. Every other answer carries
  `keyHint`, its last four characters, to tell your keys apart.
- **`allowedOrigins`** are the browser origins that may send the key, each as
  `scheme://host[:port]` with no path: `https`, or `http` for localhost, 50 at most. A request
  from another origin is refused. An empty list allows no browser origin, but a request without
  an `Origin` header, such as server-side rendering, still goes through. Give each site its own
  key, so one that leaks is revoked alone. The origins of your live keys are also where a
  [customer session](#customer-sessions) may be used from.
- `PublishableKeys.listPublishableKeys` pages the keys, newest first (`includeRevoked` adds the
  revoked ones, `read:publishable_keys`). `updatePublishableKey` changes a live key's `label` or
  `allowedOrigins`, from the next request on; a revoked key answers a 409.
  `revokePublishableKey` ends a key on the next request, for good, and is safe to repeat.
- The page sends the key with [`@kaitencloud/client`](../client), as `authScheme: "publishable"`.
  The API limits a key to 20 requests a second, with a burst of 40, which each API replica
  counts for itself; beyond it the page gets a 429 with a `Retry-After`.

Managing keys is part of billing: an organization that cannot reach it is refused with a 403
`Billing.Disabled` or `Billing.NotEntitled`, or with a 503 `Billing.EntitlementCheckUnavailable`
when whether its plan includes billing could not be checked.

## Customer sessions

A browser acting for one signed-in customer, such as a customer portal or a checkout, has no
credential of its own. Your backend mints it a **customer session** (`kst_`) with a token that
holds `write:customer_sessions`, and hands it to the page. The session acts for that customer on
`/api/public/session/*` and nowhere else: [`@kaitencloud/client`](../client)'s
`KaitenSessionClient` sends it. Mint it where the customer is signed in:

```ts
import { CustomerSessions } from "@kaitencloud/server";

// The endpoint your page calls to get a session for its signed-in customer.
async function sessionForPage(customerSlug: string, instanceSlug?: string) {
  const { data: session } = await CustomerSessions.createCustomerSession({
    client,
    throwOnError: true,
    body: { customerSlug, instanceSlug, ttlSeconds: 1800 },
  });

  // `session.id` is what revokes it: keep it if you will.
  return { token: session.token, expiresAt: session.expiresAt };
}
```

- **`customerSlug`** is required. **`instanceSlug`** binds the session to one of that customer's
  instances: checkout, cancel and the other subscription routes need it, and without it the
  session reads the whole customer. A customer or an instance the organization does not have is
  a 404 (`CreateCustomerSession.CustomerNotFound`, `.InstanceNotFound`), and an instance of
  another customer a 422 (`.InstanceNotOfCustomer`).
- **`ttlSeconds`** is how long the session lives: **300 to 3600 seconds**, 1800 (30 minutes)
  when omitted. Anything else is a 422 `CreateCustomerSession.InvalidTtl`; the SDK sends the
  value as it is and lets the API say.
- **The `token` is shown once.** Kaiten keeps a digest of it. It is a bearer credential for
  that customer, so hand it to that customer's browser and to nothing else, and keep it out of
  your logs.
- **A browser may send the session only from an origin that one of your live publishable keys
  allows.** The origins of a session are the union of the `allowedOrigins` of the organization's
  live keys, so a page whose origin is on none of them gets a 403 `PublicAuth.OriginNotAllowed`.
  A request without an `Origin` header, such as the one a backend makes, is not checked.
- What the session writes is attributed to the caller that minted it.

**Renew a session before `expiresAt`.** A session cannot be extended: it stops authenticating
when it ends, and the API answers its routes with a 401 as it does for a session that was
never valid. Mint a new one before then. `KaitenSessionClient` asks your endpoint for a new one
60 seconds before `expiresAt`, and again after a 401, so an endpoint that mints a session on
every call is enough. The session being replaced is left to run out, or revoked.

**Revoke a session when the customer signs out, or when their access changes:**

```ts
await CustomerSessions.revokeCustomerSession({
  client,
  throwOnError: true,
  path: { sessionId: session.id },
});
```

The session stops authenticating on the next request, on every API replica: Kaiten looks it up
on each one. Revoking it again is safe, and an id the organization does not have is a 404
(`RevokeCustomerSession.NotFound`).

**Minting is limited to 50 sessions a second per organization.** The API keeps a bucket that
holds 100, and each API replica counts for itself. One session per signed-in visit is far
below it; a loop that mints one per request is not. Past it the API answers a 429
`CreateCustomerSession.RateLimited` with a `Retry-After`, which `isRateLimited(error)` recognizes
and `error.retryAfterSeconds` reads. The SDK does not send a mint again by itself, so the wait is
yours to keep. A session is limited too, to 10 requests a second with a burst of 20 on each
replica, which its page meets as a 429 `PublicAuth.RateLimited`.

Minting and revoking are part of billing: an organization that cannot reach it is refused with a
403 `Billing.Disabled` or `Billing.NotEntitled`, or with a 503 `Billing.EntitlementCheckUnavailable`
when whether its plan includes billing could not be checked.

## Webhooks

The contract declares the `com.kaiten.*` events, billing's among them (invoices issued,
paid and handed off, subscriptions started and changed, a trial about to end, payment methods,
vouchers, publishable keys), and this package ships a typed payload for each — but a payload alone says
nothing about **who sent it**. Verify the signature before acting on one; until you do, the
endpoint is unauthenticated and it drives licences and usage.

```ts
import express from "express";
import { verifyKaitenWebhook } from "@kaitencloud/server";

app.post("/kaiten", express.raw({ type: "application/json" }), async (req, res) => {
  let event;
  try {
    event = await verifyKaitenWebhook({
      payload: req.body, // the RAW bytes — see below
      headers: req.headers,
      secret: process.env.KAITEN_WEBHOOK_SECRET!, // the endpoint's `whsec_…`
    });
  } catch {
    return res.sendStatus(401);
  }

  switch (event.type) {
    case "com.kaiten.customer.v1.created":
      // narrowed to the customer-created payload here
      break;
    case "com.kaiten.instance.invoice.v1.issued":
      // narrowed to the invoice payload: event.data.total, in minor units, next to
      // event.data.currency
      break;
  }

  res.sendStatus(204);
});
```

`KaitenWebhookType` is the union of the event names the contract declares, and
`KaitenWebhookEvent` the union of their payloads: each name has exactly one payload, and
`isKaitenWebhookOfType(event, "com.kaiten.instance.invoice.v1.issued")` narrows an event to it
as a `switch` on `event.type` does. A release that follows a newer contract adds the events it
declares to both, so keep a `default` that acknowledges the events you do not handle.

> **Pass the raw body.** The signature covers the bytes on the wire, so a body that has been
> parsed and re-serialized — which is exactly what `express.json()` gives you — will not
> verify even when it is genuine: key order, whitespace and Unicode escaping all change the
> bytes. Use `express.raw()`, `await request.text()`, or your framework's raw-body hook.

Kaiten does not sign its webhooks itself: delivery goes through **Svix**, so this implements
the Svix / Standard Webhooks format (`svix-id` / `svix-timestamp` / `svix-signature`, with the
unbranded `webhook-*` names accepted too; HMAC-SHA256 over `id.timestamp.payload`; a 5-minute
timestamp tolerance; several signatures in one header so a secret can be rotated without
dropping deliveries). It is checked against the reference implementation's own golden vector.

Verification uses WebCrypto rather than `node:crypto`, so this package still runs unchanged on
Deno, Bun and edge runtimes.

## Resources

Generated and grouped by tag. The Core API:

`Customers`, `Instances`, `LicenseFamilies`, `Licenses`, `Entitlements`, `EntitlementGroups`,
`Components`, `DeploymentZones`, `MetadataFields`, `Releases`, `ServiceAccounts`, `Connectors`,
`Integrations`, `Featureflags`, `OpenFeature`, `Notifications`, `Dashboard`, `Identity` and
`Users`.

`Featureflags` manages definitions; no SDK resource evaluates them. Flag decisions
require OpenFeature + its official OFREP provider. See [the 2.0 migration](../../MIGRATION-2.md).

What the last three hold:

| Class       | What it holds                                                                                                                                            |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Dashboard` | `getDashboardSummary`: an organization's figures in one response, over 7, 30 or 90 days                                                                  |
| `Identity`  | `getAuthorization`: the grants stored for the caller, a person or a service token. It needs no permission                                                |
| `Users`     | the organization's human users, their roles and their permissions, and `getMe`. The contract requires a human member of the organization on each of them |

Billing:

| Class              | What it holds                                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| `Billing`          | subscriptions, invoices, the handoff queue, settings, health and capabilities                      |
| `Addons`           | add-on families and versions, their prices and entitlements                                        |
| `Vouchers`         | vouchers, their redemptions, and redeeming one on an instance                                      |
| `CustomerSessions` | minting a customer session for a customer's browser, and revoking it                               |
| `CheckoutSessions` | the organization's anonymous checkouts, to list and to read as the vendor sees them                |
| `PublishableKeys`  | issuing, listing, changing and revoking the `pk_` keys a web page reads the public catalog with    |
| `Public`           | the operations of the browser surface, for which a secret token is the wrong credential: see below |

AI credits (preview):

| Class    | What it holds                                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `Models` | the AI models that AI usage is reported against: their slug, the provider identifiers that name them, their modality and their status |
| `Ai`     | `getAiUsageCapabilities`: whether AI credits are rolled out for the organization, which is not a grant to consume them                |

The Platform API, under `/api/platform/**`, is a separate API with its own credentials, for
Kaiten's own control plane; this SDK does not model it (see
[ARCHITECTURE.md](../../ARCHITECTURE.md)).

**`Public` is not called with the token of `createKaitenClient`.** Its operations, the public
catalog and the eleven calls of a customer session, are what a browser calls with
[`@kaitencloud/client`](../client). The catalog takes a publishable key and no
`Authorization` header, and the session routes take a customer session (`kst_`): the API
refuses a `ksh_` token on both with `Auth.WrongCredentialKind`. The class is generated because
the contract declares the operations, not because a backend has a use for it. The one case is
a backend that acts for a customer through a session it minted: it builds a client whose
`token` is that session's `kst_`.

### Token lifetime

A token stops being honoured exactly at its `expiresAt`, with no grace period: plan the
renewal of a short-lived token before that instant.

## Development

```bash
vp install
vp run generate   # regenerate from contracts/openapi.yaml
vp check
vp test
vp pack
```

The resource classes are generated and must not be edited by hand; contract parity is
enforced by the OpenAPI drift gate and the `generated-sdk` CI job (which regenerates both
`@kaitencloud/client` and `@kaitencloud/server`).

## License

Apache-2.0. See `LICENSE` and `NOTICE`, and `THIRD_PARTY_NOTICES.md` for the
third-party code this package bundles. The license does not grant permission to use
the Kaiten name or logos: see the
[trademark policy](https://github.com/kaitencloud/sdk-js/blob/main/TRADEMARKS.md).
