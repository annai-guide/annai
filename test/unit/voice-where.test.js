import { test } from 'node:test';
import assert from 'node:assert/strict';
import { whereHeard, whereSaid, browserVoiceFor, liveProviders } from '../../src/core/voice/where.js';
import { languageSettings } from '../../src/core/languages.js';
import { saveRoles, readConfig } from '../../src/core/llm/config.js';
import { agentKit, until, idleAtOnce } from './agent-kit.js';

/** A config with an audio main model on OpenRouter, a transcription model on Groq, a voice on OpenAI, and the stand-ins. @param {{ audio?: boolean, speechIn?: string[], speechOut?: string[] }} [o] */
function config({ audio = true, speechIn = ['send-audio', 'asr', 'dictation'], speechOut = ['tts', 'browser-voice'] } = {}) {
  return /** @type {any} */ ({
    providers: {
      or: { id: 'or', plugin: 'provider-openrouter', template: null, user: { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', abilities: { chat: { kind: 'chat', type: 'chat-completions' } } } },
      gq: { id: 'gq', plugin: 'provider-groq', template: null, user: { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', abilities: { transcription: { kind: 'transcription', type: 'openai-transcription' } } } },
      // A voice at an address of its own: where her words go is that ability's host.
      oa: { id: 'oa', plugin: 'provider-openai', template: null, user: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', abilities: { voice: { kind: 'voice', type: 'openai-speech', baseUrl: 'https://voice.openai.example/v1' } } } },
    },
    models: {
      main: { id: 'main', provider: 'or', ability: 'chat', template: null, user: { providerId: 'google/gemini-2.5-flash', input: audio ? ['text', 'audio'] : ['text'] } },
      asr: { id: 'asr', provider: 'gq', ability: 'transcription', template: null, user: { providerId: 'whisper-large-v3-turbo', name: 'Whisper on Groq' } },
      tts: { id: 'tts', provider: 'oa', ability: 'voice', template: null, user: { providerId: 'gpt-4o-mini-tts', name: 'OpenAI voice' } },
    },
    roles: { main: { models: ['main'], level: 'off' }, 'speech-in': { models: speechIn, level: 'off' }, 'speech-out': { models: speechOut, level: 'off' } },
  });
}

test('where what you say goes, for each speech-in entry in order (spec §11.7)', () => {
  const rows = whereHeard(config(), { dictation: true });
  // A model's heading names its provider first, as every screen does (the user, 2026-11-16); the stand-ins have none.
  assert.deepEqual(rows.map((r) => r.name), ['Send audio to the model', 'Groq / Whisper on Groq', 'Phone dictation']);
  assert.equal(rows[0].where, 'As sound, to the model that hears it: OpenRouter (openrouter.ai).');
  assert.equal(rows[1].where, 'As sound, to Groq (api.groq.com), to be written down.');
  assert.equal(rows[2].where, "The browser's own dictation hears it. An iPhone recognizes many languages on the phone itself and sends the others to Apple; Chrome uses Google's speech service. annai can't see which, and the Trace can't show it.");
  assert.match(whereHeard(config(), { dictation: false })[2].where, /This browser has no dictation/);
  assert.match(whereHeard(config({ audio: false }), { dictation: true })[0].where, /none of the models that hear you takes audio now/);
});

test("Koe · Chat's models hear what you say too: \"Send audio to the model\" names their provider (spec §11.7)", () => {
  const cfg = config({ audio: false });
  cfg.providers.go = { id: 'go', plugin: 'provider-gemini', template: null, user: { name: 'Google', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', abilities: { chat: { kind: 'chat', type: 'gemini' } } } };
  cfg.models.koe = { id: 'koe', provider: 'go', ability: 'chat', template: null, user: { providerId: 'gemini-3.8-flash', input: ['text', 'audio'] } };
  cfg.roles['koe-classic'] = { models: ['koe'], level: 'low' };
  assert.equal(whereHeard(cfg, { dictation: true })[0].where, 'As sound, to the model that hears it: Google (generativelanguage.googleapis.com).');
});

test("while a live session listens, what you say goes to Koe · Live's providers, each named once (spec §11.7)", () => {
  const cfg = config();
  assert.deepEqual(liveProviders(cfg), [], 'no live model: nothing to say');
  cfg.providers.go = { id: 'go', plugin: 'provider-gemini', template: null, user: { name: 'Google', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', abilities: { live: { kind: 'realtime', type: 'gemini-live' } } } };
  for (const id of ['l1', 'l2']) cfg.models[id] = { id, provider: 'go', ability: 'live', template: null, user: { providerId: id } };
  cfg.roles['koe-realtime'] = { models: ['l1', 'l2', 'gone', 'main'], level: 'low' };
  assert.deepEqual(liveProviders(cfg), ['Google']);
});

test('where what she says goes: a voice service, or the browser voice on this phone or not (spec §11.7)', () => {
  const local = { id: 'v1', name: 'Samantha', lang: 'en-US', local: true };
  const online = { id: 'v2', name: 'Google US English', lang: 'en-US', local: false };
  const said = (/** @type {any[]} */ voices, app = {}, browser = true) => whereSaid(config(), { browser, languages: languageSettings(app, 'en-US'), voiceOf: (lang) => browserVoiceFor(voices, { lang }) });
  assert.deepEqual(said([local]).map((r) => [r.name, r.where]), [
    ['OpenAI / OpenAI voice', 'Her words go to OpenAI (voice.openai.example), which sends back the sound.'],
    ['Browser voice', 'In English, spoken on this phone (Samantha): her words stay on it.'],
  ]);
  assert.equal(said([online])[1].where, 'In English, her words go to the online service behind Google US English.');
  assert.equal(said([])[1].where, "In English, the browser picks the voice: annai can't tell whether it speaks on this phone or online.");
  assert.match(said([], {}, false)[1].where, /This browser has no voice of its own/);
});

test('the browser voice is picked by the language, so its row says where her words go in each language she speaks in (spec §11.7)', () => {
  const voices = () => [ // made anew at each look, as the browser plugin makes them
    { id: 's', name: 'Samantha', lang: 'en-US', local: true }, { id: 'a', name: 'Amélie', lang: 'fr-CA', local: true },
    { id: 'gj', name: 'Google 日本語', lang: 'ja-JP', local: false }, { id: 'gk', name: 'Google 한국의', lang: 'ko-KR', local: false, default: true },
  ];
  const row = (/** @type {any} */ languages, chosen = '') => whereSaid(config({ speechOut: ['browser-voice'] }), { browser: true, languages: languageSettings({ languages }, 'en-US'), voiceOf: (lang) => browserVoiceFor(voices(), { chosen, lang }) })[0].where;
  assert.equal(row({ spoken: ['en', 'ja', 'fr'] }), 'In English and French, spoken on this phone (Samantha, Amélie): her words stay on it. In Japanese, her words go to the online service behind Google 日本語.');
  assert.equal(row({ spoken: ['ja', 'en'], answer: 'en' }), 'In English, spoken on this phone (Samantha): her words stay on it.', 'she answers in English alone');
  assert.equal(row({ spoken: ['ko', 'de'] }), 'In Korean and German, her words go to the online service behind Google 한국의.', 'one voice for both: a sentence');
  assert.equal(row({ spoken: ['ja', 'en'] }, 's'), 'In Japanese and English, spoken on this phone (Samantha): her words stay on it.', 'a voice chosen by hand speaks them all');
});

test("the browser voice: the one you chose; else one on this phone for the language, so her words stay on it; else the browser's default", () => {
  const voices = [
    { id: 'g', name: 'Google US English', lang: 'en-US', local: false, default: true },
    { id: 'd', name: 'Daniel', lang: 'en-GB', local: true },
    { id: 's', name: 'Samantha', lang: 'en-US', local: true },
    { id: 'k', name: 'Kyoko', lang: 'ja-JP', local: true },
  ];
  assert.equal(browserVoiceFor(voices, { chosen: 'g', lang: 'en-US' })?.id, 'g');
  assert.equal(browserVoiceFor(voices, { chosen: '', lang: 'en-US' })?.id, 's');
  assert.equal(browserVoiceFor(voices, { chosen: '', lang: 'en-AU' })?.id, 'd', 'the same language, another region');
  assert.equal(browserVoiceFor(voices, { chosen: 'gone', lang: 'ja' })?.id, 'k');
  assert.equal(browserVoiceFor(voices.filter((v) => !v.local), { chosen: '', lang: 'en-US' })?.id, 'g');
  assert.equal(browserVoiceFor([{ id: 'x', name: 'Google français', lang: 'fr-FR', local: false }, { id: 'y', name: 'Google UK English', lang: 'en-GB', local: false }], { lang: 'en' })?.id, 'y', 'no default: the first in the language');
  assert.equal(browserVoiceFor([], { chosen: '', lang: 'en-US' }), null);
});

test('the trace says when phone dictation listened, without the words (spec §11.7)', async () => {
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Noted.' } }, { name: 'sleep', input: {} }] }]], { voice: { dictation: true, speechIn: ['dictation'] } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.say('is there a gas station nearby');
  await idleAtOnce(k);
  const [line] = await k.events(['speech.browser']);
  assert.equal(line.data.kind, 'dictation');
  assert.equal(line.data.message, "Phone dictation listened: the browser hears it, on the phone or through its maker's service; annai can't see which.");
  assert.ok(!JSON.stringify(line).includes('gas station'), 'no words in it');
});

test('the trace says when a browser voice that is not on this phone spoke; one on the phone needs no line (spec §11.7)', async () => {
  const k = await agentKit([[
    { toolCalls: [{ name: 'speak', input: { text: 'Noted.' } }, { name: 'sleep', input: {} }] },
    { toolCalls: [{ name: 'speak', input: { text: 'Again.' } }, { name: 'sleep', input: {} }] },
  ]], { voice: {} });
  const cfg = await readConfig(k.ws);
  await saveRoles(k.ws, { ...cfg.roles, 'speech-out': { models: ['browser-voice'], level: 'off' } });
  k.platform.voiceList = [{ id: 'g', name: 'Google US English', lang: 'en-US', local: false }];
  k.agent.send('Hi');
  await idleAtOnce(k);
  const lines = () => k.store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(k.voice.scope, { types: ['speech.browser'] }));
  const [line] = await lines();
  assert.deepEqual([line.data.kind, line.data.voice, line.data.local], ['voice', 'Google US English', false]);
  assert.equal(line.data.message, "The browser voice Google US English spoke: the browser sends her words to that voice's service; annai can't see that request.");
  assert.ok(!JSON.stringify(line).includes('Noted'), 'no words in it');
  k.platform.voiceList = [{ id: 's', name: 'Samantha', lang: 'en-US', local: true }];
  k.agent.send('Hi again');
  await idleAtOnce(k);
  assert.equal((await lines()).length, 1);
  assert.ok(k.platform.log.includes('browser Again.'));
});
