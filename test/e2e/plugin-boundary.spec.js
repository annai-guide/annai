import { test, expect } from '@playwright/test';
import { startModelServer, anthropicToolReply, fixtureFiles, zipOf, modelSetUp, pickFile, openTalk } from './helpers.js';

// A plugin's failed request told from its bug by the engine's own sentence, and a browser Event as an answer (boundary-next), in a real engine:
// a tiny plugin's tools fail as a refused request through the browser's own fetch, as an image that wouldn't load (img.onerror = reject), and
// for its own bug, whose words name fetch (this.fetch is not a function). Firefox rests on the measurement's sentences (plugins.test.js).

const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });
/** Calls of these tools in one reply, each with its own input (three identical calls with identical results would be a stuck loop). @param {string[]} names */
const calls = (...names) => names.map((name, n) => ({ name, input: { n } }));
const says = (/** @type {string} */ text) => sse(anthropicToolReply([{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }]));
const MESSAGES = '/b/v1/messages';

/** A line to Shiori, typed, and her answer in the conversation. @param {import('@playwright/test').Page} page @param {string} words @param {string} answer */
async function ask(page, words, answer) {
  await page.getByRole('button', { name: 'Type', exact: true }).click();
  await page.getByLabel('Message to Shiori').fill(words);
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.convo').getByText(answer)).toBeVisible({ timeout: 30_000 });
}

test("a plugin's tools that fail for the link (a refused request through the browser's own fetch, an image that wouldn't load) leave it on, Shiori reading the engine's sentence and the event's words; its own `this.fetch is not a function` three times switches it off", async ({ page, browserName }) => {
  const llm = await startModelServer({ [MESSAGES]: [
    sse(anthropicToolReply(calls('closed_port', 'broken_image', 'closed_port', 'broken_image', 'closed_port', 'broken_image'))),
    says('The links are down.'),
    sse(anthropicToolReply(calls('this_fetch', 'this_fetch', 'this_fetch'))),
    says('That tool is broken.'),
  ] });
  try {
    await modelSetUp(page, llm.origin);
    await pickFile(page, { name: 'link-words.zip', mimeType: 'application/zip', buffer: await zipOf(await fixtureFiles('link-words')) });
    await page.getByRole('button', { name: 'Install anyway' }).click();
    await expect(page).toHaveURL(/#\/plugins$/);
    await openTalk(page);
    await ask(page, 'Are the links up?', 'The links are down.');
    const results = JSON.stringify(llm.bodies(MESSAGES)[1]);
    const times = (/** @type {string} */ s) => results.split(s).length - 1;
    // The engine's own sentence for a refused request (measured: Chromium's "Failed to fetch", WebKit's "Load failed"), and the image's event.
    expect([times(`Error: ${browserName === 'webkit' ? 'Load failed' : 'Failed to fetch'}`), times('Error: HTMLImageElement error event')]).toEqual([3, 3]);
    const off = page.locator('.notice', { hasText: 'The plugin "Link words" was turned off' });
    await expect(off).toHaveCount(0);
    await ask(page, 'And that one?', 'That tool is broken.');
    expect(JSON.stringify(llm.bodies(MESSAGES)[3])).toContain('The tool this_fetch failed: this.fetch is not a function');
    await expect(off).toContainText('It failed 3 times in a row.');
    await expect(off).toContainText('this.fetch is not a function');
  } finally {
    await llm.stop();
  }
});
