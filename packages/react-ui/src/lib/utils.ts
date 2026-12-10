// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * Class composition, with Tailwind's conflicts resolved.
 *
 * `tailwind-merge` is the largest third-party item in a styled bundle — 28.9 KB
 * minified, **8.8 KB gzip** (3.7.3) — so it gets asked about. Measured answer,
 * so the next person does not have to re-derive it:
 *
 * **The SDK's own rendering depends on it.** Components restyle their own
 * primitives through `className`, and the two sides often set the same property:
 * the pricing table's plan card puts `rounded-[1rem]` over `Card`'s `rounded-xl`
 * and its title `font-bold` over `CardTitle`'s `font-semibold`, the period choice
 * lays `RadioGroup` out as `flex` over its `grid`, and `Button`'s `sm` and `xs`
 * sizes set a `gap-*` over its base `gap-2`. With bare `clsx` both classes apply
 * and the stylesheet's order picks the winner: the primitive's, in every one of
 * those. Which classes conflict is tailwind-merge's call too, and it has moved
 * between releases: 3.7.1 let a font size keep an earlier `leading-*`, 3.7.0
 * and 3.7.3 drop it. Where a caller needs a value whatever the release, it
 * names it (the `Paywall` title's `leading-normal`).
 *
 * **It also holds up the override contract**, and that is public API:
 * every component takes `className`, and `appearance.elements` takes class names
 * whose entire purpose is to replace an SDK utility. Both are unbounded inputs —
 * a host may pass any class Tailwind can emit — and without conflict resolution
 * the winner is decided by the order the two rules happen to sit in the
 * generated stylesheet. `p-6` over `px-2` does not even have an order to lose
 * to: they set different properties, so the SDK's class keeps the inline axis
 * whatever the host asked for. A theming API that works for most values and
 * silently ignores the rest is worse than none.
 *
 * A trimmed config (`createTailwindMerge` with only the groups the SDK emits)
 * measures at ~2 KB and was rejected for that same reason: it resolves conflicts
 * for the families it knows, and the host side is not enumerable, so the classes
 * it does not know fail silently. The completeness is what the 8.8 KB buys.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
