---
"@kaitencloud/react-ui": patch
---

The keyboard focus indicator of the styled components is an opaque outline in `colorRing`, set 2px off the control, instead of a half-transparent ring around it. It reads at 3:1 or more on the default theme's surfaces in both colour modes (a button dimmed while it waits or is at its limit reads at about 2:1 in dark), and it shows in forced-colors mode. The buttons in the brand's gradient keep their gradient ring. A destructive button and a refused field show the outline too, in place of a red halo, and so does the call to action of a `Paywall` over a small area, which showed nothing. The two billing-interval buttons of `PricingTable` are 4px apart, so that neither covers the other's outline. If your CSS draws its own ring on a Kaiten control with `box-shadow`, style `outline` instead, or set `outline: none` beside it, in a rule at least as specific as `.kaiten .your-class:focus-visible` and loaded after the SDK's stylesheet.
