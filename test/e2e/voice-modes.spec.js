import { test, expect } from '@playwright/test';
import { openApp, waitForServiceWorker, startModelServer, addProvider, anthropicToolReply, atConversation } from './helpers.js';
import { encodeWav } from '../../src/core/voice/pcm.js';

const wav = { status: 200, type: 'audio/wav', body: Buffer.from(encodeWav(Float32Array.from({ length: 4800 }, (_, i) => 0.3 * Math.sin(i / 3)), 16000)) };
const sse = (/** @type {string} */ body) => ({ status: 200, type: 'text/event-stream', body });

/** Audio devices with names, as a phone gives them once the microphone is allowed. @param {import('@playwright/test').Page} page @param {string[]} labels */
async function fakeDevices(page, labels) {
  await page.addInitScript((names) => {
    if (typeof MediaDevices === 'undefined') return;
    MediaDevices.prototype.enumerateDevices = async () => /** @type {any} */ (names.map((label, i) => ({ kind: 'audioinput', label, deviceId: String(i), groupId: String(i) })));
  }, labels);
}

test('the voice chip: one tap on, one tap off; audio devices turn nothing on; the dock grows with voice (spec §10.5, §16.2)', async ({ page }) => {
  await fakeDevices(page, ['iPhone Microphone', 'AirPods Pro']);
  await openApp(page, '#/talk'); // her bar is on a trip's screens only
  const chip = page.locator('.voice-chip');
  await expect(chip).toHaveText('Voice off');
  await expect(chip).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('nav.dock')).not.toHaveClass(/\bvoice\b/);
  await chip.click();
  await expect(chip).toHaveText('Voice on');
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('nav.dock')).toHaveClass(/\bvoice\b/);
  await chip.click();
  await expect(chip).toHaveText('Voice off');
  await expect(page.locator('nav.dock')).not.toHaveClass(/\bvoice\b/);
  await expect(page.locator('.koe-live-chip')).toBeHidden(); // no live model here
  await expect(page.locator('#voice-menu')).toHaveCount(0);
  await page.reload();
  await expect(chip).toHaveText('Voice off');
});

test('a saved auto reads as off, in Settings too, which offers only On and Off', async ({ page }) => {
  await openApp(page, '#/trips');
  await page.goto('/#/voice');
  await expect(page.getByRole('radio', { name: 'Off', exact: true })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Auto', exact: true })).toHaveCount(0);
  await expect(page.getByText('A tap on Shiori always turns voice on until that exchange ends', { exact: false })).toBeVisible();
});

test('an audio device disappearing with no microphone open leaves voice on and says nothing (spec §10.5)', async ({ page }) => {
  await page.addInitScript(() => {
    if (typeof MediaDevices === 'undefined') return;
    const w = /** @type {any} */ (window);
    w.devs = [{ kind: 'audioinput', label: 'iPhone Microphone', deviceId: 'phone', groupId: 'p' }, { kind: 'audioinput', label: 'Some buds', deviceId: 'buds', groupId: 'b' }];
    MediaDevices.prototype.enumerateDevices = async () => w.devs;
  });
  await openApp(page, '#/talk'); // her bar is on a trip's screens only
  const chip = page.locator('.voice-chip');
  await chip.click();
  await expect(chip).toHaveText('Voice on');
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.devs = w.devs.slice(0, 1);
    navigator.mediaDevices.dispatchEvent(new Event('devicechange'));
  });
  // Only the input the microphone is open on counts (the unit tests have that one); nothing was listening here.
  await page.waitForTimeout(500);
  await expect(chip).toHaveText('Voice on');
  await expect(page.locator('.toasts')).not.toContainText('disconnected');
});

/** Her one spoken line (or a reply of several speak calls, a sentence each), from a stand-in model and a stand-in voice; fn runs with the page on the open conversation and voice on. */
async function sheSpeaks(/** @type {import('@playwright/test').Page} */ page, /** @type {(server: Awaited<ReturnType<typeof startModelServer>>) => Promise<void>} */ fn, /** @type {() => Promise<void>} */ before = async () => {}, /** @type {string | string[]} */ words = 'Nepenthe is 25 minutes south.') {
  const lines = [words].flat();
  const server = await startModelServer({
    '/b/v1/messages': sse(anthropicToolReply([...lines.map((text) => ({ name: 'speak', input: { text } })), { name: 'sleep', input: {} }])),
    '/voice/audio/speech': wav,
  });
  try {
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${server.origin}/b`, key: 'sk-chat-test', model: 'b-model' });
    await addProvider(page, 'Custom provider', { ability: 'Voice', name: 'Voice', url: `${server.origin}/voice`, key: 'sk-voice-test', model: 'voice' });
    await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
    await page.getByRole('button', { name: 'Add to main' }).click();
    await expect(page.getByText('1. Stand-in / b-model')).toBeVisible();
    await page.getByLabel('Add a model to speech-out').selectOption({ label: 'Voice / voice' });
    await page.getByRole('button', { name: 'Add to speech-out' }).click();
    await page.goto('/#/voice'); // her bar, and its Voice chip, are on a trip's screens only: voice is turned on here
    await page.getByRole('radio', { name: 'On', exact: true }).check();
    await expect(page.getByText('Voice is on.')).toBeVisible();
    await before();
    await page.goto('/#/talk'); // the Models screen has a Send button of its own
    await atConversation(page);
    await page.evaluate(() => {
      const w = /** @type {any} */ (window);
      // The bubble above Shiori: the words it showed while she was speaking ("Tap to interrupt"), if it ever did.
      const caption = /** @type {HTMLElement} */ (document.querySelector('.dock .caption'));
      const label = /** @type {HTMLElement} */ (document.querySelector('.dock .talk-label'));
      w.sawBubble = '';
      /** Each line the bubble showed, with its language. @type {[string, string | null][]} */
      w.bubbles = [];
      const look = () => {
        const last = w.bubbles.at(-1);
        if (!caption.hidden && caption.textContent && (caption.textContent !== last?.[0] || caption.getAttribute('lang') !== last?.[1])) w.bubbles.push([caption.textContent, caption.getAttribute('lang')]); // a new tag on the same words too
        if (!caption.hidden && label.textContent === 'Tap to interrupt' && caption.textContent) { w.sawBubble = caption.textContent; w.sawBubbleLook = { lang: caption.getAttribute('lang'), dir: caption.getAttribute('dir'), style: getComputedStyle(caption).fontStyle }; }
      };
      for (const el of [caption, label]) new MutationObserver(look).observe(el, { attributes: true, childList: true, characterData: true, subtree: true });
      // What the conversation's announcer said, each time.
      const announcer = /** @type {HTMLElement} */ (document.querySelector('main [aria-live="polite"]'));
      w.announced = [];
      new MutationObserver(() => w.announced.push(announcer.textContent)).observe(announcer, { childList: true, characterData: true, subtree: true });
    });
    await page.getByRole('button', { name: 'Type' }).click();
    await page.getByLabel('Message to Shiori').fill('Where should we eat?');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => server.bodies('/voice/audio/speech').length).toBe(lines.length);
    await expect(page.locator('.talk-label')).toHaveText('Tap to talk', { timeout: 20_000 });
    await fn(server);
  } finally {
    await server.stop();
  }
}

// "for the shiori said aloud card, it is a bit redundant ... maybe let's just show what she is speaking? this also let us able to remove the
// captions button?" and "I still want the transcript of what she said available to look back if I missed it" (the user, 2026-10-23)
test('what she says aloud is shown: its words in the conversation, marked "said aloud", and in the bubble over the dock while she speaks, with no Captions chip (spec §2, §16.1, §16.2)', async ({ page }) => {
  await sheSpeaks(page, async () => {
    const said = page.locator('.convo .shiori.said');
    await expect(said.getByText('Nepenthe is 25 minutes south.')).toBeVisible();
    await expect(said.locator('.line-label')).toBeVisible();
    await expect(said.getByRole('button', { name: 'Show what she said' })).toHaveCount(0);
    // The normal size, as her written lines (the second-drive design: the mock-up), no more smaller and grey.
    const look = (/** @type {import('@playwright/test').Locator} */ l) => l.evaluate((el) => { const s = getComputedStyle(el); return { size: Number.parseFloat(s.fontSize), color: s.color }; });
    const quiet = await look(said.locator('p'));
    const loud = await look(page.locator('.convo .you p').first());
    expect(quiet.size).toBe(loud.size);
    expect(quiet.color).toBe(loud.color);
    expect(await page.evaluate(() => /** @type {any} */ (window).sawBubble), 'the bubble held her words while she spoke').toBe('Nepenthe is 25 minutes south.');
    expect((await page.evaluate(() => /** @type {any} */ (window).sawBubbleLook)).style, 'English in the bubble stays slanted, with no language of its own').toBe('italic');
    await expect(page.locator('.dock .caption')).toHaveText('Nepenthe is 25 minutes south.');
    await expect(page.getByRole('button', { name: 'Captions' })).toHaveCount(0);
    // One route for a screen reader (fix pass 2, item 10): the conversation's announcer says her spoken line once; the list holding the same
    // words is not live, and the bubble is no live region.
    expect(await page.evaluate(() => /** @type {any} */ (window).announced.filter((/** @type {string} */ t) => t.includes('Nepenthe is 25 minutes south.')))).toEqual(['Shiori: Nepenthe is 25 minutes south.']);
    expect(await page.evaluate(() => !!document.querySelector('.convo .shiori.said')?.closest('[aria-live]:not([aria-live="off"])'))).toBe(false);
    await expect(page.locator('.dock .caption')).toHaveAttribute('aria-live', 'off');
    // It lets go a moment after she stops.
    await expect(page.locator('.dock .caption')).toBeHidden({ timeout: 8000 });
    // The transcript stays: the line is still there to look back on.
    await expect(said.getByText('Nepenthe is 25 minutes south.')).toBeVisible();
  });
});

// Localization L3: the bubble carries the language of her words, so a Japanese line is drawn with Japanese shapes and not slanted.
test('her words in the bubble carry their language: a Japanese line is "ja" and upright, an English one is slanted', async ({ page }) => {
  await sheSpeaks(page, async () => {
    expect(await page.evaluate(() => /** @type {any} */ (window).sawBubbleLook)).toEqual({ lang: 'ja', dir: 'auto', style: 'normal' });
    await expect(page.locator('.convo .said p')).toHaveAttribute('lang', 'ja');
  }, async () => {}, '直角三角形の骨組みです。');
});

// voice-reply-next: the bubble shows each of her speak calls alone, so its line reads her reply so far, as her voice does. With [en, ja, zh] listed,
// 「好的。」 alone is Han that says neither: the first listed in Han, Japanese (main drew it so after her Chinese line too).
test("the bubble reads her line in her reply's language: 「好的。」 after her Chinese line is Chinese, with [en, ja, zh] listed", async ({ page }) => {
  await sheSpeaks(page, async () => {
    expect(await page.evaluate(() => /** @type {any} */ (window).bubbles)).toEqual([['我们明天去故宫吧。', 'zh-Hans'], ['好的。', 'zh-Hans']]);
  }, async () => {
    await page.evaluate(async () => {
      const at = (/** @type {string} */ p) => p;
      const { createIdbStore } = await import(at('/src/core/store-idb.js'));
      const { Workspace } = await import(at('/src/core/workspace.js'));
      const { updateAppSettings } = await import(at('/src/core/settings.js'));
      const store = await createIdbStore();
      await updateAppSettings(new Workspace(store), { languages: { spoken: ['en', 'ja', 'zh'] } });
      store.close();
    });
    await page.reload(); // the dock reads the languages as it starts
  }, ['我们明天去故宫吧。', '好的。']);
});

test('"Show what she says" in Settings → Voice is on, and off it hides both: the bubble, and the words in the conversation until asked', async ({ page }) => {
  await sheSpeaks(page, async () => {
    expect(await page.evaluate(() => /** @type {any} */ (window).sawBubble), 'no bubble').toBe('');
    // Her words still reach a screen reader, once, through the conversation's announcer (fix pass 2, item 10).
    expect(await page.evaluate(() => /** @type {any} */ (window).announced.filter((/** @type {string} */ t) => t.includes('Nepenthe is 25 minutes south.')))).toEqual(['Shiori: Nepenthe is 25 minutes south.']);
    await expect(page.getByRole('button', { name: 'Captions' })).toHaveCount(0);
    const said = page.locator('.convo .shiori.said');
    await expect(said.locator('.line-label')).toBeVisible();
    await expect(said.getByText('Nepenthe is 25 minutes south.')).toBeHidden();
    await said.getByRole('button', { name: 'Show what she said' }).click();
    await expect(said.getByText('Nepenthe is 25 minutes south.')).toBeVisible();
    await page.goto('/#/voice');
    await expect(page.getByLabel('Show what she says')).not.toBeChecked();
  }, async () => {
    await page.goto('/#/voice');
    const show = page.getByLabel('Show what she says');
    await expect(show).toBeChecked();
    await show.uncheck();
    await expect(page.locator('.saving', { hasText: 'Show what she says' }).locator('.saved')).toHaveText('Saved');
  });
});
