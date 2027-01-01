// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

// Bundle-size budgets for @kaitencloud/client, @kaitencloud/react and
// @kaitencloud/react-ui, per import scenario. The two React packages were
// measured before they were public, so they reached npm within the budgets
// they were held to all along.
//
// Why: what a package costs a host is decided by its bundle graph, and the graph
// is invisible in review. Before this gate, importing `Gate` from the root cost
// 26.6 KB gzip, twenty of them the customer portal and tailwind-merge, retained
// because `Gate` shared a chunk with them and their top-level `memo()`/`cva()`
// calls read as side effects to every bundler. `vp check` and the tests stayed
// green throughout; only a measurement notices.
//
// What: builds each scenario below the way a host's bundler would, with esbuild,
// ESM, minified, for the browser, React external, resolved through an example's
// node_modules so the package `exports` map applies, and holds the gzip size to a
// budget. Two kinds of scenario also assert what did not make it into the output.
// A headless one (the client) holds nothing that draws: no UI-only dependency and
// no import of React. An unstyled one (the React core) may import React but holds
// none of the dependencies the styled components bring. The budget catches a
// regression by size, the module list catches it by name, and the second one does
// not drift with unrelated code.
//
//   node scripts/check-bundle-size.mjs            # after `vp run -r build`
//   node scripts/check-bundle-size.mjs --report   # print, never fail
//
// When a scenario legitimately grows, raise its budget here in the same PR,
// and say why in the changeset. The budgets carry some headroom over the
// measured value so that unrelated edits do not trip them.

import { gzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const report = process.argv.includes("--report");

/**
 * What the styled components bring and the headless core must not: the primitives
 * of Radix and Base UI, the class helpers, the scroll lock.
 */
const STYLED_ONLY = [
  "tailwind-merge",
  "class-variance-authority",
  "@radix-ui/",
  "@base-ui/",
  "react-remove-scroll",
  "aria-hidden",
];

/**
 * Modules that draw. A headless bundle must not contain any of them. The prefix
 * `react` covers `react`, `react-dom` and every `react-*` helper, and
 * `@kaitencloud/react` covers the React packages of this repository.
 */
const UI_ONLY = ["react", "@kaitencloud/react", ...STYLED_ONLY];

/**
 * What the build leaves as an import instead of bundling, so that a headless
 * scenario reaching React shows up in the output's imports rather than failing
 * the build.
 */
const EXTERNAL = ["react", "react-dom", "react/jsx-runtime", "react-dom/client"];

/**
 * What a scenario that holds something back also leaves as an import: every
 * forbidden package, by name, installed or not. A bundler that cannot resolve one
 * stops with a stack trace; left external it is reported by name, as the leak it
 * is.
 */
const externalOf = (names) =>
  names.flatMap((name) => (name.endsWith("/") ? [`${name}*`] : [name, `${name}/*`, `${name}-*`]));

/**
 * Where imports resolve from: the react-vite example links `@kaitencloud/react` and
 * `@kaitencloud/react-ui`; the node example links `@kaitencloud/client`.
 */
const FROM_REACT = join(repoRoot, "examples/react-vite/src");
const FROM_NODE = join(repoRoot, "examples/node/src");

/**
 * Each scenario is what a host file would import. `budgetGzip` is in bytes. A
 * `headless` scenario must also be free of everything in UI_ONLY, and an
 * `unstyled` one of everything in STYLED_ONLY.
 *
 * The core (`@kaitencloud/react`) scenarios are unstyled by construction, since
 * the package has no styled dependency to leak, and pinned here so that a
 * dependency added to it is a measured decision. The `react-ui` re-export scenario
 * is the one that can regress silently: `@kaitencloud/react-ui` re-exports the
 * whole core, so a host importing `Gate` through it must pay the core's price and
 * nothing of the components'.
 */
// The client's `ai` namespace, which every KaitenClient holds, reaches every
// scenario that builds a client: the budgets below were raised together in the
// merge of main into feat/ai-credits, and again when the explainable charges
// met it, each about 3 % above what it then measured. A host that wants none of
// it pays ~1.9 KB gzip for it today.
const SCENARIOS = [
  {
    // Measured at 28 763 bytes, up from 28 096: what the provider does once a read has failed. It reads
    // again on a growing delay, waits for a hidden tab or an offline browser to come back, and keeps
    // the data of the last read deciding for a time. Every scenario that holds the provider grew by
    // 0.5 to 0.7 KB. Each budget that notes it rises by as much, which leaves its margin as it was.
    // Measured at 29 727 bytes, up from 28 763: the API's table of the minor units of each
    // currency, which the formatter of prices reads through `majorUnitAmount` of the client so
    // that a price is shown as the API bills it. Every scenario that formats a price grew by 0.9
    // to 1.0 KB. Each budget that notes it rises by as much, which leaves its margin as it was.
    // Measured at 30 082 bytes, up from 29 723: the licensing snapshot is the instance's
    // effective set, an entitlement an add-on or an exception grants on its own included, each
    // layer is read from its usage row, and the GraphQL query selects three more members of that
    // row. Every scenario that builds a KaitenClient grew by 0.3 to 0.4 KB. Each budget that notes
    // it rises by as much, rounded up to 50 bytes, which leaves its margin as it was.
    // Measured at 30 936 bytes, up from 30 373: per-resource usage. The client reports
    // on a resource and reads one or a page of them (three more operations), checks a resourceKey
    // before sending it, and asks again for the snapshot without its resources summary when an
    // older Kaiten does not know it. Every scenario that builds a KaitenClient grew by 0.5 to
    // 0.6 KB, 0.8 to 0.9 KB for the whole packages. Each budget that notes it rises by as much,
    // rounded up to 50 bytes, which leaves its margin as it was.
    // Measured at 31 244 bytes, up from 31 174: forgetting a resource's counter. The client gains one more
    // operation, and its check of a resourceKey moves to a module the testing double
    // shares. Every scenario that builds a KaitenClient grew by 0.05 to 0.1 KB. Each budget
    // that notes it rises by as much, rounded up to 50 bytes, which leaves its margin as it was.
    // Measured at 31 791 bytes, up from 31 244: checking one resource of an entitlement that counts per
    // resource. Given a resourceKey, the checks read that resource's counter, the read useUsage
    // shares, and the default words say beside a meter that its figure is the fullest
    // resource's. Every scenario that holds the checks grew by about 0.55 KB, the Paywall by
    // 0.6 KB, the other scenarios that hold the provider by 0.05 to 0.15 KB (the words). Each
    // budget that notes it rises by as much, rounded up to 50 bytes, which leaves its margin as
    // it was.
    // Measured at 31 950 bytes, up from 31 791: what an entitlement's limit applies to. The documents
    // select limitScope, the fallback for the fields an older Kaiten refuses serves both
    // documents, and the portal maps it. Every scenario that builds a KaitenClient grew by 0.15
    // to 0.2 KB. Each budget that notes it rises by as much, rounded up to 50 bytes, which leaves
    // its margin as it was.
    // Measured at 33 050 bytes, up from 31 950: combined entitlements. The snapshot reads the
    // definition of an entitlement no licence grants (one more GraphQL document, which every bundle
    // that imports the client's root carries, and a REST read of one definition), reads a combined
    // entitlement's sources and weights there, and derives its state from them; the hooks and the
    // meters read it. Every scenario that builds a KaitenClient grew by 1.0 to 1.3 KB, and one that
    // only imports the client's root by about 0.2 KB. Each budget that notes it rises by as much,
    // rounded up to 50 bytes, which leaves its margin as it was.
    name: "core · Gate + KaitenProvider",
    code: `import { Gate, KaitenProvider } from "@kaitencloud/react"; console.log(Gate, KaitenProvider);`,
    budgetGzip: 33_600,
    unstyled: true,
  },
  {
    // Measured at 27 949 bytes, up from 27 311: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 28 911 bytes, up from 27 949: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 29 265 bytes, up from 28 908: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 29 949 bytes, up from 29 392: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 30 256 bytes, up from 30 196: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 30 785 bytes, up from 30 256: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 30 966 bytes, up from 30 785: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 32 060 bytes, up from 30 966: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "core · useEntitlementCheck + KaitenProvider",
    code: `import { useEntitlementCheck, KaitenProvider } from "@kaitencloud/react"; console.log(useEntitlementCheck, KaitenProvider);`,
    budgetGzip: 32_750,
    unstyled: true,
  },
  {
    // Measured at 28 090 bytes, up from 27 451: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 29 062 bytes, up from 28 090: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 29 411 bytes, up from 29 060: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 30 096 bytes, up from 29 522: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 30 406 bytes, up from 30 349: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 30 934 bytes, up from 30 406: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 31 121 bytes, up from 30 934: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 32 201 bytes, up from 31 121: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "core · Show + KaitenProvider",
    code: `import { Show, KaitenProvider } from "@kaitencloud/react"; console.log(Show, KaitenProvider);`,
    budgetGzip: 32_900,
    unstyled: true,
  },
  {
    // Measured at 2 591 bytes, up from 390: the API's table of minor units, as in the first
    // scenario, and about 1.2 KB of the client's GraphQL documents, which its root keeps in any
    // bundle that imports a value from it. A host with the provider ships them already. The
    // budget rises by as much.
    name: "core · formatKaitenMoney alone",
    code: `import { formatKaitenMoney } from "@kaitencloud/react"; console.log(formatKaitenMoney);`,
    budgetGzip: 3_250,
    unstyled: true,
  },
  {
    // Measured at 30 124 bytes. The anonymous checkout client is not in it (the root of this package
    // holds no `/public/checkout-sessions`; the hook that uses it is in the `billing` entry): what
    // grew is what every client of the package carries, namely the four refusals of an anonymous
    // checkout that the errors tell apart, and the OFREP context that names the instance. The
    // budget leaves a margin of about 300 bytes.
    // Measured at 33 293 bytes, up from 32 363: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 33 638 bytes, up from 33 291: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 33 869 bytes, up from 33 799: the report of a host callback that throws, which
    // the mutations, both checkouts and the voucher's redemption call it through. The budget had
    // been left 51 bytes over the measure: it rises to a margin of about 300 bytes again.
    // Measured at 34 943 bytes, up from 33 994: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 35 219 bytes, up from 35 045: the development warning for a slug a customer
    // session's portal does not list, which names an entitlement that is not user facing as a
    // cause. The budget rises by 200, that growth rounded up to 50 bytes.
    // Measured at 35 288 bytes, up from 35 219: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 35 549 bytes, up from 35 288: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 35 720 bytes, up from 35 549: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 36 827 bytes, up from 35 720: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "core · everything",
    code: `import * as all from "@kaitencloud/react"; console.log(all);`,
    budgetGzip: 37_050,
    unstyled: true,
  },
  {
    // What a host that draws its own checkout ships: the hooks of the `billing` entry and the
    // provider they read from. Nothing styled is in it, and nothing of it is in the scenarios
    // above, which is the point of the entry.
    // Measured at 28 817 bytes, up from 28 518: the add-ons a refused checkout names, held or
    // ordered, and why the price cannot bill them.
    // Measured at 29 032 bytes, up from 28 817: what every client of the package reads its
    // refusals through grew by the four of an anonymous checkout, as in the session client.
    // Measured at 29 194 bytes, up from 29 032: the listener that hears the popup say it is done is
    // set before the popup opens, which the three flows that open one share.
    // Measured at 31 971 bytes, up from 31 425: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 32 934 bytes, up from 31 971: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 33 295 bytes, up from 32 932: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 34 052 bytes, up from 33 478: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 34 203 bytes, up from 34 145: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 34 283 bytes, up from 34 203: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 34 451 bytes, up from 34 283: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 35 505 bytes, up from 34 451: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "billing · useCheckout + KaitenProvider",
    code: `import { KaitenProvider } from "@kaitencloud/react"; import { useCheckout } from "@kaitencloud/react/billing"; console.log(KaitenProvider, useCheckout);`,
    budgetGzip: 36_400,
    unstyled: true,
  },
  {
    // What a host that draws its own checkout for visitors ships: the hook, the loader of
    // Cloudflare's script and the provider they read from. Nothing styled is in it, and none of the
    // hooks of a customer's checkout.
    // Measured at 29 792 bytes, up to 30 204: a refusal told by the operation that made it, the
    // popup that is closed with the checkout, the page that comes back drawn as a wait from its
    // first frame, and the widget's size followed as its container changes.
    // Measured at 30 960 bytes, up from 30 204: 0.5 KB is the shape check of a start, which the hook
    // runs before it takes a Turnstile token and which the anonymous checkout client has already
    // (a page that sells to visitors ships both, so it is paid once there); the rest is the listener
    // set before the popup opens, and the quote kept when an amount changed after the setup.
    // Measured at 33 848 bytes, up from 33 243: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 34 837 bytes, up from 33 848: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 35 177 bytes, up from 34 835: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 36 237 bytes, up from 35 679: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 36 388 bytes, up from 36 332: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 36 450 bytes, up from 36 388: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 36 648 bytes, up from 36 450: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 37 706 bytes, up from 36 648: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "billing · useAnonymousCheckout + KaitenProvider",
    code: `import { KaitenProvider } from "@kaitencloud/react"; import { useAnonymousCheckout } from "@kaitencloud/react/billing"; console.log(KaitenProvider, useAnonymousCheckout);`,
    budgetGzip: 38_350,
    unstyled: true,
  },
  {
    // Measured at 18 001 bytes, up from 17 854: the kinds a refused change to an add-on's
    // quantity is named with.
    // Measured at 18 335 bytes, up from 18 035: the add-ons a refused checkout names, as above.
    // Measured at 22 461 bytes, up from 18 335: the hook of the anonymous checkout, with the loader
    // of Cloudflare's script, the widget, the refusals it names and the way back from the payment
    // provider's page. A host that draws a customer's checkout and not a visitor's does not pay for
    // it: the scenario above is where it is measured out.
    // Measured at 22 913 bytes, up from 22 461: what the hook of the anonymous checkout grew by, as above.
    // Measured at 23 542 bytes, up from 22 913: the hook that redeems a code on a live subscription,
    // with the states of a redemption and the refusals it names. Only the entry that exports every
    // hook pays for it: the scenarios of one hook above did not move.
    // Measured at 24 351 bytes, up from 23 542: the shape check of a start, the listener set before
    // a popup opens, and the refusals the billing gate and the origin check are named with.
    name: "billing · everything",
    code: `import * as all from "@kaitencloud/react/billing"; console.log(all);`,
    budgetGzip: 24_700,
    unstyled: true,
  },
  {
    // Measured at 4 600 bytes, up from 4 463: the five sentences a refused change to an add-on is
    // said with, less the label of the checkout's trial choice, which every language pack
    // carries. (At 4 449 before that, up from under 4 400, for the words of a quota's usage state.)
    // Measured at 4 930 bytes, up from 4 648: the words of the add-ons panel, which say when each
    // change is billed, less the four of the question the portal asked before removing an add-on.
    // Measured at 5 077 bytes, up from 4 930: the five sentences of a checkout about the add-ons
    // the instance holds, and the add-ons it refuses.
    // Measured at 5 185 bytes, up from 5 155: what cancelling a subscription that ends at once
    // says, a trial's or a checkout's that waits for its first payment.
    // Measured at 6 142 bytes, up from 5 185: the section of an anonymous checkout, which every
    // language pack carries whole (the form, the security check, the review, the end, and each
    // refusal).
    // Measured at 6 167 bytes, up from 6 142: the trial's price and a missing name, less the words
    // that promised an e-mail.
    // Measured at 6 669 bytes, up from 6 215: the words of the trial banner and of redeeming a code,
    // which every language pack carries whole.
    // Measured at 6 730 bytes: the sentence for a security check that loaded and failed.
    //
    // Why the pack grew by about 1.5 KB (28%) over this stretch, and why that is accepted: a pack is
    // one plain object that a host passes whole to `locale`, so it carries a translation of every
    // sentence of every section the English words have, whichever components the host draws. The
    // anonymous checkout (about 60 sentences) and the trial banner with the redemption of a code
    // are the two sections that were added. Splitting a pack by section would change the shape a
    // host imports (`fr` is that object), which cannot happen in 1.x; a pack is imported only by a
    // host that translates, and the sentences are strings that compress well. The budget keeps a
    // margin of about 300 bytes.
    // Measured at 9 462 bytes, up from 7 212: the pack formats prices, so it carries the API's
    // table of minor units and the client's GraphQL documents, as in `formatKaitenMoney alone`.
    // The budget rises by as much.
    // Measured at 9 805 bytes, up from 9 731: the words that say a meter's figure is the
    // fullest resource's, as in the first scenario. The budget rises by as much.
    // Measured at 10 045 bytes, up from 9 827: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "locales · fr alone",
    code: `import { fr } from "@kaitencloud/react/locales"; console.log(fr);`,
    budgetGzip: 10_100,
    unstyled: true,
  },
  {
    // Measured at 28 763 bytes, up from 28 096: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 29 727 bytes, up from 28 763: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 30 082 bytes, up from 29 723: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 30 936 bytes, up from 30 373: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 31 244 bytes, up from 31 174: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 31 791 bytes, up from 31 244: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 31 950 bytes, up from 31 791: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 33 050 bytes, up from 31 950: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "react-ui · Gate + KaitenProvider through the re-export",
    code: `import { Gate, KaitenProvider } from "@kaitencloud/react-ui"; console.log(Gate, KaitenProvider);`,
    budgetGzip: 33_600,
    unstyled: true,
  },
  {
    // Measured at 39 216 bytes, up from 38 568: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 40 196 bytes, up from 39 216: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 40 570 bytes, up from 40 194: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 41 030 bytes, up from 40 706: tailwind-merge 3.7.1, which every react-ui
    // scenario carries (each grew by 280 to 360 bytes). The budget rises by 350.
    // Measured at 41 606 bytes, up from 41 027: per-resource usage, as in the first
    // scenario. The budget rises by 600.
    // Measured at 41 757 bytes, up from 41 690: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 41 826 bytes, up from 41 757: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 42 001 bytes, up from 41 826: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 43 067 bytes, up from 42 001: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    // Measured at 43 249 bytes, up from 43 067: tailwind-merge 3.7.3, which every styled
    // react-ui scenario carries (each grew by 155 to 211 bytes). The budget rises by 200.
    name: "react-ui · PlanBadge + KaitenProvider + KaitenStyleRoot",
    code: `import { PlanBadge, KaitenProvider, KaitenStyleRoot } from "@kaitencloud/react-ui"; console.log(PlanBadge, KaitenProvider, KaitenStyleRoot);`,
    budgetGzip: 43_400,
  },
  {
    // Measured at 49 374 bytes, up from 48 688: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 50 337 bytes, up from 49 374: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 50 698 bytes, up from 50 335: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 51 536 bytes, up from 50 965: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 52 029 bytes, up from 51 959: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 52 099 bytes, up from 52 029: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 52 264 bytes, up from 52 099: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 53 273 bytes, up from 52 264: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "react-ui · PricingTable + KaitenProvider + KaitenStyleRoot",
    code: `import { PricingTable, KaitenProvider, KaitenStyleRoot } from "@kaitencloud/react-ui"; console.log(PricingTable, KaitenProvider, KaitenStyleRoot);`,
    budgetGzip: 54_300,
  },
  {
    // Measured at 50 459 bytes, up from 49 759: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 51 438 bytes, up from 50 459: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 51 784 bytes, up from 51 436: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 52 329 bytes, up from 52 220: the paywall's warning about a provider with no
    // customer. Its guard read `process.env.NODE_ENV` with nothing around it, so a bundle dropped
    // the warning, and a browser with no bundler threw; read through the helper that is safe
    // there, it stays in the bundle, never reached in production. The budget had been left 30
    // bytes over the measure: it rises to a margin of about 300 bytes again.
    // Measured at 52 859 bytes, up from 52 329: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 53 220 bytes, up from 53 156: the client keeps the messages of a GraphQL
    // document the API refuses. The budget rises by 100.
    // Measured at 53 377 bytes, up from 53 236: the warning for a slug the portal does not list,
    // as in "core · everything". The budget rises by 150, that growth rounded up to 50 bytes.
    // Measured at 53 441 bytes, up from 53 377: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 54 032 bytes, up from 53 441: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 54 184 bytes, up from 54 032: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 55 168 bytes, up from 54 184: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    // Measured at 55 358 bytes, up from 55 168: tailwind-merge 3.7.3, which every styled
    // react-ui scenario carries (each grew by 155 to 211 bytes). The budget rises by 200.
    name: "react-ui · Paywall + KaitenProvider + KaitenStyleRoot",
    code: `import { Paywall, KaitenProvider, KaitenStyleRoot } from "@kaitencloud/react-ui"; console.log(Paywall, KaitenProvider, KaitenStyleRoot);`,
    budgetGzip: 55_550,
  },
  {
    // What a host that offers a checkout ships: the flow, the hooks it is made of, and the words
    // of its English. A host that offers none does not: the four scenarios above are not in it.
    // Measured at 64 634 bytes, up from 52 434: 12.2 KB of it is Base UI's radio group, which
    // draws the billing periods.
    // Measured at 64 832 bytes, up from 64 624: the rule an add-on is offered by beside the price
    // chosen, the portal's, and the quantities a billing period keeps.
    // Measured at 65 763 bytes, up from 64 830: the add-ons the instance holds, listed and kept out
    // of the order, the billing periods that cannot bill them, the add-ons a refusal names, with
    // the hook's side of it, and the words of their English.
    // Measured at 66 091 bytes, up from 65 763: the wait for the add-ons to be known before the
    // flow starts, and the price an add-on in the shape of 1.0 is judged by.
    // Measured at 66 216 bytes, up from 66 135: what the outcome says of a subscription that waits
    // for its first payment, and the words of its English.
    // Measured at 66 391 bytes, up from 66 216: what a customer back at the checkout of such a
    // subscription is told, the invoice it offers to pay, and the wait on it.
    // Measured at 66 625 bytes, up from 66 391: the refusals of an anonymous checkout, as above.
    // Measured at 66 832 bytes, up from 66 625: the text colours the feedback tones gained and the
    // new-tab description of the "Powered by" link, which the customer's checkout shares.
    // Measured at 66 962 bytes, up from 66 832: the warning tone of the shared messages and the
    // press an unavailable button keeps.
    // Measured at 72 174 bytes, up from 71 617: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 72 720 bytes, up from 72 652: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 72 789 bytes, up from 72 720: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 72 955 bytes, up from 72 789: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 74 056 bytes, up from 72 955: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "react-ui · CheckoutFlow + KaitenProvider + KaitenStyleRoot",
    code: `import { CheckoutFlow, KaitenProvider, KaitenStyleRoot } from "@kaitencloud/react-ui"; console.log(CheckoutFlow, KaitenProvider, KaitenStyleRoot);`,
    // Measured at 67 100 bytes, up from 66 962: the listener that hears the setup popup say it is
    // done, set before the popup opens.
    // Measured at 70 112 bytes, up from 69 429: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 71 043 bytes, up from 70 112: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 71 398 bytes, up from 71 041: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 75 187 bytes, up from 74 259: Base UI 1.10, whose radio group
    // draws the billing periods. The budget rises by 950.
    budgetGzip: 75_650,
  },
  {
    // What a host that sells to visitors ships: the flow, the hook it is made of with the loader of
    // Cloudflare's script, the summary it shares with the customer's checkout, and the words of its
    // English. A host that sells to customers only does not: the scenario above is not in it.
    // Measured at 67 564 bytes, up to 68 337: the hook, as above, and the flow's words for an address
    // that is wrong, a trial's price, and the form's own messages.
    // Measured at 68 606 bytes, up from 68 337: what the flow says of what it knows and no more,
    // the steps it shows a visitor, and the new-tab description of the "Powered by" link.
    // Measured at 68 963 bytes, up from 68 606: the review of a paid plan (its renewal, its price in
    // the card's format), the warning tone of an amount that changed, and the sentence about a trial
    // that asks for no card.
    // Measured at 69 768 bytes, up from 68 963: what the hook grew by, as above, the check that
    // failed told apart from a script that could not load, and the review that does not draw the
    // figures of an amount that changed after the setup.
    // Measured at 70 159 bytes, up from 69 777: the company field and the optional mode of both
    // fields, with their English words (label, hint, required message, the mark of an optional
    // field) and the hook's company beside its name.
    // Measured at 73 315 bytes, up from 72 649: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 74 293 bytes, up from 73 315: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 74 625 bytes, up from 74 291: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 75 964 bytes, up from 75 393: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 76 471 bytes, up from 76 393: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 76 541 bytes, up from 76 471: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 76 725 bytes, up from 76 541: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 77 823 bytes, up from 76 725: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    // Measured at 78 031 bytes, up from 77 823: tailwind-merge 3.7.3, which every styled
    // react-ui scenario carries (each grew by 155 to 211 bytes). The budget rises by 250.
    name: "react-ui · AnonymousCheckoutFlow + KaitenProvider + KaitenStyleRoot",
    code: `import { AnonymousCheckoutFlow, KaitenProvider, KaitenStyleRoot } from "@kaitencloud/react-ui"; console.log(AnonymousCheckoutFlow, KaitenProvider, KaitenStyleRoot);`,
    // Measured at 79 039 bytes, up from 78 031: Base UI 1.10, as in the checkout. The budget rises by 1050.
    budgetGzip: 79_250,
  },
  {
    // What a host that shows a customer how they pay ships: the card, the billing hooks that add or
    // replace a payment method and open the provider's portal, and the words of its English.
    // Measured at 46 058 bytes: the refusals of an anonymous checkout, as above.
    // Measured at 46 263 bytes, up from 46 058: the text colours of the feedback tones and the
    // new-tab description of links. The jump to 47 193 that an earlier note blamed on the tones was the
    // checkout's English words, which the shared action imported for that one description: it reads
    // it from a module of its own now.
    // Measured at 46 375 bytes, up from 46 263: the warning tone of the shared messages.
    // Measured at 46 433 bytes: the listener of the payment method hook, set before the popup opens.
    // Measured at 49 252 bytes, up from 48 610: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 50 165 bytes, up from 49 252: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 50 484 bytes, up from 50 163: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 51 154 bytes, up from 50 657: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 51 555 bytes, up from 51 506: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 51 619 bytes, up from 51 555: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 51 774 bytes, up from 51 619: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 52 791 bytes, up from 51 774: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    // Measured at 52 997 bytes, up from 52 791: tailwind-merge 3.7.3, which every styled
    // react-ui scenario carries (each grew by 155 to 211 bytes). The budget rises by 250.
    name: "react-ui · PaymentMethodCard + KaitenProvider + KaitenStyleRoot",
    code: `import { PaymentMethodCard, KaitenProvider, KaitenStyleRoot } from "@kaitencloud/react-ui"; console.log(PaymentMethodCard, KaitenProvider, KaitenStyleRoot);`,
    budgetGzip: 53_200,
  },
  {
    // What a host that shows a customer their trial ships: the banner, the billing hooks that add a
    // card and end the trial, and the words of its English.
    // Measured at 46 991 bytes.
    // Measured at 47 131 bytes: the listener of the payment method hook, set before the popup opens.
    // Measured at 49 944 bytes, up from 49 278: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 50 847 bytes, up from 49 944: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 51 166 bytes, up from 50 844: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 51 811 bytes, up from 51 347: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 52 208 bytes, up from 52 136: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 52 269 bytes, up from 52 208: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 52 424 bytes, up from 52 269: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 53 503 bytes, up from 52 424: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    // Measured at 53 714 bytes, up from 53 503: tailwind-merge 3.7.3, which every styled
    // react-ui scenario carries (each grew by 155 to 211 bytes). The budget rises by 250.
    name: "react-ui · TrialBanner + KaitenProvider + KaitenStyleRoot",
    code: `import { TrialBanner, KaitenProvider, KaitenStyleRoot } from "@kaitencloud/react-ui"; console.log(TrialBanner, KaitenProvider, KaitenStyleRoot);`,
    budgetGzip: 54_050,
  },
  {
    // What a host that shows a customer their licence and its usage ships: the block, the shared
    // meter, the note on where a limit comes from and the words of that note's English. It reads the
    // snapshot, and the portal's subscription to know a trial, so it carries no billing hook.
    // Measured at 52 088 bytes, then 52 427 with tailwind-merge 3.7.1, which every react-ui
    // scenario carries. The budget rises by 350.
    // Measured at 52 992 bytes, up from 52 423: per-resource usage, as in the first
    // scenario. The budget rises by 600.
    // Measured at 53 137 bytes, up from 53 073: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 53 283 bytes, up from 53 137: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 53 451 bytes, up from 53 283: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 54 573 bytes, up from 53 451: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "react-ui · LicenseUsage + KaitenProvider + KaitenStyleRoot",
    code: `import { LicenseUsage, KaitenProvider, KaitenStyleRoot } from "@kaitencloud/react-ui"; console.log(LicenseUsage, KaitenProvider, KaitenStyleRoot);`,
    budgetGzip: 54_950,
  },
  {
    // What a host that offers a customer portal ships: the sections, the billing hooks they
    // change a subscription with, and the words of their English. A host that offers none does
    // not: the scenarios above are not in it.
    // Measured at 59 051 bytes, up from under 58 200: the usage rule of the Kaiten console, which the
    // meters and the status badges of the sections read (the ceiling, the state, its tone and
    // badge), the meter's allowance band and tick, and the new words of the English.
    // Measured at 59 498 bytes, up from 58 943: the refusals of a change to an add-on, named by
    // the hook and said in their own words, and the fee an add-on is offered at.
    // Measured at 59 702 bytes, up from 59 498: the rule an add-on is offered to a subscription by,
    // and the two refusals of a change that had no words of their own.
    // Measured at 61 543 bytes, up from 59 730: the add-ons panel, where quantities are set and
    // confirmed together, with the summary of what each change does; the native dialog it opens
    // in, which only the paywall carried; and the words of its English.
    // Measured at 61 771 bytes, up from 61 555: what the add-ons panel says of a trial, of a
    // subscription that waits for its payment and of a renewal that changes the billing period.
    // Measured at 62 254 bytes, up from 61 771: the state the plan card and the add-ons card share
    // about the panel, which keeps it and its sentence on screen and says the changes once, and the
    // plan's actions in components of their own.
    // Measured at 62 458 bytes, up from 62 350: the price an add-on in the shape of 1.0 is judged
    // by, which the portal shares with the checkout.
    // Measured at 62 537 bytes, up from 62 463: the state of a subscription that waits for its
    // first payment, what the plan card says of it, and the words of its English.
    // Measured at 62 593 bytes, up from 62 537: what cancelling a subscription that ends at once
    // says, and the words of its English.
    // Measured at 62 833 bytes, up from 62 593: the refusals of an anonymous checkout, as above.
    // Measured at 63 011 bytes, up from 62 833: the feedback tones and the new-tab description, as above.
    // Measured at 65 068 bytes, up from 63 011: redeeming a code on a live subscription (the hook and
    // its states, what a code gives said in sentences, the list of redemptions in force) and the words
    // of its English.
    // Measured at 65 207 bytes, up from 65 068: the listener of the payment method hook, as above.
    // Measured at 70 163 bytes, up from 69 509: what the provider does once a read has failed, as in
    // the first scenario. The budget rises by as much.
    // Measured at 71 104 bytes, up from 70 163: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 71 456 bytes, up from 71 102: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 72 224 bytes, up from 71 691: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 72 729 bytes, up from 72 662: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 72 865 bytes, up from 72 729: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 73 033 bytes, up from 72 865: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 74 184 bytes, up from 73 033: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "react-ui · CustomerPortal + KaitenProvider + KaitenStyleRoot",
    code: `import { CustomerPortal, KaitenProvider, KaitenStyleRoot } from "@kaitencloud/react-ui"; console.log(CustomerPortal, KaitenProvider, KaitenStyleRoot);`,
    budgetGzip: 74_950,
  },
  {
    // Measured at 93 302 bytes, up from 79 688: Base UI's radio group, as in the checkout (12.4 KB),
    // and the Kaiten console's usage rule, as in the customer portal (1.3 KB).
    // Measured at 93 901 bytes, up from 93 705: what the customer portal grew by, as above.
    // Measured at 94 081 bytes, up from 93 933: what the checkout grew by, as above.
    // Measured at 95 126 bytes, up from 94 081: the customer portal's add-ons panel, as above, less
    // the dialog, which the paywall already brought.
    // Measured at 96 165 bytes, up from 95 138: what the checkout grew by, as above.
    // Measured at 96 378 bytes, up from 96 165: what the customer portal grew by, as above.
    // Measured at 96 845 bytes, up from 96 378: what the customer portal grew by, as above.
    // Measured at 97 278 bytes, up from 96 938: what the checkout grew by, as above.
    // Measured at 97 507 bytes, up from 97 327: what the checkout and the customer portal grew by
    // for a subscription that waits for its first payment, as above.
    // Measured at 97 714 bytes, up from 97 507: what the checkout and the customer portal grew by
    // for a cancellation that ends at once and a customer back at the checkout, as above.
    // Measured at 97 923 bytes, up from 97 714: the refusals of an anonymous checkout, as above.
    // Measured at 105 881 bytes, up from 98 007: the anonymous checkout, with its hook, its words in
    // English and the billing periods' choice it shares with the customer's checkout.
    // Measured at 106 719 bytes, up from 105 881: what the hook and the flow grew by, as above.
    // Measured at 106 964 bytes, up from 106 719: what the anonymous checkout grew by, as above.
    // Measured at 108 472 bytes, up from 106 964: the trial banner, with the hooks and the words it
    // is made of.
    // Measured at 110 468 bytes, up from 108 472: redeeming a code, as above.
    // Measured at 110 793 bytes, up from 110 468: the anonymous checkout's review and the warning tone.
    // Measured at 111 688 bytes, up from 110 793: what the anonymous checkout and the hooks that open
    // a popup grew by, as above.
    // Measured at 112 248 bytes, up from 111 694: the company field of the anonymous checkout, as above.
    // Measured at 118 100 bytes, up from 117 077: the API's table of minor units, as in the first
    // scenario. The budget rises by as much.
    // Measured at 118 419 bytes, up from 118 097: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    // Measured at 120 266 bytes, up from 119 291 (the notes above stopped at 118 419, and what the
    // tree grew by since was not written down): the licence usage block, 975 bytes. The budget rises
    // by 1 000, that growth rounded up to 50 bytes.
    // Measured at 121 652 bytes, up from 120 832: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 122 344 bytes, up from 122 121: the warning for a slug the portal does not
    // list, as in "core · everything", and the checkout's sentence for a quota refusal that
    // names no entitlement. The budget rises by 250, that growth rounded up to 50 bytes.
    // Measured at 122 436 bytes, up from 122 344: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 123 001 bytes, up from 122 436: checking one resource, as in the first
    // scenario. The budget rises by as much.
    // Measured at 123 175 bytes, up from 123 001: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 124 413 bytes, up from 123 175: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    // Measured at 124 591 bytes, up from 124 413: tailwind-merge 3.7.3, which every styled
    // react-ui scenario carries (each grew by 155 to 211 bytes). The budget rises by 200.
    name: "react-ui · everything",
    code: `import * as all from "@kaitencloud/react-ui"; console.log(all);`,
    // Measured at 125 570 bytes, up from 124 611: Base UI 1.10, as in the checkout. The budget rises by 1000.
    budgetGzip: 125_800,
  },
  {
    // Measured at 16 804 bytes, up from 16 275: per-resource usage, as in the first
    // scenario. The budget rises by as much.
    // Measured at 16 953 bytes, up from 16 890: forgetting a resource's counter, as in the first
    // scenario. The budget rises by as much.
    // Measured at 17 141 bytes, up from 16 953: what an entitlement's limit applies to, as in the first
    // scenario. The budget rises by as much.
    // Measured at 18 211 bytes, up from 17 141: combined entitlements, as in the first
    // scenario. The budget rises by as much.
    name: "client · KaitenClient alone",
    code: `import { KaitenClient } from "@kaitencloud/client"; console.log(KaitenClient);`,
    // Measured at 14 935 bytes once the `ai` namespace (KTN-201), which every
    // KaitenClient holds, met main's keyed usage reports and anonymous
    // checkout: 12.0 KB when the namespace landed on its own branch.
    // Measured at 16 220 bytes, up from 15 889: the snapshot's effective set, as in the
    // first scenario. The budget rises by as much.
    budgetGzip: 18_700,
    headless: true,
    resolveDir: FROM_NODE,
  },
  {
    // What a customer portal or a checkout ships: the customer-session client.
    // Measured at 9 751 bytes, up from 9 585: the four refusals of an anonymous checkout
    // the errors tell apart (a Turnstile token refused or out of reach, a session closed, a due
    // amount changed), which every client of the package reads its refusals through.
    // Measured at 9 989 bytes, up from 9 751: the trial block of the portal, the members of a
    // redemption and the call that redeems a code.
    // Measured at 10 039 bytes, up from 9 989: the headers of the two public clients are built in one
    // place.
    name: "client · KaitenSessionClient alone",
    code: `import { KaitenSessionClient } from "@kaitencloud/client"; console.log(KaitenSessionClient);`,
    budgetGzip: 10_350,
    headless: true,
    resolveDir: FROM_NODE,
  },
  {
    // What a page that sells a plan to a visitor with no account ships: the anonymous checkout
    // client, which a host that offers none does not.
    //
    // Measured at 9 740 bytes, up from 9 174: the checks of every bound the API sets on a
    // start (lengths counted in characters, the members it does not know), the token kept for
    // the 24 hours a closed session can still be read, the refusal of an answer outside the
    // closed unions, and `clearCheckoutReturn`.
    // Measured at 9 768 bytes, up from 9 740: the shape check of a start is exported for a page to run
    // before it takes a token, and the headers are built in one place.
    name: "client · KaitenAnonymousCheckoutClient alone",
    code: `import { KaitenAnonymousCheckoutClient } from "@kaitencloud/client"; console.log(KaitenAnonymousCheckoutClient);`,
    budgetGzip: 10_100,
    headless: true,
    resolveDir: FROM_NODE,
  },
];

/** What a scenario must not contain: nothing, the styled dependencies, or all UI. */
function forbiddenOf(scenario) {
  if (scenario.headless) return UI_ONLY;
  if (scenario.unstyled) return STYLED_ONLY;
  return [];
}

/** The package a bundled input file belongs to, from its path. */
function packageOf(file) {
  const marker = "node_modules/";
  const at = file.lastIndexOf(marker);
  if (at === -1) {
    const workspace = file.match(/^packages\/([^/]+)\//);
    return workspace ? `@kaitencloud/${workspace[1]}` : file;
  }
  const [first, second] = file.slice(at + marker.length).split("/");
  return first.startsWith("@") ? `${first}/${second}` : first;
}

export async function measure(scenario) {
  const result = await esbuild.build({
    stdin: {
      contents: scenario.code,
      resolveDir: scenario.resolveDir ?? FROM_REACT,
      loader: "js",
      sourcefile: "host-entry.js",
    },
    absWorkingDir: repoRoot,
    bundle: true,
    format: "esm",
    platform: "browser",
    minify: true,
    write: false,
    metafile: true,
    external: [...EXTERNAL, ...externalOf(forbiddenOf(scenario))],
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });

  const output = result.outputFiles[0].contents;
  const [{ inputs, imports }] = Object.values(result.metafile.outputs);
  const byPackage = new Map();
  for (const [file, info] of Object.entries(inputs)) {
    const pkg = packageOf(file);
    byPackage.set(pkg, (byPackage.get(pkg) ?? 0) + info.bytesInOutput);
  }

  return {
    minified: output.length,
    gzip: gzipSync(output).length,
    packages: [...byPackage.entries()].sort((a, b) => b[1] - a[1]),
    imported: imports.filter((entry) => entry.external).map((entry) => entry.path),
  };
}

/**
 * What a scenario's bundle holds that it must not: a forbidden package that made it
 * into the output, and an import of the output left external that is forbidden too.
 * A headless scenario forbids every import it leaves external, React included, since
 * only React and the UI packages are left external. Nothing for a scenario that
 * holds nothing back.
 */
export function leaksOf(scenario, { packages, imported }) {
  const forbidden = forbiddenOf(scenario);
  if (forbidden.length === 0) return [];
  const isForbidden = (name) => forbidden.some((prefix) => name.startsWith(prefix));
  return [
    ...packages.map(([pkg]) => pkg).filter(isForbidden),
    ...imported.filter(scenario.headless ? () => true : isForbidden),
  ];
}

const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;

async function main() {
  let failed = false;
  for (const scenario of SCENARIOS) {
    const { minified, gzip, packages, imported } = await measure(scenario);
    const overBudget = gzip > scenario.budgetGzip;
    const leaked = leaksOf(scenario, { packages, imported });
    const bad = !report && (overBudget || leaked.length > 0);
    failed ||= bad;

    const margin = scenario.budgetGzip - gzip;
    const delta = (((gzip - scenario.budgetGzip) / scenario.budgetGzip) * 100).toFixed(0);
    console.log(
      `${bad ? "✗" : "✓"} ${scenario.name}: ${kb(gzip)} gzip (${kb(minified)} minified), ` +
        `budget ${kb(scenario.budgetGzip)} (${delta}%); ` +
        `${gzip} of ${scenario.budgetGzip} bytes, margin ${margin} bytes`,
    );
    for (const [pkg, bytes] of packages.slice(0, 5)) {
      // MINIFIED bytes, not gzip: esbuild's metafile reports each input's
      // contribution to the output, and gzip is a property of the whole file, not
      // of a slice of it. Said out loud because the headline on the line above IS
      // gzip, and reading these as gzip is how `tailwind-merge` got quoted at
      // 26 KB in a review when it costs 8.3.
      console.log(`    ${kb(bytes).padStart(9)}  ${pkg} (min)`);
    }
    if (overBudget) {
      console.log(
        `    over budget by ${kb(gzip - scenario.budgetGzip)} — raise it in scripts/check-bundle-size.mjs if the growth is intended, and say so in the changeset`,
      );
    }
    if (leaked.length > 0) {
      console.log(
        scenario.headless
          ? `    UI-only code in a headless bundle: ${leaked.join(", ")} — a module reachable from this entry imports React, a styled component or a primitive that draws`
          : `    Styled dependencies in an unstyled bundle: ${leaked.join(", ")} — a module reachable from this entry imports a styled component, a Radix or Base UI primitive or cva/tailwind-merge`,
      );
    }
  }

  if (failed) {
    console.error("\nbundle-size budgets: FAILED");
    process.exit(1);
  }
  console.log(report ? "\nbundle-size budgets: report only" : "\nbundle-size budgets: ok");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
