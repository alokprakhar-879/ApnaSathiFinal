import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('Saathi Compact Header, Mobile Viewports & Accessibility (WCAG 2.1 AA)', () => {
  for (const width of [320, 360, 412] as const) {
    test(`Mobile ${width}px: compact header <= 64px, zero overflow, single-line Hindi + Extra large text, 1-tap Emergency sheet`, async ({
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      await page.goto('/');
      await page.locator('.compact-header').waitFor();

      // Header stays compact (56-64px) and zero horizontal overflow
      await expect(page.locator('.desktop-landing-nav')).toBeHidden();
      const headerBox = await page.locator('.compact-header').boundingBox();
      expect(headerBox).not.toBeNull();
      expect(headerBox!.height).toBeGreaterThanOrEqual(56);
      expect(headerBox!.height).toBeLessThanOrEqual(64);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow).toBe(false);

      // One-time notice appears once and disappears after "I understand"
      const notice = page.getByRole('region', { name: 'Important notice before you begin' });
      await expect(notice).toBeVisible();
      await page.getByRole('button', { name: 'I understand' }).click();
      await expect(notice).toBeHidden();

      // Switch to Hindi + Extra large text inside Menu, verify header STILL fits on one line <= 64px
      await page.getByRole('button', { name: 'Menu' }).click();
      const menuDialog = page.getByRole('dialog', { name: 'Menu & settings' });
      await menuDialog.getByRole('button', { name: 'Extra large' }).click();
      await menuDialog.getByRole('button', { name: 'हिंदी' }).click();
      await page.keyboard.press('Escape');

      const headerBoxHindiXL = await page.locator('.compact-header').boundingBox();
      expect(headerBoxHindiXL!.height).toBeLessThanOrEqual(64);
      const overflowHindiXL = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflowHindiXL).toBe(false);

      // Emergency numbers reachable in 1 tap from the header phone button
      await page.locator('header.compact-header').getByRole('button', { name: 'आपातकालीन नंबर' }).click();
      await expect(
        page.getByRole('dialog', { name: 'आधिकारिक आपातकालीन हेल्पलाइन (भारत)' }),
      ).toBeVisible();
      await expect(page.getByRole('link', { name: /112/ })).toBeVisible();

      await context.close();
    });
  }

  test('Landing page passes axe WCAG 2.1 AA checks & keyboard navigation', async ({ page }) => {
    await page.goto('http://localhost:5173/');
    await expect(
      page.getByRole('heading', { name: "Be there for them, even when you can't." }),
    ).toBeVisible();

    const accessibilityScanResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
      .analyze();
    expect(accessibilityScanResults.violations).toEqual([]);

    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeFocused();
  });
});
