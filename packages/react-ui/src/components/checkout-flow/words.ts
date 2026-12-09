// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import * as React from "react";

import { formatKaitenDate, useLocalization, type KaitenCheckoutWords } from "@kaitencloud/react";

/** The words of a checkout, with the optional ones the English always has. */
export type CheckoutWords = KaitenCheckoutWords &
  Required<Pick<KaitenCheckoutWords, "quotaExceededUnnamed">>;

/**
 * The English words of a checkout. They live here and not in the core's defaults because only
 * these components say them: a host that draws no checkout carries none of them. A language
 * pack carries its own set, whole (`@kaitencloud/react/locales`), and a host's override of
 * one string is merged over these.
 */
export const englishCheckoutWords: CheckoutWords = {
  title: "Checkout",
  summary: "Summary",
  quantity: (name) => `Quantity of ${name}`,
  decrease: (name) => `Remove one ${name}`,
  increase: (name) => `Add one ${name}`,
  voucherLabel: "Voucher code",
  voucherApply: "Apply",
  voucherApplied: "Voucher applied",
  voucherRemove: "Remove voucher",
  voucherInvalid: "This code can't be used.",
  rateLimited: "Too many attempts. Try again in a moment.",
  voucherPending: "Apply the code, or clear the field, to continue.",
  billingEmail: "Billing email",
  billingEmailHint: "Invoices are sent to this address.",
  billingEmailToSubscribe: "Enter your billing email to subscribe.",
  billingEmailFirst: "Enter your billing email to see what is due today.",
  dueToday: "Due today",
  todayAmount: (amount) => `${amount} today`,
  trialEndsOn: (isoDate) => `Trial ends on ${formatKaitenDate(isoDate)}`,
  choosePrice: "Choose a plan to see what is due today.",
  quotaExceeded: (names) =>
    `Your usage is above what this plan includes: ${names}. Choose a larger plan, or add-ons.`,
  quotaExceededUnnamed:
    "Your usage is above what this plan includes. Choose a larger plan, or add-ons.",
  unavailable: "The payment provider can't be reached right now. Try again in a moment.",
  error: "Unable to complete checkout. Please try again.",
  notSold: "This plan can't be bought online.",
  subscribe: "Subscribe",
  processing: "Processing...",
  cancel: "Cancel",
  paymentNote: "Your card details are handled by the payment provider. They never reach this site.",
  awaitingPaymentMethod:
    "Save your payment method in the window we opened. We'll continue as soon as you're back.",
  reopenSetup: "Open the page again",
  opensInNewTab: "opens in a new tab",
  setupDone: "I've saved my payment method",
  setupIncomplete:
    "We haven't received a payment method yet. Open the page again, or check once more.",
  subscribed: "You're subscribed",
  nothingDue: "Nothing is due today.",
  paymentReceived: "Payment received.",
  receipt: "View receipt",
  confirmPayment: "Confirm your payment to finish.",
  completePayment: "Complete payment",
  waitingForPayment: "Waiting for your payment...",
  paymentStillOpen:
    "We haven't seen your payment yet. We'll check again when you come back to this window.",
  paymentFailed: "You're subscribed, but your payment didn't go through.",
  startsOncePaid: "Your plan starts once your payment is confirmed.",
  incompleteUntil: (date) =>
    `Confirm payment by ${formatKaitenDate(date, { timeStyle: "short" })}.`,
  cardDeclined: "Your payment didn't go through.",
  updatePaymentMethod: "Update payment method",
  paymentMethodUpdated: "Payment method updated.",
  payInvoice: "Pay invoice",
  alreadySubscribed: "You already have a subscription.",
  managePlan: "Manage your subscription",
  addOnHeld: (quantity) => `You already have ${quantity}`,
  periodsLimitedBy: (names) =>
    `Some billing periods aren't available, as they can't bill the add-ons you already have: ${names}.`,
  addOnNotForPeriod: (names) =>
    `This billing period can't bill the add-ons you already have: ${names}. Choose another one.`,
  addOnAlreadyHeld: (names) =>
    `You already have ${names}. Change how many once your subscription has started.`,
  addOnRefused: (names) => `This plan can't bill ${names}.`,
};

/** The words a checkout says: the language's, and the host's own over them, over the English ones. */
export function useCheckoutWords(): CheckoutWords {
  const { checkoutFlow } = useLocalization();
  return React.useMemo(() => ({ ...englishCheckoutWords, ...checkoutFlow }), [checkoutFlow]);
}
