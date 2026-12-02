// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import * as React from "react";

import {
  CHECKOUT_RETURN_PARAM,
  CheckoutSessionClosedError,
  DueTodayChangedError,
  checkStartCheckoutInput,
  clearCheckoutReturn,
  readCheckoutReturn,
  type CheckoutBillingPeriod,
  type CheckoutConfirmation,
  type CheckoutDueToday,
  type CheckoutPaymentStatus,
  type CheckoutPriceChoice,
  type CheckoutSession,
  type CheckoutSessionOpened,
  type CheckoutSessionPreview,
  type CheckoutSessionStatus,
  type TrialRefusedReason,
} from "@kaitencloud/client";

import { useKaitenContext, useKaitenDataContext } from "../../providers/kaiten-provider.tsx";
import { notifyHost } from "../../lib/host-callback.ts";
import { isProduction } from "../../lib/production.ts";
import { useTrackHook } from "../../telemetry/context.tsx";
import { isPlausibleEmail } from "./checkout-selection.ts";
import { anonymousCheckoutProblem, type AnonymousCheckoutProblem } from "./anonymous-refusals.ts";
import {
  announceReturn,
  clearKaitenParams,
  clearPending,
  closeSetupPage,
  currentPageUrl,
  openSetupPage,
  readPending,
  savePending,
  type SetupPageOpening,
} from "./setup-return.ts";
import { useReturnListener } from "./use-setup-return.ts";
import { useTurnstile, type TurnstileOptions, type TurnstileWidget } from "./use-turnstile.ts";

/**
 * Where an anonymous checkout stands:
 * - `selecting`: the visitor is choosing, giving an e-mail and passing the check;
 * - `starting`: the checkout is being started, and the server computes what is due;
 * - `review`: the checkout is started, and the visitor sees what is due before they confirm;
 * - `confirming`: the checkout is being confirmed;
 * - `awaiting_payment_method`: the visitor was sent to the payment provider's page to save a payment
 *   method, and the checkout goes on when they are back;
 * - `completing`: the payment method is saved and the confirm that was to complete the checkout was
 *   refused, so Kaiten completes it by itself: the session is read until it settles. It cannot be
 *   started over (`canReset` is `false`): a second checkout would charge the buyer twice;
 * - `awaiting_payment`: the payment method is saved and the first payment is being made: the
 *   session is read until it settles;
 * - `completed`: the customer, the instance and the subscription exist;
 * - `closed`: the session is over without them: `closedAs` says whether it was abandoned or expired;
 * - `lost`: this browser holds no token for the session. It may have been paid for and completed.
 *
 * A minor release may add a step; keep a `default` branch (see STABILITY.md, "Unions that grow").
 */
export type AnonymousCheckoutStep =
  | "selecting"
  | "starting"
  | "review"
  | "confirming"
  | "awaiting_payment_method"
  | "completing"
  | "awaiting_payment"
  | "completed"
  | "closed"
  | "lost";

/** What a visitor has chosen and typed. */
export interface AnonymousCheckoutSelection {
  /**
   * The id of the price being bought (`BillingPrice.id`), named as in `useCheckout`. The client
   * sends it to the API as `priceId`. `null` until one is chosen.
   */
  licensePriceId: string | null;
  /**
   * A version of a public plan with `billingPeriod`, to name the price without its id: for a page
   * that knows its plans and does not read the catalogue. Read when `licensePriceId` is `null`.
   */
  licenseSlug: string | null;
  billingPeriod: CheckoutBillingPeriod | null;
  /** The add-ons wanted, by slug, with how many units of each. A quantity of 0 is none. */
  addOns: Record<string, number>;
  /** The voucher code the visitor typed, `""` for none. It goes in the body of the start and nowhere else. */
  voucherCode: string;
  /** `true` declines the plan's trial: the start sends `trial: false`. */
  skipTrial: boolean;
  /** The buyer's e-mail. It becomes the customer's billing e-mail once the checkout completes. */
  email: string;
  /**
   * The buyer's name, if the page asks for one. With no `company`, the start sends it as the
   * `customerName`, which the new customer and its instance are named after. The hook keeps it for
   * the page too, which gets it in `onStarted` and `onSubscribed`.
   */
  name: string;
  /**
   * The buyer's company, if the page asks for one. The start sends it as the `customerName`, which
   * the new customer and its instance are named after; with neither a company nor a `name`, Kaiten
   * names both after the `email`. The hook keeps it for the page too, which gets it in `onStarted`
   * and `onSubscribed`.
   */
  company: string;
}

/** What the start computed, and the confirm may have changed: what a visitor is shown before they pay. */
export interface AnonymousCheckoutQuote {
  sessionId: string;
  email: string;
  /** What is billed today, the server's totals and the lines they come from. The SDK adds nothing up. */
  dueToday: CheckoutDueToday;
  /** The end of the trial the subscription starts with; `null` without one. */
  trialEndsAt: string | null;
  /** Why no trial is granted, when the plan has one: `"ALREADY_CONSUMED"` when this e-mail had it. */
  trialRefusedReason: TrialRefusedReason | null;
  /** Whether the visitor goes to the payment provider's page to save a payment method. */
  requiresPaymentMethod: boolean;
}

/** The payment provider's page where the visitor saves a payment method. */
export interface AnonymousCheckoutSetup {
  url: string;
  expiresAt: string;
  /**
   * How it was opened here: `popup` or `redirect`; `null` when this page was only loaded back, or
   * the page is not opened yet. A minor release may add a way, which the hook handles itself: take
   * one you do not know as `null`, with `url` to open the page again and `resume()` once the visitor
   * is back (STABILITY.md, "Unions that grow").
   */
  opening: SetupPageOpening | null;
}

/** An amount that changed between what the visitor saw and what the confirm found. */
export interface AnonymousCheckoutChange {
  /** What the visitor was shown. */
  previous: AnonymousCheckoutQuote;
  /** What it is now, the quote of the step. */
  current: AnonymousCheckoutQuote;
}

/** How paying the first invoice stands, in `awaiting_payment` and after. */
export interface AnonymousCheckoutPayment {
  /**
   * `processing` (not known yet), `requires_action` (the visitor must authorise it on
   * `hostedInvoiceUrl`), `failed` (the payment was refused: the same page lets them pay again),
   * `paid`, `not_required`. Open: more may come.
   */
  status: CheckoutPaymentStatus;
  hostedInvoiceUrl: string | null;
  /**
   * `polling` while the session is read on a schedule, `gave_up` when the schedule ran out first (the
   * session is then read once more each time the window takes focus), `idle` otherwise. A state a
   * minor release adds takes its case from another: take one you do not know as not settled.
   */
  settlement: "idle" | "polling" | "gave_up";
}

/** What `onSubscribed` is given: the checkout that completed. */
export interface AnonymousCheckoutOutcome {
  sessionId: string;
  /**
   * The reference the page gave the start, echoed. Linking the buyer to an account is the vendor's,
   * through the signed `checkout_session.v1.completed` event its backend receives: this outcome is
   * what a browser reports, and a visitor can fake it.
   */
  clientReferenceId: string | null;
  /** The completed session: the e-mail, and the customer and instance slugs the completion created. */
  session: CheckoutSession;
  /** The name the visitor typed, kept in this tab since the start. `null` when none was typed or it was lost. */
  name: string | null;
  /** The company the visitor typed, kept in this tab since the start. `null` when none was typed or it was lost. */
  company: string | null;
}

export interface UseAnonymousCheckoutOptions {
  /** What the checkout starts with, from a pricing table for instance. */
  initial?: Partial<AnonymousCheckoutSelection>;
  /**
   * Where the payment provider's page sends the visitor back to, with `kaiten_checkout_session`
   * appended: https, or http on localhost, on an origin the publishable key allows, at most 2,048
   * characters (a longer one is refused with a `TypeError` before a Turnstile token is spent).
   * Default: this page, minus its fragment and any `kaiten_*` parameter, and minus its query too
   * when the address would be too long to send. Mount the hook on that page: the checkout goes on
   * from there.
   */
  returnUrl?: string;
  /**
   * Your own reference for the buyer, at most 255 characters. Echoed on the checkout's events.
   * Untrusted once it comes back through a browser: a visitor can change it, and a value taken from
   * a request parameter of your page is the visitor's too. Link a buyer to an account from the
   * signed `checkout_session.v1.completed` event your backend receives, never from this value read
   * in the browser.
   */
  clientReferenceId?: string;
  /** How the Turnstile widget looks. */
  turnstile?: TurnstileOptions;
  /** What sends this page to the provider's, when the browser blocks the popup. Default `location.assign`. */
  navigate?: (url: string) => void;
  /** How often a payment that is being made is read, in milliseconds. Default 5000. */
  pollIntervalMs?: number;
  /** How long it is read before the hook gives up and waits for the window to take focus. Default 10 minutes. */
  giveUpAfterMs?: number;
  /**
   * Called once when a checkout is started, with its id, before the visitor is sent anywhere: the
   * place to record the name and the company they typed against the session if the page keeps them.
   * What it throws is reported on the console and changes nothing: the checkout stays started.
   */
  onStarted?: (started: {
    sessionId: string;
    email: string;
    name: string | null;
    company: string | null;
  }) => void;
  /**
   * Called once when the checkout completes, in this window, whether the visitor paid here or came
   * back. What it throws is reported on the console and changes nothing: the checkout stays completed.
   */
  onSubscribed?: (outcome: AnonymousCheckoutOutcome) => void;
}

export interface UseAnonymousCheckoutResult {
  /**
   * Whether a visitor can check out here: the provider was given an anonymous checkout client, and
   * the catalogue says the publishable key may start one, with the site key of its widget. A page
   * that is back from the payment provider goes on whether this is `true` or not.
   */
  available: boolean;
  /** `true` while the catalogue that says so is read. */
  isLoading: boolean;
  selection: AnonymousCheckoutSelection;
  select: (patch: Partial<AnonymousCheckoutSelection>) => void;
  /** Chooses the price (the plan, at a billing period) by its `BillingPrice.id`. */
  selectPrice: (licensePriceId: string | null) => void;
  setEmail: (email: string) => void;
  setName: (name: string) => void;
  setCompany: (company: string) => void;
  /** Sets the voucher code, `""` for none. */
  setVoucherCode: (code: string) => void;
  /** Sets how many units of an add-on are wanted; `0` is none. */
  setAddonQuantity: (addonSlug: string, quantity: number) => void;
  /** Declines the plan's trial, or takes it again. The styled `AnonymousCheckoutFlow` never calls it. */
  setSkipTrial: (skip: boolean) => void;
  step: AnonymousCheckoutStep;
  /** Whether {@link start} will start the checkout: a price, a plausible e-mail, and a Turnstile token in hand. */
  canStart: boolean;
  /**
   * Starts the checkout with the Turnstile token the widget gave, and the step becomes `review` with
   * what is due. One token, one start: the widget is reset for the next. Resolves to the quote, or
   * `null` when the start was refused (see `problem`).
   */
  start: () => Promise<AnonymousCheckoutQuote | null>;
  /**
   * Asks what the selection would bill, writing nothing (`dryRun`). It spends a Turnstile token like a
   * start does, so it is for a page that wants a price before it asks for an e-mail, never one to run
   * on every change. Resolves to the preview, or `null` when it was refused.
   */
  previewQuote: () => Promise<CheckoutSessionPreview | null>;
  /** What the last {@link previewQuote} computed for the current selection, `null` when none, or the selection moved. */
  previewed: CheckoutSessionPreview | null;
  /** What is due, in `review` and after. */
  quote: AnonymousCheckoutQuote | null;
  /** Set in `review` when the confirm found a different amount than the visitor was shown: they see both and decide. */
  changed: AnonymousCheckoutChange | null;
  /**
   * Confirms the checkout. A free plan, and a trial that needs no payment method, complete at once;
   * any other sends the visitor to the payment provider's page (a popup, or this page in its place)
   * and goes on when they come back. If the confirm finds another amount before any payment method
   * is captured (a trial used up meanwhile, say), the step stays `review` with `changed`, and
   * confirming again accepts the new amount. An amount that changes after the payment method was
   * saved, or on a path with no payment method, is not accepted that way: nothing was charged, the
   * step is `review` with a `due_today_changed` problem, and the visitor starts over with
   * {@link reset}.
   */
  confirm: () => Promise<void>;
  /**
   * Goes on after the visitor was on the payment provider's page: it happens by itself when the page
   * is loaded back, or the popup is done. Call it for one that was closed first.
   */
  resume: () => Promise<void>;
  /** The payment provider's page, while `awaiting_payment_method`; `null` in every other step. */
  setup: AnonymousCheckoutSetup | null;
  /** Whether the visitor says they are back and the provider has no payment method yet. */
  setupIncomplete: boolean;
  /** The session as last read, in `awaiting_payment` and after. */
  session: CheckoutSession | null;
  /**
   * How the first payment stands, in `awaiting_payment` and `completed`; `null` before. A checkout
   * that completed with nothing to pay (a free plan, a trial that needs no payment method) is
   * `not_required`.
   */
  payment: AnonymousCheckoutPayment | null;
  /** Reads the session once now, whatever the schedule says. */
  check: () => void;
  /** The checkout that completed, once it did. */
  outcome: AnonymousCheckoutOutcome | null;
  /** How the session ended, when `closed`: `ABANDONED` or `EXPIRED`. */
  closedAs: CheckoutSessionStatus | null;
  /**
   * What the last attempt was refused with, for a screen to word. `null` after a success. A
   * widget that could not load is not here but in `turnstile.status`.
   */
  problem: AnonymousCheckoutProblem | null;
  /** The error of the last attempt itself, with its status and code. */
  error: Error | null;
  /**
   * Starts over, with what was chosen kept and a fresh Turnstile token to be had: from `review`, from
   * the payment provider's page, from a session that `closed`, or one that is `lost`. It closes the
   * popup the provider's page was opened in, so that a card saved there afterwards cannot complete
   * the checkout that was given up. It does nothing while a call is in flight, while Kaiten
   * completes the checkout (`completing`), while a payment is being made or once the checkout
   * completed, since a second checkout for a buyer who paid creates a second customer and charges
   * them twice.
   */
  reset: () => void;
  /**
   * Whether {@link reset} starts over in this step. Offer the visitor to start again, or to change
   * their choices, only when it is `true`: it is `false` while Kaiten completes the checkout by
   * itself (`completing`), as it is while a call is in flight, a payment is made, or once the
   * checkout completed.
   */
  canReset: boolean;
  /** The widget of the check the start needs: put `turnstile.ref` on the element it is drawn in. */
  turnstile: TurnstileWidget;
}

interface Flow {
  step: AnonymousCheckoutStep;
  sessionId: string | null;
  quote: AnonymousCheckoutQuote | null;
  changed: AnonymousCheckoutChange | null;
  setup: AnonymousCheckoutSetup | null;
  setupIncomplete: boolean;
  session: CheckoutSession | null;
  closedAs: CheckoutSessionStatus | null;
  outcome: AnonymousCheckoutOutcome | null;
  error: Error | null;
}

const SELECTING: Flow = {
  step: "selecting",
  sessionId: null,
  quote: null,
  changed: null,
  setup: null,
  setupIncomplete: false,
  session: null,
  closedAs: null,
  outcome: null,
  error: null,
};

const DEFAULT_POLL_INTERVAL_MS = 5_000;
const DEFAULT_GIVE_UP_AFTER_MS = 10 * 60_000;

const CLOSED: ReadonlySet<string> = new Set(["COMPLETED", "ABANDONED", "EXPIRED"]);

/** The steps {@link UseAnonymousCheckoutResult.reset} starts over from. */
const RESETTABLE: ReadonlySet<AnonymousCheckoutStep> = new Set([
  "review",
  "awaiting_payment_method",
  "closed",
  "lost",
]);

/** The problem of a checkout Kaiten completes by itself, once the hook stopped waiting for it. */
const COMPLETION_PENDING: AnonymousCheckoutProblem = { kind: "completion_pending" };

/**
 * Names the session in the address, as the provider's page does when it sends the visitor back, so
 * that a reload finds the checkout Kaiten is completing rather than a form to start another. A page
 * the provider sent back has it already; the page that opened the provider's in a popup has not.
 */
function markCheckoutReturn(sessionId: string): void {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.get(CHECKOUT_RETURN_PARAM) === sessionId) return;
    url.searchParams.set(CHECKOUT_RETURN_PARAM, sessionId);
    window.history.replaceState(window.history.state, "", url);
  } catch {
    // An address that cannot be changed leaves the wait to this page: a reload would lose it.
  }
}

export function emptyAnonymousSelection(
  initial: Partial<AnonymousCheckoutSelection> = {},
): AnonymousCheckoutSelection {
  return {
    licensePriceId: initial.licensePriceId ?? null,
    licenseSlug: initial.licenseSlug ?? null,
    billingPeriod: initial.billingPeriod ?? null,
    addOns: { ...initial.addOns },
    voucherCode: initial.voucherCode ?? "",
    skipTrial: initial.skipTrial ?? false,
    email: initial.email ?? "",
    name: initial.name ?? "",
    company: initial.company ?? "",
  };
}

/** Whether the selection names a price, by id or by plan and period. */
const namesPrice = (selection: AnonymousCheckoutSelection): boolean =>
  selection.licensePriceId !== null ||
  (selection.licenseSlug !== null && selection.billingPeriod !== null);

/** The part of the request a selection is: the price, the add-ons, the code and the trial. */
type SelectionRequest = CheckoutPriceChoice & {
  addOns?: { addonSlug: string; quantity: number }[];
  voucherCode?: string;
  trial?: boolean;
};

function requestOf(selection: AnonymousCheckoutSelection): SelectionRequest {
  const addOns = Object.entries(selection.addOns)
    .filter(([, quantity]) => Number.isInteger(quantity) && quantity > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([addonSlug, quantity]) => ({ addonSlug, quantity }));
  const voucherCode = selection.voucherCode.trim();
  return {
    ...(selection.licensePriceId !== null
      ? { priceId: selection.licensePriceId }
      : { licenseSlug: selection.licenseSlug ?? "", billingPeriod: selection.billingPeriod ?? "" }),
    ...(addOns.length ? { addOns } : {}),
    ...(voucherCode ? { voucherCode } : {}),
    ...(selection.skipTrial ? { trial: false } : {}),
  };
}

/** What a quote is, of a session opened by the start or a session read. */
function quoteOf(
  source: CheckoutSessionOpened | CheckoutSession,
  email: string,
): AnonymousCheckoutQuote {
  return {
    sessionId: source.sessionId,
    email: "email" in source ? source.email : email,
    dueToday: source.dueToday,
    trialEndsAt: source.trialEndsAt,
    trialRefusedReason: source.trialRefusedReason,
    requiresPaymentMethod: source.requiresPaymentMethod,
  };
}

/** Whether what a visitor was shown is no longer what is due or when the trial ends. */
const differs = (shown: AnonymousCheckoutQuote, now: AnonymousCheckoutQuote): boolean =>
  shown.dueToday.total !== now.dueToday.total ||
  shown.dueToday.currencyCode !== now.dueToday.currencyCode ||
  shown.trialEndsAt !== now.trialEndsAt;

/** The longest `returnUrl` the API takes, in characters. */
const RETURN_URL_MAX = 2_048;
/** The longest default `returnUrl` sent with its query: room is left for what the API appends. */
const RETURN_URL_WITH_QUERY_MAX = 1_900;

const codePoints = (value: string): number => Array.from(value).length;

/**
 * Where the provider sends the visitor back to when the page did not say: this page, and its query
 * too unless that makes the address too long to be sent.
 */
function defaultReturnUrl(): string {
  const page = currentPageUrl();
  if (codePoints(page) <= RETURN_URL_WITH_QUERY_MAX) return page;
  try {
    const url = new URL(page);
    url.search = "";
    return url.toString();
  } catch {
    return page;
  }
}

/** Before the browser paints where it can, so that a screen is never drawn only to be replaced; an effect on a server. */
const useBeforePaint = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

const asError = (thrown: unknown): Error =>
  thrown instanceof Error ? thrown : new Error(String(thrown));

/**
 * A visitor's checkout of a plan, with no account, from choosing it to having bought it, without a
 * line of markup: the selection and the e-mail, the Turnstile check, the start, what is due, the
 * payment provider's page for a payment method and the way back from it, and what became of the
 * payment.
 *
 * Nothing here adds a price up. The server computes `dueToday` at the start, a trial included, and
 * the checkout bills exactly that. A Turnstile token is single-use, so one start spends one, a
 * `previewQuote` too; the hook never starts, or previews, by itself.
 *
 * The flow, for a plan that needs a payment method: `start()` makes the session and the visitor
 * reviews what is due; `confirm()` sends them to the provider's page, in a popup, or in place of
 * this page when popups are blocked; when they come back, to this page loaded with
 * `kaiten_checkout_session` or to the popup that says it is done, the checkout is confirmed again
 * and then the session is read until the payment settles. Mount the hook on the page they come back
 * to: `returnUrl` is this page by default. A free plan, and a trial that needs no payment method,
 * complete at the first `confirm()`.
 *
 * A confirm that is refused once the payment method was saved does not send the visitor back: the
 * hook reads the session, and one Kaiten says has the payment method (`paymentMethodSaved`) is
 * completed by Kaiten itself, which retries the completion. The step is then `completing`, the
 * session is read on the payment's schedule until it settles, and nothing starts the checkout over
 * (`canReset` is `false`): a second one would charge the buyer twice. A page reloaded meanwhile
 * finds it again from the address, which names the session. A Kaiten that does not say whether the
 * payment method is saved leaves the refusal as it was.
 *
 * The session's token stays in the client, in memory and in the tab's `sessionStorage`, and is
 * never in a URL. A page that comes back without it is `lost`: the checkout may have been paid for
 * and completed, and the hook never starts another by itself.
 *
 * Needs `anonymousCheckoutClient` on a `mode="public"` or `mode="static"` provider and the first
 * Kaiten release with the anonymous checkout (see STABILITY.md).
 */
export function useAnonymousCheckout(
  options: UseAnonymousCheckoutOptions = {},
): UseAnonymousCheckoutResult {
  useTrackHook("useAnonymousCheckout");

  const { anonymousCheckoutClient: client } = useKaitenContext();
  const { catalog } = useKaitenDataContext();
  const capabilities = catalog.data?.capabilities;
  const siteKey =
    capabilities?.anonymousCheckout === true &&
    typeof capabilities.turnstileSiteKey === "string" &&
    capabilities.turnstileSiteKey !== ""
      ? capabilities.turnstileSiteKey
      : null;
  const available = client !== null && siteKey !== null;
  const isLoading = client !== null && catalog.isLoading && catalog.data === undefined;

  const [selection, setSelection] = React.useState(() => emptyAnonymousSelection(options.initial));
  // The checkout this page was loaded back to, read once so that every render sees the same.
  const [returned] = React.useState(() => readCheckoutReturn()?.sessionId ?? null);
  const [flow, setFlow] = React.useState<Flow>(SELECTING);
  const [settlement, setSettlement] =
    React.useState<AnonymousCheckoutPayment["settlement"]>("idle");
  const [previewState, setPreviewState] = React.useState<{
    key: string;
    data: CheckoutSessionPreview;
  } | null>(null);

  // The widget is drawn while a visitor can still start, and not otherwise.
  const turnstile = useTurnstile(
    flow.step === "selecting" && available ? siteKey : null,
    options.turnstile,
  );
  const { take: takeToken, reset: resetToken } = turnstile;
  const latest = React.useRef({ selection, flow, options, client, canStart: false });
  const { listen: listenForReturn, stop: stopListening } = useReturnListener();
  // `resume` is defined after what opens the page, which needs it for the return it listens for.
  const resumeLater = React.useRef<() => Promise<void>>(async () => {});

  const select = React.useCallback(
    (patch: Partial<AnonymousCheckoutSelection>) =>
      setSelection((previous) => ({ ...previous, ...patch })),
    [],
  );
  const selectPrice = React.useCallback(
    (licensePriceId: string | null) => select({ licensePriceId }),
    [select],
  );
  const setEmail = React.useCallback((email: string) => select({ email }), [select]);
  const setName = React.useCallback((name: string) => select({ name }), [select]);
  const setCompany = React.useCallback((company: string) => select({ company }), [select]);
  const setVoucherCode = React.useCallback(
    (voucherCode: string) => select({ voucherCode }),
    [select],
  );
  const setSkipTrial = React.useCallback((skipTrial: boolean) => select({ skipTrial }), [select]);
  const setAddonQuantity = React.useCallback(
    (addonSlug: string, quantity: number) =>
      setSelection((previous) => ({
        ...previous,
        addOns: { ...previous.addOns, [addonSlug]: quantity },
      })),
    [],
  );

  const canStart =
    client !== null &&
    available &&
    flow.step === "selecting" &&
    namesPrice(selection) &&
    isPlausibleEmail(selection.email) &&
    turnstile.status === "solved";
  latest.current = { selection, flow, options, client, canStart };

  // ---- What became of a session ------------------------------------------

  /** The session is over, or settled: the step it is in. */
  const settle = React.useCallback((session: CheckoutSession) => {
    if (session.status === "COMPLETED") {
      const kept = readPending<{ name?: string; company?: string }>(
        "anonymous-checkout",
        session.sessionId,
      );
      clearPending("anonymous-checkout");
      const outcome: AnonymousCheckoutOutcome = {
        sessionId: session.sessionId,
        clientReferenceId: session.clientReferenceId,
        session,
        name: kept?.name ?? null,
        company: kept?.company ?? null,
      };
      setFlow((previous) => ({
        ...previous,
        step: "completed",
        sessionId: session.sessionId,
        quote: quoteOf(session, previous.quote?.email ?? ""),
        changed: null,
        setup: null,
        setupIncomplete: false,
        session,
        outcome,
        error: null,
      }));
      setSettlement("idle");
      return;
    }
    if (session.status === "ABANDONED" || session.status === "EXPIRED") {
      clearPending("anonymous-checkout");
      setFlow((previous) => ({
        ...previous,
        step: "closed",
        sessionId: session.sessionId,
        quote: quoteOf(session, previous.quote?.email ?? ""),
        changed: null,
        setup: null,
        setupIncomplete: false,
        session,
        closedAs: session.status,
        error: null,
      }));
      setSettlement("idle");
      return;
    }
    // Open with the payment method saved: Kaiten completes it by itself, and it is read on.
    if (session.status === "OPEN" && session.paymentMethodSaved === true) {
      setFlow((previous) => ({
        ...previous,
        step: "completing",
        sessionId: session.sessionId,
        quote: quoteOf(session, previous.quote?.email ?? ""),
        changed: null,
        setup: null,
        setupIncomplete: false,
        session,
        error: null,
      }));
      return;
    }
    // Waiting for its payment, or a status a later Kaiten adds: the payment is still being made,
    // and the session is read on.
    setFlow((previous) => ({
      ...previous,
      step: "awaiting_payment",
      sessionId: session.sessionId,
      quote: quoteOf(session, previous.quote?.email ?? ""),
      changed: null,
      setup: null,
      setupIncomplete: false,
      session,
      error: null,
    }));
  }, []);

  // The completion is told to the page once, whichever way the checkout got there.
  const told = React.useRef<string | null>(null);
  const outcome = flow.outcome;
  React.useEffect(() => {
    if (outcome === null || told.current === outcome.sessionId) return;
    told.current = outcome.sessionId;
    notifyHost("onSubscribed", latest.current.options.onSubscribed, outcome);
  }, [outcome]);

  /** An error that ends where a step cannot go on: the step to show, and the error. */
  const refuse = React.useCallback(
    async (thrown: unknown, sessionId: string | null, back: Flow["step"]) => {
      const error = asError(thrown);
      const current = latest.current.client;
      const problem = anonymousCheckoutProblem(error);
      if (sessionId !== null && current !== null) {
        // A session that closed while the visitor was away, or whose amount changed: read it, to say how.
        if (error instanceof CheckoutSessionClosedError) {
          try {
            settle(await current.getCheckoutSession(sessionId));
            clearCheckoutReturn();
            return;
          } catch (readFailure) {
            return refuse(readFailure, null, back);
          }
        }
        if (error instanceof DueTodayChangedError) {
          // Nothing was written and the session stays open at the amount the visitor was shown, so a
          // read would answer the same figures: they are kept, flagged by the problem, and the visitor
          // starts again to see the new amount. A page loaded back to the session has no figures yet,
          // and reads them once.
          try {
            const session =
              latest.current.flow.quote === null
                ? await current.getCheckoutSession(sessionId)
                : null;
            setFlow((previous) => ({
              ...previous,
              step: "review",
              sessionId,
              quote: previous.quote ?? (session ? quoteOf(session, "") : null),
              changed: null,
              setup: null,
              setupIncomplete: false,
              session: session ?? previous.session,
              error,
            }));
            return;
          } catch (readFailure) {
            return refuse(readFailure, null, back);
          }
        }
        // Any other refusal: the session says whether Kaiten went on without this answer. A
        // confirm that verified the payment method records it before it tries the completion, and
        // a completion that fails then is retried by Kaiten itself: that checkout is paid for, or
        // will be. A refusal that never reached the session (a token refused, a wait asked for)
        // has nothing to read.
        if (problem?.kind !== "session_lost" && problem?.kind !== "rate_limited") {
          const session = await current.getCheckoutSession(sessionId).catch(() => null);
          const settled = session !== null && session.status !== "OPEN";
          if (session !== null && (settled || session.paymentMethodSaved === true)) {
            settle(session);
            if (session.status === "OPEN") markCheckoutReturn(sessionId);
            else clearCheckoutReturn();
            return;
          }
          // Still open with nothing saved, or a Kaiten that does not say: the refusal stands.
        }
      }
      if (problem?.kind === "session_lost") {
        setFlow((previous) => ({ ...previous, step: "lost", sessionId, setup: null, error }));
        return;
      }
      setFlow((previous) => ({
        ...previous,
        step: back,
        // Back at the review, the provider's page is behind the visitor: only that step shows one.
        ...(back === "review" ? { setup: null, setupIncomplete: false } : {}),
        error,
      }));
    },
    [settle],
  );

  // ---- The start ----------------------------------------------------------

  const start = React.useCallback(async (): Promise<AnonymousCheckoutQuote | null> => {
    const { selection: chosen, client: api, canStart: allowed, options: current } = latest.current;
    if (api === null || !allowed) return null;
    // A return address the API would refuse for its length is found out before a token is spent on it.
    const returnUrl = current.returnUrl ?? defaultReturnUrl();
    if (codePoints(returnUrl) > RETURN_URL_MAX) {
      setFlow({
        ...SELECTING,
        error: new TypeError(
          `Kaiten: returnUrl is at most ${RETURN_URL_MAX} characters; shorten the address of this page or give a shorter returnUrl.`,
        ),
      });
      return null;
    }
    const email = chosen.email.trim();
    const name = chosen.name.trim();
    const company = chosen.company.trim();
    // What Kaiten names the customer and its instance after: the company, else the buyer's name,
    // else nothing, and Kaiten falls back to the e-mail.
    const customerName = company || name;
    const request = {
      ...requestOf(chosen),
      dryRun: false as const,
      email,
      returnUrl,
      ...(customerName ? { customerName } : {}),
      ...(current.clientReferenceId ? { clientReferenceId: current.clientReferenceId } : {}),
    };
    // Every other member the API would refuse for its shape, found out in the same way.
    try {
      checkStartCheckoutInput(request);
    } catch (thrown) {
      setFlow({ ...SELECTING, error: asError(thrown) });
      return null;
    }
    const token = takeToken();
    if (token === null) return null;
    setFlow({ ...SELECTING, step: "starting" });
    try {
      const opened = await api.startCheckout({ ...request, turnstileToken: token });
      const quote = quoteOf(opened, email);
      if (name || company) {
        savePending(
          "anonymous-checkout",
          opened.sessionId,
          { ...(name ? { name } : {}), ...(company ? { company } : {}) },
          opened.expiresAt,
        );
      }
      setFlow({ ...SELECTING, step: "review", sessionId: opened.sessionId, quote });
      notifyHost("onStarted", current.onStarted, {
        sessionId: opened.sessionId,
        email: quote.email,
        name: name || null,
        company: company || null,
      });
      return quote;
    } catch (thrown) {
      // The token is spent whatever the refusal: the widget was reset when it was taken.
      setFlow({ ...SELECTING, error: asError(thrown) });
      return null;
    }
  }, [takeToken]);

  const previewQuote = React.useCallback(async (): Promise<CheckoutSessionPreview | null> => {
    const { selection: chosen, client: api, flow: current } = latest.current;
    if (api === null || !available || current.step !== "selecting" || !namesPrice(chosen))
      return null;
    const request = requestOf(chosen);
    const key = JSON.stringify(request);
    const email = chosen.email.trim();
    const dryRun = {
      ...request,
      ...(isPlausibleEmail(email) ? { email } : {}),
      dryRun: true as const,
    };
    try {
      checkStartCheckoutInput(dryRun);
    } catch (thrown) {
      setFlow((previous) => ({ ...previous, error: asError(thrown) }));
      return null;
    }
    const token = takeToken();
    if (token === null) return null;
    try {
      const data = await api.startCheckout({ ...dryRun, turnstileToken: token });
      setPreviewState({ key, data });
      setFlow((previous) => (previous.error ? { ...previous, error: null } : previous));
      return data;
    } catch (thrown) {
      setFlow((previous) => ({ ...previous, error: asError(thrown) }));
      return null;
    }
  }, [available, takeToken]);

  // ---- The confirm ----------------------------------------------------------

  /** What a confirm answered: where the checkout goes next. */
  const apply = React.useCallback(
    (
      confirmation: CheckoutConfirmation,
      shown: AnonymousCheckoutQuote | null,
      from: "review" | "awaiting_payment_method",
    ) => {
      const { options: current } = latest.current;
      if (confirmation.status === "completed") {
        settle(confirmation.session);
        return;
      }
      if (confirmation.status === "awaiting_payment") {
        settle(confirmation.session);
        return;
      }
      const now = quoteOf(confirmation.session, shown?.email ?? "");
      const next = { url: confirmation.setupUrl, expiresAt: confirmation.setupExpiresAt };
      if (from === "review" && shown && differs(shown, now)) {
        // The visitor sees the new amount before any payment method is captured.
        setFlow((previous) => ({
          ...previous,
          step: "review",
          quote: now,
          changed: { previous: shown, current: now },
          setup: null,
          session: confirmation.session,
          error: null,
        }));
        return;
      }
      if (from === "awaiting_payment_method") {
        // Back from the provider's page and no payment method was saved: nothing is opened for them,
        // and a popup the visitor goes back to is still listened for.
        if (latest.current.flow.setup?.opening === "popup") {
          listenForReturn(confirmation.session.sessionId, () => void resumeLater.current());
        }
        setFlow((previous) => ({
          ...previous,
          step: "awaiting_payment_method",
          quote: now,
          changed: null,
          setup: { ...next, opening: previous.setup?.opening ?? null },
          setupIncomplete: true,
          session: confirmation.session,
          error: null,
        }));
        return;
      }
      // Heard from before the page opens: a visitor who is back before the next render is not missed.
      listenForReturn(confirmation.session.sessionId, () => void resumeLater.current());
      let opening: SetupPageOpening;
      try {
        opening = openSetupPage(next.url, current.navigate);
      } catch (thrown) {
        stopListening();
        setFlow((previous) => ({ ...previous, step: "review", error: asError(thrown) }));
        return;
      }
      if (opening !== "popup") stopListening();
      setFlow((previous) => ({
        ...previous,
        step: "awaiting_payment_method",
        quote: now,
        changed: null,
        setup: { ...next, opening },
        setupIncomplete: false,
        session: confirmation.session,
        error: null,
      }));
    },
    [settle],
  );

  const confirmSession = React.useCallback(
    async (sessionId: string, from: "review" | "awaiting_payment_method") => {
      const { client: api, flow: current } = latest.current;
      if (api === null) return;
      const shown = current.quote;
      setFlow((previous) => ({
        ...previous,
        step: "confirming",
        sessionId,
        changed: null,
        setupIncomplete: false,
        error: null,
      }));
      try {
        const confirmation = await api.confirmCheckout(sessionId);
        clearCheckoutReturn();
        apply(confirmation, shown, from);
      } catch (thrown) {
        await refuse(thrown, sessionId, from);
      }
    },
    [apply, refuse],
  );

  const confirm = React.useCallback(async () => {
    const { flow: current } = latest.current;
    if (current.step !== "review" || current.sessionId === null) return;
    // An amount that changed after the payment method was saved is not confirmed: nothing was charged.
    if (current.error instanceof DueTodayChangedError) return;
    await confirmSession(current.sessionId, "review");
  }, [confirmSession]);

  const resume = React.useCallback(async () => {
    const { flow: current } = latest.current;
    if (current.sessionId === null) return;
    if (current.step !== "awaiting_payment_method" && current.step !== "confirming") return;
    await confirmSession(current.sessionId, "awaiting_payment_method");
  }, [confirmSession]);

  // ---- Back from the provider's page --------------------------------------

  // A page loaded back from the provider shows the wait from its first frame: the form to choose a
  // plan, and the check that goes with it, are for a visitor who has not paid yet. Done before paint
  // and not in the initial state, so that a server-rendered page hydrates to the markup it was sent.
  useBeforePaint(() => {
    if (returned === null || client === null) return;
    setFlow((previous) =>
      previous.step === "selecting"
        ? { ...SELECTING, step: "confirming", sessionId: returned }
        : previous,
    );
    // Once, for the session the page was loaded with.
  }, []);

  // This page was loaded with the checkout's session: the visitor is back. In the popup a page
  // opened beside its own, that page is waiting: it is told, it carries on, and this window closes.
  // In the page that was sent away, nothing waits: this page carries on.
  React.useEffect(() => {
    if (returned === null || client === null) return;
    let cancelled = false;
    void announceReturn(returned).then((handledElsewhere) => {
      if (cancelled) return;
      if (handledElsewhere) {
        clearKaitenParams();
        // Nothing here is the visitor's to do: if the browser keeps the window open, it shows the choice again.
        setFlow(SELECTING);
        try {
          window.close();
        } catch {
          // A window that was not opened by a script cannot be closed by one.
        }
        return;
      }
      void confirmSession(returned, "awaiting_payment_method");
    });
    return () => {
      cancelled = true;
    };
    // Once, for the session the page was loaded with.
  }, [returned, client, confirmSession]);

  // The visitor is done in the popup beside this page, which says so: listened for from before the
  // popup opened (see `apply`), until the checkout leaves the wait.
  resumeLater.current = resume;
  const waiting = flow.step === "awaiting_payment_method" || flow.step === "confirming";
  React.useEffect(() => {
    if (!waiting) stopListening();
  }, [waiting, stopListening]);

  // ---- The payment --------------------------------------------------------

  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const giveUpAfterMs = options.giveUpAfterMs ?? DEFAULT_GIVE_UP_AFTER_MS;
  // The completion, then the payment, are each waited on with a schedule of their own.
  const waitingOn =
    flow.sessionId !== null && (flow.step === "completing" || flow.step === "awaiting_payment")
      ? `${flow.step}:${flow.sessionId}`
      : null;
  const reading = React.useRef(false);

  /** One read of the session being waited on. Resolves to whether the wait is over. */
  const read = React.useCallback(async (): Promise<boolean> => {
    const { client: api, flow: current } = latest.current;
    if (api === null || current.sessionId === null || reading.current) return false;
    reading.current = true;
    try {
      const session = await api.getCheckoutSession(current.sessionId);
      settle(session);
      // Kaiten finished the completion: the address stops naming the session, as after a confirm.
      if (current.step === "completing" && session.status !== "OPEN") clearCheckoutReturn();
      return CLOSED.has(session.status);
    } catch (thrown) {
      const problem = anonymousCheckoutProblem(thrown);
      if (problem?.kind === "session_lost") {
        setFlow((previous) => ({ ...previous, step: "lost", setup: null, error: asError(thrown) }));
        return true;
      }
      // A read that fails is a read that found nothing: the next one tries again.
      return false;
    } finally {
      reading.current = false;
    }
  }, [settle]);

  React.useEffect(() => {
    if (waitingOn === null) {
      setSettlement("idle");
      return;
    }
    setSettlement("polling");
    const startedAt = Date.now();
    let stopped = false;
    void read();
    const timer = setInterval(() => {
      void read().then((over) => {
        if (stopped || over) {
          if (over) clearInterval(timer);
          return;
        }
        if (Date.now() - startedAt >= giveUpAfterMs) {
          clearInterval(timer);
          setSettlement((previous) => (previous === "polling" ? "gave_up" : previous));
        }
      });
    }, pollIntervalMs);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [waitingOn, read, pollIntervalMs, giveUpAfterMs]);

  // Past the schedule, a visitor who comes back to the window probably just paid.
  React.useEffect(() => {
    if (settlement !== "gave_up") return;
    const onFocus = () => void read();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [settlement, read]);

  const check = React.useCallback(() => void read(), [read]);

  // ---- Starting over ---------------------------------------------------------

  const reset = React.useCallback(() => {
    const { flow: current, client: api } = latest.current;
    if (current.step === "completing") {
      if (!isProduction()) {
        console.warn(
          "[@kaitencloud/react] useAnonymousCheckout: reset() does nothing while the checkout is completing. " +
            "Kaiten holds the buyer's payment method and completes the checkout by itself, so another one would charge them twice. " +
            "Offer to start over only when canReset is true.",
        );
      }
      return;
    }
    if (!RESETTABLE.has(current.step)) return;
    // A session the visitor leaves is not read again: it is abandoned on the server's schedule.
    if (api !== null && current.sessionId !== null && current.step !== "lost") {
      api.forgetCheckoutSession(current.sessionId);
    }
    // The popup holds a copy of the session's token: left open, a card saved in it would complete
    // the checkout that was given up, beside the one the visitor starts next.
    if (current.setup?.opening === "popup") closeSetupPage();
    clearPending("anonymous-checkout");
    clearKaitenParams();
    setFlow(SELECTING);
    setSettlement("idle");
    resetToken();
  }, [resetToken]);

  // ---- The result ---------------------------------------------------------

  const session = flow.session;
  const payment: AnonymousCheckoutPayment | null =
    flow.step === "awaiting_payment" || flow.step === "completed"
      ? {
          // A completed checkout the session carries no payment for had nothing to pay; one still
          // being paid for has a payment that is not known yet.
          status:
            session?.payment?.status ?? (flow.step === "completed" ? "not_required" : "processing"),
          hostedInvoiceUrl: session?.payment?.hostedInvoiceUrl ?? null,
          settlement,
        }
      : null;
  // Only the start and a preview are made while choosing: a refusal there names no session. A
  // checkout Kaiten completes is refused nothing: it has a problem once the wait for it gave up.
  const problem =
    flow.step === "completing"
      ? settlement === "gave_up"
        ? COMPLETION_PENDING
        : null
      : flow.setupIncomplete
        ? null
        : anonymousCheckoutProblem(flow.error, flow.step === "selecting" ? "start" : "session");
  const previewKey = JSON.stringify(requestOf(selection));
  const previewed = previewState?.key === previewKey ? previewState.data : null;

  return {
    available,
    isLoading,
    selection,
    select,
    selectPrice,
    setEmail,
    setName,
    setCompany,
    setVoucherCode,
    setAddonQuantity,
    setSkipTrial,
    step: flow.step,
    canStart,
    start,
    previewQuote,
    previewed,
    quote: flow.quote,
    changed: flow.changed,
    confirm,
    resume,
    setup: flow.setup,
    setupIncomplete: flow.setupIncomplete,
    session,
    payment,
    check,
    outcome: flow.outcome,
    closedAs: flow.closedAs,
    problem,
    error: flow.error,
    reset,
    canReset: RESETTABLE.has(flow.step),
    turnstile: {
      siteKey: turnstile.siteKey,
      ref: turnstile.ref,
      status: turnstile.status,
      size: turnstile.size,
      errorCode: turnstile.errorCode,
      retry: turnstile.retry,
    },
  };
}
