---
"@kaitencloud/react-ui": patch
---

A button pressed to start a request no longer drops the keyboard's focus to the page while it waits. A focused button that becomes `disabled` loses the focus at the browser's next frame, so a keyboard or screen-reader user who pressed it was sent back to the top of the page, and had to find the button again after a refusal such as "The payment provider can't be reached". These buttons are now `aria-disabled` while their own action runs, stay focusable, and ignore a press, as the checkout's "Subscribe" already did: "Update payment method" or "Add a payment method", its retry, and "Manage in billing portal" in `PaymentMethodCard`; "Update payment method" in `CheckoutFlow` after a declined payment; "Show older invoices" in `InvoiceList`; and the host's actions of `CurrentPlan`. In `unstyled` mode, a host that styled them with `:disabled` while they wait styles them with `[aria-disabled="true"]` instead.
