import { test, expect } from '@playwright/test';

for (const suite of ['store-idb', 'platform', 'photo-codec', 'voice', 'audio-codecs', 'ui-slots', 'live-player', 'pdf-pages', 'preview', 'relay-reads', 'drive', 'plan-reads']) {
  test(`browser suite: ${suite}`, async ({ page }) => {
    await page.goto(`/test/browser/index.html?suite=${suite}`);
    const results = () => page.evaluate(() => /** @type {any} */ (window).__results);
    // Asked again and again, as each ask counts as a tap: WebKit lets a page start sound only within 5 s of one (measured), and the voice suite runs about that long.
    await expect.poll(async () => Boolean(await results()), { timeout: 120_000 }).toBe(true);
    /** @type {{ name: string, ok: boolean, error?: string }[]} */
    const rows = await results();
    const failed = rows.filter((r) => !r.ok);
    expect(failed, failed.map((f) => `${f.name}\n${f.error}`).join('\n\n')).toEqual([]);
    expect(rows.length).toBeGreaterThanOrEqual(4);
  });
}
