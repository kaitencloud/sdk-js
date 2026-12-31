// Copyright 2026 KAITEN INC
// SPDX-License-Identifier: Apache-2.0

import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * Where the keyboard is, on a styled control: a solid 2px outline in the theme's ring colour, set
 * 2px off the control, and nothing else drawn beside it. One case per kind of control listed below,
 * not one per control the package draws. An unstyled control keeps the browser's outline, in the
 * same colour. The colour's contrast is `scripts/check-token-contrast.mjs`'s to hold.
 */

/** A control, and the element that draws its indicator when it is not the control itself. */
interface Control {
  name: string;
  storyId: string;
  selector: string;
  carrier?: string;
}

const CONTROLS: Control[] = [
  ...["default", "secondary", "outline", "ghost", "destructive"].map((variant) => ({
    name: `${variant} button`,
    storyId: "ui-primitives--buttons",
    selector: `[data-slot="button"][data-variant="${variant}"]`,
  })),
  { name: "input", storyId: "ui-primitives--inputs", selector: '[data-slot="input"]' },
  {
    name: "refused input",
    storyId: "flows-checkoutflow--voucher-refused",
    selector: '[data-slot="input"][aria-invalid="true"]',
  },
  {
    name: "billing-period card",
    storyId: "flows-checkoutflow--default",
    selector: '[data-slot="radio-group-item"][data-checked]',
    carrier: "label",
  },
  {
    name: "limit note button",
    storyId: "flows-customer-portal-session--provenance",
    selector: '[data-slot="provenance"] button',
  },
  {
    name: "category chip",
    storyId: "elements-featurecatalog--default",
    selector: '[data-slot="feature-catalog"] button',
  },
  {
    name: "feature card",
    storyId: "elements-featurecatalog--default",
    selector: '[data-slot="card"][role="button"]',
  },
  {
    name: "billing interval button",
    storyId: "elements-pricingtable--with-annual-toggle",
    selector: '[role="radiogroup"] button',
  },
  {
    name: "other billing interval button",
    storyId: "elements-pricingtable--with-annual-toggle",
    selector: '[role="radiogroup"] button + button',
  },
  {
    name: "branding link",
    storyId: "elements-pricingtable--with-annual-toggle",
    selector: '[data-slot="kaiten-branding"] a',
  },
  {
    name: "unlimited features summary",
    storyId: "flows-customer-portal-mapped-billing--english",
    selector: "summary:visible",
  },
  {
    name: "dialog close button",
    storyId: "flows-paywall--hard-over-limit",
    selector: '[data-slot="dialog-close"]',
  },
  {
    name: "compact wall's call to action",
    storyId: "flows-paywall--soft-small-area",
    selector: ".ktn-cta-gradient",
  },
];

/** The buttons whose ring is their own gradient, drawn by a pseudo-element, where they have room. */
const GRADIENT_BUTTONS = [
  { name: "status bar's call to action", storyId: "elements-entitlementstatusbar--default" },
  { name: "pricing table's call to action", storyId: "elements-pricingtable--with-annual-toggle" },
];

async function open(page: Page, storyId: string, theme: "light" | "dark") {
  await page.goto(`/iframe.html?id=${storyId}&viewMode=story&globals=theme:${theme}`);
  // As in the visual suite, wait for play functions to finish before probing.
  await page.waitForFunction(() => {
    const preview = (
      window as unknown as { __STORYBOOK_PREVIEW__?: { currentRender?: { phase?: string } } }
    ).__STORYBOOK_PREVIEW__;
    const phase = preview?.currentRender?.phase;
    return phase === "finished" || phase === "completed";
  });
}

/**
 * Puts the keyboard on the control: from the control itself, one stop back and forward again. Not a
 * walk from the top of the page, which some stories do not start at.
 */
async function focusByKeyboard(page: Page, control: Locator) {
  await control.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(control).not.toBeFocused();
  await page.keyboard.press("Tab");
  await expect(control).toBeFocused();
  // A ring that fades in reads as none at first: wait for the control's transitions to end.
  await control.evaluate((node) =>
    Promise.all(node.getAnimations().map(({ finished }) => finished)),
  );
}

/** What the theme's ring colour computes to where this element stands. */
const ringColour = (element: Locator) =>
  element.evaluate((node) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--ktn-ring)";
    node.closest(".kaiten")!.append(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  });

for (const theme of ["light", "dark"] as const) {
  test.describe(`focus indicator, ${theme}`, () => {
    for (const { name, storyId, selector, carrier } of CONTROLS) {
      test(name, async ({ page }) => {
        await open(page, storyId, theme);
        const control = page.locator(selector).first();
        const drawn = carrier ? page.locator(carrier).filter({ has: control }) : control;
        const shadowAtRest = await drawn.evaluate((node) => getComputedStyle(node).boxShadow);
        await focusByKeyboard(page, control);
        await expect(drawn).toHaveCSS("outline-style", "solid");
        await expect(drawn).toHaveCSS("outline-width", "2px");
        await expect(drawn).toHaveCSS("outline-offset", "2px");
        await expect(drawn).toHaveCSS("outline-color", await ringColour(drawn));
        // An opaque outline is dimmed with its control: the dialog's close button is, at rest.
        await expect(drawn).toHaveCSS("opacity", "1");
        // One indicator, not two: no ring of a box-shadow beside it.
        await expect(control).not.toHaveCSS("box-shadow", / 0px 0px 0px [1-9]/);
        if (carrier) {
          await expect(control).toHaveCSS("outline-style", "none");
          await expect(drawn).toHaveCSS("box-shadow", shadowAtRest);
        }
      });
    }

    for (const { name, storyId } of GRADIENT_BUTTONS) {
      test(name, async ({ page }) => {
        await open(page, storyId, theme);
        const control = page.locator(".ktn-cta-gradient");
        await focusByKeyboard(page, control);
        await expect(control).toHaveCSS("outline-style", "none");
        expect(await control.evaluate((node) => getComputedStyle(node, "::after").content)).toBe(
          '""',
        );
      });
    }

    test("unstyled control", async ({ page }) => {
      await open(page, "flows-customer-portal-session--unstyled", theme);
      const control = page.locator('[data-slot="subscription-controls"] button').first();
      await focusByKeyboard(page, control);
      await expect(control).toHaveCSS("outline-style", "auto");
      await expect(control).toHaveCSS("outline-color", await ringColour(control));
    });

    test("room for an outline between the billing interval buttons", async ({ page }) => {
      await open(page, "elements-pricingtable--with-annual-toggle", theme);
      const buttons = page.locator('[role="radiogroup"] button');
      const first = (await buttons.nth(0).boundingBox())!;
      const second = (await buttons.nth(1).boundingBox())!;
      // An outline reaches 4px past its button: 2px of offset and 2px of line.
      expect(second.x - (first.x + first.width)).toBeGreaterThanOrEqual(4);
    });
  });
}

test("forced-colors mode keeps an indicator on a filled button", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await open(page, "ui-primitives--buttons", "light");
  const control = page.locator('[data-slot="button"][data-variant="default"]');
  await focusByKeyboard(page, control);
  await expect(control).toHaveCSS("outline-style", "solid");
});
