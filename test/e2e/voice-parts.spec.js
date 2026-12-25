import { test, expect } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { openApp, waitForServiceWorker, startModelServer, addProvider, fakeMicrophone, filterTrace, leaveSaved } from './helpers.js';
import { encodeWav } from '../../src/core/voice/pcm.js';

const clipPath = (/** @type {string} */ name) => fileURLToPath(new URL(`../fixtures/voice/${name}.wav`, import.meta.url));
/** The stand-in voice's clip: a 0.3 s tone. */
const wav = { status: 200, type: 'audio/wav', body: Buffer.from(encodeWav(Float32Array.from({ length: 4800 }, (_, i) => 0.3 * Math.sin(i / 3)), 16000)) };
/** @param {import('@playwright/test').Page} page @param {string} heading */
const roleItems = (page, heading) => page.locator('.role', { has: page.getByRole('heading', { name: heading }) }).locator('.role-item > span');

test("a voice in the speech-out list: added, put first, and its Test plays a sample, asked for in the smallest format the phone plays (spec §9.6, §10.1)", async ({ page }) => {
  const speech = await startModelServer({ '/v1/audio/speech': wav });
  try {
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Voice', name: 'Stand-in voice', url: `${speech.origin}/v1`, key: 'sk-voice-test', model: 'tts-test' });
    await expect(roleItems(page, "Speech out: Shiori's voice")).toHaveText(["1. Browser voice (the browser's own; some voices go online)"]);
    await expect(roleItems(page, 'Speech in: how Shiori hears you')).toHaveText(['1. Send audio to the model (when the model takes audio)', "2. Phone dictation (the browser's own; your voice may stay on the phone, or go to Google or Apple)"]);
    await expect(page.getByLabel('Add a model to main').locator('option', { hasText: 'tts-test' })).toHaveCount(0);
    await page.getByLabel('Add a model to speech-out').selectOption({ label: 'Stand-in voice / tts-test' });
    await page.getByRole('button', { name: 'Add to speech-out' }).click();
    // A voice goes ahead of the browser voice, which stays last.
    await expect(roleItems(page, "Speech out: Shiori's voice")).toHaveText(['1. Stand-in voice / tts-test', "2. Browser voice (the browser's own; some voices go online)"]);
    await page.getByRole('region', { name: 'Providers' }).getByRole('link', { name: /Stand-in voice/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Stand-in voice' })).toBeVisible();
    await page.getByRole('link', { name: /^tts-test/ }).click();
    // The provider's page has a Play a sample too: the model's page first, or the press tests the page being left (CI, 2026-10-19).
    await expect(page.getByRole('heading', { level: 1, name: 'tts-test' })).toBeVisible();
    await page.getByRole('button', { name: 'Play a sample' }).click();
    await expect(page.getByText('It works: that was this voice.')).toBeVisible();
    const [body] = speech.bodies('/v1/audio/speech');
    // Both browsers play Ogg Opus: OpenAI's "opus" (Koe and Kokoro design, "Audio formats").
    expect(body).toMatchObject({ model: 'tts-test', voice: 'marin', response_format: 'opus' });
    expect(body.input).toContain('This is how I sound');
    expect(JSON.stringify(await page.content())).not.toContain('sk-voice-test');
  } finally {
    await speech.stop();
  }
});

test("a transcription model's Test: you say something and it writes it down, sent as the smallest file both sides handle, and the Trace says which and how big (spec §10.2)", async ({ page }) => {
  const asr = await startModelServer({ '/v1/audio/transcriptions': { status: 200, type: 'application/json', body: JSON.stringify({ text: 'Where should we stop for lunch?' }) } });
  try {
    await fakeMicrophone(page, [clipPath('where-lunch')]);
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Transcription', name: 'Stand-in ears', url: `${asr.origin}/v1`, key: 'sk-asr-test', model: 'asr-test' });
    await page.getByRole('link', { name: /Stand-in ears/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Stand-in ears' })).toBeVisible();
    await page.getByRole('link', { name: /^asr-test/ }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'asr-test' })).toBeVisible();
    await page.getByRole('button', { name: 'Say something' }).click();
    await expect(page.getByText('It heard: "Where should we stop for lunch?"')).toBeVisible({ timeout: 20_000 });
    const [body] = asr.bodies('/v1/audio/transcriptions');
    const raw = Buffer.from(body).toString('latin1');
    expect(raw).toContain('name="model"');
    expect(raw).toContain('asr-test');
    // Both browsers' AudioEncoder makes Opus, and OpenAI's transcription takes it in WebM.
    expect(raw).toContain('filename="speech.webm"');
    expect(raw).toContain('Content-Type: audio/webm');
    expect(raw).toContain('\x1a\x45\xdf\xa3');
    expect(raw).not.toContain('RIFF');
    expect(await page.evaluate(() => /** @type {any} */ (window).__micOpens)).toBe(1);
    await page.goto('/#/trace');
    await filterTrace(page, { kind: 'Web' });
    const line = page.locator('.trace li').filter({ hasText: 'asr-test' }).first().locator('.d');
    await expect(line).toHaveText(/^Stand-in ears \/ asr-test · ok \(200\) · \d+ ms · webm, \d+(\.\d)? kB$/);
    expect(Number(/webm, ([\d.]+) kB/.exec(await line.innerText())?.[1])).toBeLessThan(15); // the same speech as WAV is about 70 KB
  } finally {
    await asr.stop();
  }
});

test('Settings → Voice: a voice that fails gives its sentence to the next one; the microphone test writes down what it heard, and a refusal that echoes the key never shows it', async ({ page }) => {
  let refuse = false;
  const server = await startModelServer({
    '/bad/audio/speech': { status: 500, type: 'application/json', body: JSON.stringify({ error: { message: 'Voice server down for sk-a-test' } }) },
    '/good/audio/speech': wav,
    '/ears/audio/transcriptions': () => (refuse ? { status: 400, type: 'application/json', body: JSON.stringify({ error: { message: 'Audio refused for key sk-e-test' } }) }
      : { status: 200, type: 'application/json', body: JSON.stringify({ text: 'Is there a gas station nearby?' }) }),
  });
  try {
    await fakeMicrophone(page, [clipPath('gas-station')]);
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Voice', name: 'Voice A', url: `${server.origin}/bad`, key: 'sk-a-test', model: 'voice-a' });
    await addProvider(page, 'Custom provider', { ability: 'Voice', name: 'Voice B', url: `${server.origin}/good`, key: 'sk-b-test', model: 'voice-b' });
    await addProvider(page, 'Custom provider', { ability: 'Transcription', name: 'Ears', url: `${server.origin}/ears`, key: 'sk-e-test', model: 'ears' });
    for (const m of ['Voice A / voice-a', 'Voice B / voice-b']) {
      await page.getByLabel('Add a model to speech-out').selectOption({ label: m });
      await page.getByRole('button', { name: 'Add to speech-out' }).click();
      // The screen is drawn again: once the voice has left the picker, the next choice is safe.
      await expect(page.getByLabel('Add a model to speech-out').locator('option', { hasText: m })).toHaveCount(0);
    }
    await page.getByLabel('Add a model to speech-in').selectOption({ label: 'Ears / ears' });
    await page.getByRole('button', { name: 'Add to speech-in' }).click();
    await expect(roleItems(page, "Speech out: Shiori's voice")).toHaveText(['1. Voice A / voice-a', '2. Voice B / voice-b', "3. Browser voice (the browser's own; some voices go online)"]);
    await page.goto('/#/settings');
    await page.getByRole('link', { name: 'Voice', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Voice', exact: true })).toBeVisible();
    await expect(page.getByText('Voices, tried in order: Voice A / voice-a, Voice B / voice-b, Browser voice.')).toBeVisible();
    // What the phone makes and plays, read at run time: Opus in both browsers' builds, WAV always (Koe and Kokoro design, "Audio formats").
    await expect(page.getByText(/^Speech leaves this phone in the smallest format each service takes\. Made here: ogg, webm, (.+, )?wav( \(recorded: [a-z0-9, ]+\))?\. Played here: .*\bogg\b.*\.$/)).toBeVisible();
    await page.getByRole('button', { name: 'Test the voice' }).click();
    // Says the first voice failed, and its kind's words (a 500 has none of the provider's), then who spoke (the second emulator re-check: it said
    // only "Spoken by Browser voice."). The words are pinned whole: a sentence left unawaited would read "[object Promise]".
    await expect(page.getByText("Voice A / voice-a couldn't speak: The provider had a problem on its side. Spoken by Voice B / voice-b.", { exact: true })).toBeVisible({ timeout: 20_000 });
    expect(await page.locator('main').innerText(), "a provider's words that echo the key never reach the page").not.toContain('sk-a-test');
    expect(server.bodies('/bad/audio/speech')).toHaveLength(1);
    expect(server.bodies('/good/audio/speech')).toHaveLength(2);
    // A refused transcription says the server's own reason (voice-id-next), here one that echoes the key: blanked, as in a Test.
    refuse = true;
    await page.getByRole('button', { name: 'Test the microphone' }).click();
    await expect(page.getByText('The provider didn\'t accept the request: "Audio refused for key «key»".')).toBeVisible({ timeout: 20_000 });
    expect(await page.locator('main').innerText()).not.toContain('sk-e-test');
    refuse = false;
    await page.getByLabel('Pause that ends a sentence (ms)').fill('900');
    await leaveSaved(page.getByLabel('Pause that ends a sentence (ms)'));
    await page.getByRole('button', { name: 'Test the microphone' }).click();
    await expect(page.getByText(/Ears \/ ears heard: "Is there a gas station nearby\?"/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(/^Heard \d\.\d seconds of speech\./)).toBeVisible();
    await page.goto('/#/trace');
    await filterTrace(page, { kind: 'Web' });
    await expect(page.locator('.trace li').filter({ hasText: 'voice-a' }).first()).toBeVisible();
  } finally {
    await server.stop();
  }
});

test("Settings → Voice: when no voice can speak, the Test still says why each voice that was tried failed, the provider's reason with any key blanked", async ({ page }) => {
  // A phone with no browser voice, so a voice that fails leaves none (a 400 with a reason that echoes its key).
  await page.addInitScript(() => Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true }));
  const server = await startModelServer({
    '/bad/audio/speech': { status: 400, type: 'application/json', body: JSON.stringify({ error: { message: 'Voice not found for key sk-a-test' } }) },
  });
  try {
    await openApp(page, '#/models');
    await waitForServiceWorker(page);
    await addProvider(page, 'Custom provider', { ability: 'Voice', name: 'Voice A', url: `${server.origin}/bad`, key: 'sk-a-test', model: 'voice-a' });
    await page.getByLabel('Add a model to speech-out').selectOption({ label: 'Voice A / voice-a' });
    await page.getByRole('button', { name: 'Add to speech-out' }).click();
    await expect(page.getByLabel('Add a model to speech-out').locator('option', { hasText: 'Voice A / voice-a' })).toHaveCount(0);
    await page.goto('/#/settings');
    await page.getByRole('link', { name: 'Voice', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Voice', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Test the voice' }).click();
    await expect(page.getByText('Voice A / voice-a couldn\'t speak: The provider didn\'t accept the request: "Voice not found for key «key»". No voice could speak. The Trace shows what each voice answered; check them in Settings → Models.', { exact: true })).toBeVisible({ timeout: 20_000 });
    expect(await page.locator('main').innerText(), "a provider's words that echo the key never reach the page").not.toContain('sk-a-test');
  } finally {
    await server.stop();
  }
});

test('Settings → Voice says where your voice goes: each speech-in entry, phone dictation included, and her voice (spec §11.7)', async ({ page }) => {
  // A browser with dictation, as Chrome and Safari are, one voice on the phone for English and an online one for Japanese.
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.SpeechRecognition = w.webkitSpeechRecognition = class { start() {} abort() {} };
    const voices = [{ voiceURI: 's', name: 'Samantha', lang: 'en-US', localService: true, default: true }, { voiceURI: 'j', name: 'Online Japanese', lang: 'ja-JP', localService: false, default: false }];
    Object.defineProperty(window, 'speechSynthesis', { value: { getVoices: () => voices, addEventListener() {}, speak() {}, cancel() {} }, configurable: true });
  });
  // Japanese is listed second: her voice's row names the voice for each language she speaks in.
  await openApp(page, '#/languages');
  const languages = page.getByRole('region', { name: 'Languages', exact: true });
  await languages.getByLabel('Add a language').selectOption('ja');
  await languages.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(languages.getByRole('status')).toHaveText('Added Japanese. Saved');
  await page.goto('/#/voice');
  await expect(page.getByText(/^Off: this phone keeps your words, not the sound\. .*Some providers, such as Google and OpenAI, keep the conversation between turns, with your photos and any voice sent to them\./)).toBeVisible();
  const where = page.getByRole('region', { name: 'Where your voice goes' });
  await expect(where.getByText('Phone dictation', { exact: true })).toBeVisible();
  await expect(where.getByText(/^The browser's own dictation hears it\. An iPhone recognizes many languages on the phone itself/)).toBeVisible();
  await expect(where.getByText('In English, spoken on this phone (Samantha): her words stay on it. In Japanese, her words go to the online service behind Online Japanese.')).toBeVisible();
  await expect(where.getByText('Send audio to the model', { exact: true })).toBeVisible();
  // Keyboard dictation can't be started by a page, but it types into the message box like any keyboard.
  await expect(where.getByText("To keep your voice on the phone, type with your keyboard's microphone key: iPhone and most Android keyboards can dictate on the phone itself.")).toBeVisible();
  await expect(where.getByText('Browser voice', { exact: true })).toBeVisible();
  await where.getByRole('link', { name: 'Settings → Models' }).click();
  await expect(page.getByRole('heading', { name: 'Speech in: how Shiori hears you' })).toBeVisible();
});
