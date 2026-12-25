import { test, expect } from '@playwright/test';
import { openApp, startTrip, writeRecords } from './helpers.js';

// A part of a booking Shiori couldn't read (unread-part-next): a boarding pass with glare over its departure, as a real model stored it: no
// start, and `unsure` names it. The Itinerary says so where the booking stands, the details where the departure would; the word goes once a time
// is written, and the check stays until the name leaves `unsure`, as on any doubted part.
const LA = 'America/Los_Angeles';
const PASS = { id: 'oa482', kind: 'flight', status: 'unverified', title: 'Osprey Air OA 482', unsure: ['start'], end: { at: '2027-04-12T09:40:00-07:00', tz: LA },
  confirmation: 'QX4M8T', fields: { from: 'San Francisco (SFO)', to: 'Seattle (SEA)', seat: '14C' } };
// Beside it, a stay whose check-out was cut off the photo, and a booking she is sure of, which looks as it did.
const STAY = { id: 'lodge', kind: 'lodging', status: 'unverified', title: 'Cedar Hollow Lodge', unsure: ['end'], start: { at: '2027-04-15T16:00:00-07:00', tz: LA }, confirmation: 'CHL-90417' };
const SURE = { id: 'walk', kind: 'event', status: 'unverified', title: 'Glacier View Walk', unsure: [], start: { at: '2027-04-15T09:00:00-07:00', tz: LA } };

/** @param {import('@playwright/test').Page} page */
async function withBookings(page) {
  await openApp(page);
  const trip = await startTrip(page, 'Seattle', { start: '2027-04-12', end: '2027-04-15' });
  await writeRecords(page, trip, { write: { '/bookings/oa482.json': PASS, '/bookings/lodge.json': STAY, '/bookings/walk.json': SURE } });
  await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
  return trip;
}

/** The detail beside a label. @param {import('@playwright/test').Page} page @param {string} label */
const detail = (page, label) => page.locator('dl.facts dt', { hasText: label }).locator('xpath=following-sibling::dd[1]');
/** @param {import('@playwright/test').Page} page */
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

for (const scheme of /** @type {const} */ (['light', 'dark'])) {
  test.describe(`${scheme}, 360 px`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 360, height: 640 } });

    test('a departure Shiori could not read: "Not on a day" says its time is missing, its details show Departs as missing with a check, and a time written in Change it takes its place, still to check', async ({ page }, testInfo) => {
      const shot = (/** @type {string} */ name) => page.screenshot({ path: `.superpowers/evidence/unread-part/${name}-${scheme}-${testInfo.project.name}.png`, fullPage: true });
      const trip = await withBookings(page);
      const row = page.getByRole('region', { name: 'Not on a day' }).locator('.plan-row');
      await expect(row).toHaveCount(1);
      await expect(row).toContainText('Osprey Air OA 482');
      await expect(row.locator('.note')).toHaveText('Its date or time is missing.');
      expect(await fits(page)).toBe(true);
      await shot('itinerary');
      // The stay's check-in row counts its check-out; the booking she is sure of has no chip.
      await page.getByRole('tab', { name: 'Thu, Apr 15' }).click();
      const day = page.getByRole('tabpanel').locator('.plan-row');
      await expect(day.filter({ hasText: 'Cedar Hollow Lodge' }).getByRole('link', { name: 'Check 1 detail' })).toBeVisible();
      await expect(day.filter({ hasText: 'Glacier View Walk' })).toHaveCount(1);
      await expect(day.filter({ hasText: 'Glacier View Walk' }).locator('.chip')).toHaveCount(0);

      await row.getByRole('link', { name: 'Check 1 detail' }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Osprey Air OA 482' })).toBeVisible();
      await expect(page.locator('dl.facts dt')).toHaveText(['Route', 'Departs', 'Arrives', 'Seat', 'Confirmation']);
      await expect(detail(page, 'Departs')).toContainText('Missing');
      await expect(detail(page, 'Departs').locator('.mark-check')).toContainText("Shiori isn't sure of this");
      await expect(page.locator('.mark-check')).toHaveCount(1);
      expect(await fits(page)).toBe(true);
      await shot('details');

      // Filled in by hand: the line has its time, still with its check (`unsure` was not touched), and the booking is on its day.
      await page.getByRole('link', { name: 'Change it' }).click();
      const text = page.locator('#file-content');
      await expect(text).toHaveValue(/Osprey Air OA 482/);
      await text.fill(JSON.stringify({ ...PASS, start: { at: '2027-04-12T07:25:00-07:00', tz: LA } }, null, 2));
      await page.getByRole('button', { name: 'Save', exact: true }).click();
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      await page.goto(`/#/trip/${encodeURIComponent(trip)}/plan`);
      await page.getByRole('tab', { name: 'Mon, Apr 12' }).click();
      const filled = page.getByRole('tabpanel').getByRole('link', { name: /Osprey Air OA 482/ }).first();
      await expect(filled).toBeVisible();
      await expect(page.getByRole('region', { name: 'Not on a day' })).toHaveCount(0);
      await filled.click();
      await expect(detail(page, 'Departs')).toContainText(/Mon, Apr 12, 7:25\sAM \(PT\)/);
      await expect(detail(page, 'Departs')).not.toContainText('Missing');
      await expect(detail(page, 'Departs').locator('.mark-check')).toHaveCount(1);
      await expect(page.locator('.mark-check')).toHaveCount(1);
    });
  });
}

test.describe('in Japanese, 360 px', () => {
  test.use({ viewport: { width: 360, height: 640 } });

  test('出発 不明, with its check, and why it is on no day', async ({ page }, testInfo) => {
    await page.addInitScript(() => { try { localStorage.setItem('annai.ui', 'ja'); } catch { /* storage blocked */ } });
    await withBookings(page);
    const row = page.locator('.not-on-day .plan-row');
    await expect(row.locator('.note')).toHaveText('日時が不明です。');
    await row.locator('.chip.check').click();
    await expect(detail(page, '出発')).toContainText('不明');
    await expect(detail(page, '出発').locator('.mark-check')).toContainText('要確認');
    expect(await fits(page)).toBe(true);
    await page.screenshot({ path: `.superpowers/evidence/unread-part/details-ja-${testInfo.project.name}.png`, fullPage: true });
  });
});
