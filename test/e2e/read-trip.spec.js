// Reading another trip (the timeline design, "Reading another trip"; stage 5): from a chat, Shiori reads a trip once annai's own card is
// tapped; the conversation shows a quiet line, the Trace lists the read, and Settings → Shiori holds Always. The stand-in model plays her
// part. Synthetic data only: Testville is made up.
import { test, expect } from '@playwright/test';
import { openApp, waitForServiceWorker, addProvider, startModelServer, anthropicToolReply, startTrip, writeRecords, filterTrace, savedBy, atConversation, catchAgent } from './helpers.js';

const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
const NOTE = 'Ramen at the corner of 3rd and Elm.';
const SWITCH = 'Let Shiori read my other trips without asking';
/** annai's question on Testville's card, with its dates as the screens write them ("Apr 1 – 8"). */
const ASKED = /Read Testville, Apr 1\s–\s8\?/;

/**
 * Her part: a user's line asks for Testville's food note; the result she gets back is said as it is, or that it wasn't read.
 * @param {{ id: string }} testville its id, known once the trip is made
 */
const shiori = (testville) => (/** @type {any} */ body) => {
  const last = JSON.stringify(body?.messages?.at(-1) ?? {});
  if (!/"tool_result"/.test(last)) return sse(anthropicToolReply([{ name: 'read_trip', input: { trip: testville.id, path: '/notes/food.md' } }]));
  const said = last.includes(NOTE) ? NOTE : last.includes('Not now') ? "I won't read it." : 'I could not read it.';
  return sse(anthropicToolReply([{ name: 'speak', input: { text: said } }, { name: 'sleep', input: {} }]));
};

/** A new chat from home, its conversation shown, and a line typed there. @param {import('@playwright/test').Page} page @param {string} name @param {string} line */
async function askIn(page, name, line) {
  await page.goto('/#/trips');
  const id = await startTrip(page, name);
  await page.goto(`/#/trip/${id}/talk`);
  await atConversation(page);
  await expect(page.locator('main').getByRole('link', { name, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Type', exact: true }).click();
  await page.getByLabel('Message to Shiori').fill(line);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  return id;
}

test('from a chat, Shiori reads Testville after a tap on annai\'s own card; the quiet line, the Trace, and Always in Settings, which asks again once it is off', async ({ page }) => {
  const testville = { id: '' };
  const server = await startModelServer({ '/b/v1/messages': shiori(testville) });
  try {
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${server.origin}/b`, key: 'sk-test-b', model: 'b-model' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByLabel('Add a model to main').locator('option', { hasText: 'b-model' })).toHaveCount(0);
    await page.goto('/#/trips');
    testville.id = await startTrip(page, 'Testville', { start: '2027-04-01', end: '2027-04-08' });
    await writeRecords(page, testville.id, { text: { '/notes/food.md': NOTE } });

    // A chat: annai asks, with its own card; Allow, and she reads it here.
    await askIn(page, 'Ramen crawl', 'Where was the ramen place in Testville?');
    const card = page.locator('.convo li').filter({ hasText: ASKED });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.locator('.who')).toHaveText('annai'); // who asks: annai, not Shiori
    await expect(card.getByRole('button')).toHaveText(['Allow', 'Always for my trips', 'Not now']);
    // Under its buttons, while it waits, the card says a tap answers it (the user's pick, 2026-11-13, "Fixed line on the card"); answered, it doesn't.
    await expect(card.getByText('Tap to answer', { exact: true })).toBeVisible();
    await card.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(page.locator('.convo .shiori p').last()).toHaveText(NOTE, { timeout: 15_000 });
    await expect(page.locator('.convo .system-line', { hasText: 'Shiori read Testville' })).toHaveCount(1);
    await expect(card.getByRole('button', { name: 'Allow', exact: true })).toBeDisabled();
    await expect(card.getByText('Tap to answer', { exact: true })).toBeHidden();

    // The Trace lists the read.
    await page.goto('/#/trace');
    await filterTrace(page, { type: 'trip.read' });
    await expect(page.locator('ol.trace > li')).toHaveCount(1);
    await expect(page.locator('ol.trace > li')).toContainText('/notes/food.md');

    // Always, from Settings → Shiori: another chat reads with no card.
    await page.goto('/#/shiori');
    await page.getByLabel(SWITCH).check();
    await expect(savedBy(page.getByLabel(SWITCH))).toHaveText('Saved');
    await askIn(page, 'Museum day', 'And the ramen place?');
    await expect(page.locator('.convo .shiori p').last()).toHaveText(NOTE, { timeout: 15_000 });
    await expect(page.locator('.convo .system-line', { hasText: 'Shiori read Testville' })).toHaveCount(1);
    await expect(page.getByText(ASKED)).toHaveCount(0);

    // Off again: a new chat asks again.
    await page.goto('/#/shiori');
    await page.getByLabel(SWITCH).uncheck();
    await expect(savedBy(page.getByLabel(SWITCH))).toHaveText('Saved');
    await askIn(page, 'Lunch', 'The ramen place again?');
    const again = page.locator('.convo li').filter({ hasText: ASKED });
    await expect(again).toBeVisible({ timeout: 15_000 });
    await again.getByRole('button', { name: 'Not now', exact: true }).click();
    await expect(page.locator('.convo .shiori p').last()).toHaveText("I won't read it.", { timeout: 15_000 });
    await expect(page.locator('.convo .system-line', { hasText: 'Shiori read Testville' })).toHaveCount(0);
  } finally {
    await server.stop();
  }
});

// annai's own question gives leave, and it comes where her buttons were as the conversation scrolls to its end: what is under the finger there is no button of its
// for 400 ms (notices.js, MOVED_MS), looked at in each frame; then a tap answers it.
test("annai's own question takes no tap for a moment as it comes, then takes one", async ({ page }) => {
  await openApp(page, '#/trips');
  await catchAgent(page);
  await startTrip(page, 'Sample trip');
  await page.goto('/#/talk');
  await atConversation(page);
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.looks = [];
    new MutationObserver((_, me) => {
      const allow = document.querySelector('.tap-hint')?.parentElement?.querySelector('.acts button');
      if (!allow) return;
      me.disconnect();
      const came = performance.now();
      const look = () => {
        const r = allow.getBoundingClientRect();
        const ms = performance.now() - came;
        w.looks.push({ ms, on: document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === allow });
        if (!w.looks.at(-1).on && ms < 5000) requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }).observe(document.body, { childList: true, subtree: true });
    w.answer = w.agent.confirm({ id: 'q1', wake: 'w1' }, { question: 'Read Testville?', options: ['Allow', 'Not now'] });
  });
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).looks.at(-1)?.on)).toBe(true);
  const looks = await page.evaluate(() => /** @type {any} */ (window).looks);
  expect(looks[0].on, 'as it comes').toBe(false);
  expect(looks.at(-1).ms, 'how long it took none').toBeGreaterThan(350); // 400, less what drawing it took
  await page.locator('.convo').getByRole('button', { name: 'Allow', exact: true }).click();
  expect(await page.evaluate(() => /** @type {any} */ (window).answer)).toMatchObject({ chosen: 'Allow', how: 'tap' });
});

// annai's own card ends at the first tap: a second tap on Allow before the read's result arrives is no line of the user's (it would be sent as
// "Allow", and she would read again).
for (const gap of /** @type {(number | null)[]} */ ([null, 5])) {
  test(`a second tap on Allow ${gap === null ? 'in the same moment' : `${gap} ms later`} is not a line of the user's: the chat has their line and the one Allow`, async ({ page }) => {
    const testville = { id: '' };
    const server = await startModelServer({ '/b/v1/messages': shiori(testville) });
    try {
      await openApp(page, '#/models');
      await waitForServiceWorker(page);
      await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${server.origin}/b`, key: 'sk-test-b', model: 'b-model' });
      await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
      await page.getByRole('button', { name: 'Add to main' }).click();
      await expect(page.getByLabel('Add a model to main').locator('option', { hasText: 'b-model' })).toHaveCount(0);
      await page.goto('/#/trips');
      testville.id = await startTrip(page, 'Testville', { start: '2027-04-01', end: '2027-04-08' });
      await writeRecords(page, testville.id, { text: { '/notes/food.md': NOTE } });
      const chat = await askIn(page, 'Ramen crawl', 'Where was the ramen place in Testville?');
      const card = page.locator('.convo li').filter({ hasText: ASKED });
      await expect(card).toBeVisible({ timeout: 15_000 });
      await card.getByRole('button', { name: 'Allow', exact: true }).evaluate(async (/** @type {HTMLElement} */ allow, /** @type {number | null} */ gap) => {
        allow.click();
        if (gap !== null) await new Promise((r) => setTimeout(r, gap));
        allow.click();
      }, gap);
      await expect(page.locator('.convo .shiori p').last()).toHaveText(NOTE, { timeout: 15_000 });
      await page.waitForTimeout(1000); // a stray line would be answered by now
      const lines = await page.evaluate(async (chat) => {
        const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
        const store = await createIdbStore();
        const out = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(chat, { types: ['msg.user'] }));
        store.close();
        return out.map((/** @type {any} */ e) => String(e.data?.text ?? ''));
      }, chat);
      expect(lines).toEqual(['Where was the ramen place in Testville?', 'Allow']);
    } finally {
      await server.stop();
    }
  });
}
