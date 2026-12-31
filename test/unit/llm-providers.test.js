import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, SYS, SYS_SETTINGS } from '../../src/core/scopes.js';
import { readConfig, modelOf, providerOf, getKey, saveProvider, saveModel, saveRoles, removeModel, removeProviderRecords, diffLayer, providerBase, updateModel, modelNames as screenNames } from '../../src/core/llm/config.js';
import { addProvider, syncProviders, useSuggestion, addListedModel, addModelById, withSpeech, speechAdd, speechBehind } from '../../src/core/llm/providers.js';
import { ttlFor } from '../../src/core/agent/warmth.js';
import { OPENAI_SRC, ROUTER_SRC, ANTHROPIC_SRC, ANOTHER_SRC, PROTO, PROVIDER, site } from './provider-kit.js';
import { hostKit } from './package-kit.js';
import { createLlm } from '../../src/core/llm/service.js';
import { explain } from '../../src/core/llm/contract.js';
import { QUIET_MS } from '../../src/core/answer.js';
import { messageOf } from '../../src/ui/dom.js';
import { dead, watch, turns } from './dead-kit.js';

async function setup() {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  return { store, ws };
}

/** The names in a role, stand-ins by their ids. @param {import('../../src/core/llm/config.js').ModelConfig} cfg @param {string} role */
const names = (cfg, role) => cfg.roles[role].models.map((id) => (cfg.models[id] ? modelOf(cfg.models[id]).name : id));
/** @param {import('../../src/core/llm/config.js').ModelConfig} cfg */
const modelNames = (cfg) => Object.values(cfg.models).map((m) => modelOf(m).name);
/** A source at another version, changed by fn. @param {any} src @param {string} version @param {(p: any) => void} fn */
const bumped = (src, version, fn) => {
  const next = structuredClone(src);
  next.version = version;
  fn(next.provider);
  return next;
};

test('adding a provider: abilities and their models, one key, no paid chat model in an empty role, speech models behind the free entries', async () => {
  const ctx = await setup();
  const id = await addProvider(ctx, OPENAI_SRC, { key: 'sk-o' });
  const cfg = await readConfig(ctx.ws);
  assert.deepEqual(Object.keys(cfg.providers), [id]);
  assert.equal(cfg.providers[id].plugin, 'provider-openai');
  assert.equal(cfg.providers[id].template?.version, '1.0.0');
  const p = providerOf(cfg.providers[id]);
  assert.equal(p.name, 'OpenAI');
  assert.deepEqual(Object.keys(p.abilities), ['chat', 'chat-completions', 'transcription', 'voice']);
  assert.equal(p.abilities['chat-completions'].on, false);
  assert.equal(await getKey(ctx.store, id), 'sk-o');
  assert.deepEqual(names(cfg, 'main'), ['GPT-6.1 Sol'], 'OpenAI has no free model, so as the first provider it fills Main, which must not stay empty');
  assert.deepEqual(names(cfg, 'utility'), ['GPT-6 Luna']);
  assert.deepEqual(names(cfg, 'speech-out'), ['browser-voice', 'GPT-4o mini TTS (Marin)']); // behind, never ahead (anti-goal)
  assert.deepEqual(names(cfg, 'speech-in'), ['send-audio', 'dictation', 'GPT Transcribe']);
  const voice = Object.values(cfg.models).find((m) => m.ability === 'voice');
  assert.equal(voice?.template?.id, 'provider-openai/voice/gpt-4o-mini-tts');
  assert.deepEqual(modelOf(/** @type {any} */ (voice)).tunables, { voice: 'marin' });
});

test('adding a provider fills an empty chat role only with a model that costs nothing, and says which roles it filled (the second emulator re-check)', async () => {
  // OpenRouter: after Add, Utility and Quick decision were Claude Haiku, and a summary cost money.
  const ctx = await setup();
  await saveRoles(ctx.ws, { main: { models: [], level: 'medium' } });
  /** @type {string[]} */
  const filled = [];
  const id = await addProvider(ctx, ROUTER_SRC, { key: 'sk-r', filled });
  const cfg = await readConfig(ctx.ws);
  assert.deepEqual(names(cfg, 'main'), ['Small (free)']);
  assert.deepEqual(names(cfg, 'utility'), ['Small (free)'], 'not the recommended paid one');
  assert.deepEqual(names(cfg, 'decide'), ['Small (free)']);
  assert.ok(!Object.values(cfg.roles).some((r) => r.models.some((m) => cfg.models[m] && modelOf(cfg.models[m]).name === 'Big')), 'the paid model is in no role');
  assert.deepEqual(names(cfg, 'speech-out'), ['browser-voice', 'Free voice', 'Paid voice'], 'speech models still join behind the free entries');
  assert.deepEqual(filled.sort(), ['decide', 'main', 'speech-out', 'utility']);
  // A role the user already set is left alone, and not named as filled.
  const second = /** @type {string[]} */ ([]);
  await addProvider(ctx, ROUTER_SRC, { key: 'sk-r2', filled: second });
  assert.deepEqual(second.sort(), ['speech-out']);
  // The user's own tap is what puts the paid ones in.
  await useSuggestion(ctx, id, ROUTER_SRC, 'recommended');
  assert.deepEqual(names(await readConfig(ctx.ws), 'main'), ['Big']);
  // A provider with nothing free, added first, fills Main (and the roles that would fall back to a paid Main) with what it recommends, and says it costs money.
  const none = await setup();
  const kinds = /** @type {string[]} */ ([]);
  const costs = /** @type {Record<string, string>} */ ({});
  await addProvider(none, OPENAI_SRC, { key: 'sk-o', filled: kinds, costs });
  assert.ok(kinds.includes('main'), kinds.join());
  assert.ok(costs.main, 'it names the model that costs money');
  assert.deepEqual(names(await readConfig(none.ws), 'main'), [costs.main]);
  // Added after a free Main: its empty Utility would fall back to something free, so it stays empty; nothing it fills costs.
  const after = await setup();
  await addProvider(after, ROUTER_SRC, { key: 'sk-r' });
  const more = /** @type {string[]} */ ([]);
  await addProvider(after, OPENAI_SRC, { key: 'sk-o', filled: more });
  const cfg2 = await readConfig(after.ws);
  assert.deepEqual(names(cfg2, 'main'), ['Small (free)']);
  assert.deepEqual(names(cfg2, 'utility'), ['Small (free)'], 'filled by the free router, not by a paid model');
  assert.ok(!more.includes('main') && !more.includes('utility'), more.join());
  // On a key marked free (Gemini's free tier), the recommended models cost nothing: Main is filled, and nothing is said to cost money.
  const gem = await setup();
  const paidWords = /** @type {Record<string, string>} */ ({});
  const gf = /** @type {string[]} */ ([]);
  const gemini = JSON.parse(await readFile(new URL('../../plugins-official/provider-gemini/annai-plugin.json', import.meta.url), 'utf8'));
  const GEMINI_SRC = /** @type {any} */ ({ plugin: 'provider-gemini', name: gemini.name, version: gemini.version, provider: gemini.provider });
  await addProvider(gem, GEMINI_SRC, { key: 'AIza-g', free: true, filled: gf, costs: paidWords });
  assert.deepEqual(names(await readConfig(gem.ws), 'main'), ['Gemini 3.8 Flash', 'Gemini 3.6 Flash', 'Gemini 3.5 Flash Lite']);
  assert.deepEqual(paidWords, {}, 'a free key: no model costs money');
  // On a paid key the same models cost money, and Main says so.
  const paid = await setup();
  const gp = /** @type {Record<string, string>} */ ({});
  await addProvider(paid, GEMINI_SRC, { key: 'AIza-p', costs: gp });
  assert.ok(gp.main, 'a paid Gemini key: Main costs money');
});

test('a local model in Main is free: a paid provider added after it leaves Utility and Quick decision empty (the verification)', async () => {
  const c = await setup();
  const LOCAL_SRC = /** @type {any} */ ({
    plugin: 'provider-llamacpp', name: 'llama.cpp', version: '1.0.0',
    provider: { baseUrl: 'http://localhost:8080', key: 'none', local: true, abilities: { chat: { kind: 'chat', type: 'chat-completions', models: [{ providerId: 'qwen', name: 'Local Qwen' }] } } },
  });
  const lid = await addProvider(c, LOCAL_SRC, { roles: null });
  let cfg = await readConfig(c.ws);
  const local = /** @type {any} */ (Object.values(cfg.models).find((m) => m.provider === lid));
  await saveRoles(c.ws, { ...cfg.roles, main: { models: [local.id], level: 'off' } });
  const filled = /** @type {string[]} */ ([]);
  await addProvider(c, OPENAI_SRC, { key: 'sk-o', filled });
  cfg = await readConfig(c.ws);
  assert.deepEqual(names(cfg, 'main'), ['Local Qwen']);
  assert.deepEqual(names(cfg, 'utility'), []);
  assert.deepEqual(names(cfg, 'decide'), []);
  assert.ok(!filled.includes('utility') && !filled.includes('decide'), filled.join());
});

test('two providers from one plugin: two keys, models named apart; removing one keeps the other whole (Review Focus 1)', async () => {
  const ctx = await setup();
  const a = await addProvider(ctx, OPENAI_SRC, { key: 'sk-a', name: 'OpenAI (work)' });
  const b = await addProvider(ctx, OPENAI_SRC, { key: 'sk-b', name: 'OpenAI (home)' });
  let cfg = await readConfig(ctx.ws);
  assert.ok(modelNames(cfg).includes('GPT-6 Luna (2)'), modelNames(cfg).join());
  assert.deepEqual([providerOf(cfg.providers[a]).name, providerOf(cfg.providers[b]).name], ['OpenAI (work)', 'OpenAI (home)']);
  assert.deepEqual(names(cfg, 'main'), ['GPT-6.1 Sol'], "the second fills no role the first has filled");
  assert.deepEqual(names(cfg, 'speech-out'), ['browser-voice', 'GPT-4o mini TTS (Marin)', 'GPT-4o mini TTS (Marin) (2)']);
  await removeProviderRecords(ctx.ws, a);
  cfg = await readConfig(ctx.ws);
  assert.equal(await getKey(ctx.store, b), 'sk-b');
  assert.equal(await getKey(ctx.store, a), null);
  assert.ok(Object.values(cfg.models).every((m) => m.provider === b));
  assert.equal(Object.values(cfg.models).length, 4);
  assert.deepEqual(names(cfg, 'speech-out'), ['browser-voice', 'GPT-4o mini TTS (Marin) (2)']);
});

test("a newer plugin version refreshes its providers: the user's renames, prices, deleted headers, switched-off abilities and address stay; new models arrive in no role; a new ability arrives off (Review Focus 2)", async () => {
  const ctx = await setup();
  const id = await addProvider(ctx, ROUTER_SRC, { key: 'sk-r', roles: 'free' });
  let cfg = await readConfig(ctx.ws);
  const rec = cfg.providers[id];
  const base = providerBase(rec);
  // The user's own changes: a name, an address, a header deleted, the voice switched off.
  await saveProvider(ctx.ws, { ...rec, user: { name: 'My router', ...diffLayer({ baseUrl: 'https://mine.test/v1', headers: { 'X-Title': 'annai' } }, base), abilities: { voice: { on: false } } } });
  const big = /** @type {any} */ (Object.values(cfg.models).find((m) => modelOf(m).providerId === 'big'));
  await saveModel(ctx.ws, { ...big, user: { name: 'Big one', prices: { input: 1, output: 5 } } });
  const paid = /** @type {any} */ (Object.values(cfg.models).find((m) => modelOf(m).providerId === 'paid-voice'));
  await removeModel(ctx.ws, paid.id);
  const roles = (await readConfig(ctx.ws)).roles;
  assert.equal(await syncProviders(ctx, [ROUTER_SRC]), 0, 'the same version changes nothing');
  const next = bumped(ROUTER_SRC, '1.1.0', (p) => {
    p.baseUrl = 'https://router.test/api/v2';
    p.abilities.chat.models.push({ providerId: 'new-one', name: 'New one', prices: { input: 1, output: 1 } });
    p.abilities.chat.models[0].contextWindow = 2000000;
    p.abilities.chat.models[0].prices = { input: 3, output: 12 };
    p.abilities.transcription = { kind: 'transcription', type: 'openai-transcription', models: [{ providerId: 'ears', name: 'Ears', prices: { perMinute: 0.001 } }] };
  });
  assert.equal(await syncProviders(ctx, [next, OPENAI_SRC]), 1);
  cfg = await readConfig(ctx.ws);
  const p = providerOf(cfg.providers[id]);
  assert.equal(p.name, 'My router');
  assert.equal(p.baseUrl, 'https://mine.test/v1');
  assert.deepEqual(p.headers, { 'X-Title': 'annai' });
  assert.equal(p.abilities.voice.on, false);
  assert.equal(p.abilities.transcription.on, false, 'a new ability arrives off');
  assert.deepEqual(cfg.providers[id].template?.added, ['transcription'], 'its page says it is new');
  assert.equal(cfg.providers[id].template?.version, '1.1.0');
  const mine = modelOf(cfg.models[big.id]);
  assert.deepEqual([mine.name, mine.prices, mine.contextWindow], ['Big one', { input: 1, output: 5 }, 2000000]);
  assert.ok(modelNames(cfg).includes('New one') && modelNames(cfg).includes('Ears'));
  assert.ok(!modelNames(cfg).includes('Paid voice'), "a model the user removed isn't added again");
  assert.deepEqual(cfg.roles, roles, 'new models join no role');
  assert.equal(await syncProviders(ctx, [next]), 0, 'once is enough');
});

test("a second provider of one plugin, added with no name of its own, is \"<plugin's name> (2)\", as its models are: two keys of one plugin don't look alike (words-next)", async () => {
  const ctx = await setup();
  const [a, b, c] = [await addProvider(ctx, ROUTER_SRC, { key: 'sk-a' }), await addProvider(ctx, ROUTER_SRC, { key: 'sk-b' }), await addProvider(ctx, ROUTER_SRC, { key: 'sk-c' })];
  let cfg = await readConfig(ctx.ws);
  assert.deepEqual([a, b, c].map((id) => providerOf(cfg.providers[id]).name), ['Router', 'Router (2)', 'Router (3)']);
  assert.equal(cfg.providers[a].user?.name, undefined, "the first follows the plugin's name, as before");
  const of = (/** @type {string} */ id) => Object.values(cfg.models).filter((m) => m.provider === id).map((m) => modelOf(m).name).sort();
  assert.deepEqual([of(b), of(c)], [['Big (2)', 'Free voice (2)', 'Paid voice (2)', 'Small (free) (2)'], ['Big (3)', 'Free voice (3)', 'Paid voice (3)', 'Small (free) (3)']]);
  // A name given is the user's, whatever is taken; the next one with none takes the first free number.
  const named = await addProvider(ctx, ROUTER_SRC, { key: 'sk-d', name: 'Router' });
  await removeProviderRecords(ctx.ws, b);
  const d = await addProvider(ctx, ROUTER_SRC, { key: 'sk-e' });
  cfg = await readConfig(ctx.ws);
  assert.equal(providerOf(cfg.providers[named]).name, 'Router');
  assert.equal(providerOf(cfg.providers[d]).name, 'Router (2)', 'the number a removed one freed');
});

test("a plugin update that renames its models (OpenAI's and Groq's speech models lose their provider's name) keeps every role's pick and the user's names, and takes a free name where another model has it (words-next)", async (t) => {
  // The phone added OpenAI twice under the version whose speech models carried "OpenAI: " in their names, and has a model of its own named as
  // one of them is now; the user renamed one voice.
  // The update walks the providers in the order of their ids ("pv-" and the time in ms, then random letters), so two made in one millisecond
  // could swap (the first took "(3)" in about half the runs of two made in the same one): each id a millisecond of its own, as on a phone.
  let tick = Date.now();
  t.mock.method(Date, 'now', () => ++tick);
  const old = bumped(OPENAI_SRC, '1.0.0', (p) => {
    p.abilities.transcription.models[0].name = 'OpenAI: GPT Transcribe';
    p.abilities.voice.models[0].name = 'OpenAI: GPT-4o mini TTS (Marin)';
  });
  const ctx = await setup();
  const a = await addProvider(ctx, old, { key: 'sk-a' });
  const b = await addProvider(ctx, old, { key: 'sk-b' });
  const r = await addProvider(ctx, ROUTER_SRC, { key: 'sk-r', roles: null });
  const mineId = await addModelById(ctx, r, 'chat', 'GPT Transcribe');
  let cfg = await readConfig(ctx.ws);
  const of = (/** @type {string} */ p, /** @type {string} */ ability) => /** @type {any} */ (Object.values(cfg.models).find((m) => m.provider === p && m.ability === ability));
  const [aIn, aOut, bIn, bOut] = [of(a, 'transcription'), of(a, 'voice'), of(b, 'transcription'), of(b, 'voice')];
  assert.deepEqual([aIn, aOut, bIn, bOut].map((m) => modelOf(m).name), ['OpenAI: GPT Transcribe', 'OpenAI: GPT-4o mini TTS (Marin)', 'OpenAI: GPT Transcribe (2)', 'OpenAI: GPT-4o mini TTS (Marin) (2)']);
  await saveModel(ctx.ws, { ...aOut, user: { ...aOut.user, name: 'Marin' } });
  const roles = (await readConfig(ctx.ws)).roles;
  assert.ok(roles['speech-in'].models.includes(aIn.id) && roles['speech-out'].models.includes(aOut.id));

  const next = bumped(OPENAI_SRC, '1.1.0', () => {});
  assert.equal(await syncProviders(ctx, [next, ROUTER_SRC]), 2);
  cfg = await readConfig(ctx.ws);
  const name = (/** @type {string} */ id) => modelOf(cfg.models[id]).name;
  assert.equal(name(aIn.id), 'GPT Transcribe (2)', 'the new name is taken by the model the user added: the first free one');
  assert.equal(name(bIn.id), 'GPT Transcribe (3)', "the second provider's \"(2)\" follows its new name");
  assert.equal(name(aOut.id), 'Marin', "a name the user gave stays");
  assert.equal(name(bOut.id), 'GPT-4o mini TTS (Marin)', 'the old "(2)" was annai\'s: the new name is free');
  assert.equal(name(mineId), 'GPT Transcribe', "the user's own model keeps its name");
  assert.deepEqual(cfg.roles, roles, 'every role keeps its picks: they are ids');
  const all = Object.values(cfg.models).map((m) => modelOf(m).name.toLowerCase());
  assert.equal(new Set(all).size, all.length, 'no two models are named alike');
  assert.equal(screenNames(cfg)('GPT Transcribe (2)'), 'OpenAI / GPT Transcribe (2)');
  assert.equal(screenNames(cfg)('GPT Transcribe'), 'Router / GPT Transcribe');
  // A line or a Trace entry written before keeps the old name, which no model has now: shown as it is.
  assert.equal(screenNames(cfg)('OpenAI: GPT Transcribe'), 'OpenAI: GPT Transcribe');
  assert.equal(await syncProviders(ctx, [next]), 0, 'once is enough');
});

test('Use the recommended models replaces the chat roles and puts speech models ahead of the stand-ins, on the tap only', async () => {
  const ctx = await setup();
  const id = await addProvider(ctx, ROUTER_SRC, { key: 'sk-r', roles: 'free' });
  let cfg = await readConfig(ctx.ws);
  assert.deepEqual(names(cfg, 'main'), ['Small (free)']);
  assert.deepEqual(names(cfg, 'speech-out'), ['browser-voice', 'Free voice', 'Paid voice'], "the free suggestion has no voice: the recommended one's go behind");
  await useSuggestion(ctx, id, ROUTER_SRC, 'recommended');
  cfg = await readConfig(ctx.ws);
  assert.deepEqual(names(cfg, 'main'), ['Big']);
  assert.deepEqual(names(cfg, 'speech-out'), ['Free voice', 'Paid voice', 'browser-voice']);
});

test("adding keeps the user's own speech lists: models join at their end, and a list the user emptied stays empty", async () => {
  const ctx = await setup();
  await saveRoles(ctx.ws, { 'speech-in': { models: ['dictation'], level: 'off' }, 'speech-out': { models: [], level: 'off' } });
  await addProvider(ctx, OPENAI_SRC, { key: 'sk-o' });
  const cfg = await readConfig(ctx.ws);
  assert.deepEqual(names(cfg, 'speech-in'), ['dictation', 'GPT Transcribe']);
  assert.deepEqual(names(cfg, 'speech-out'), []);
});

/** The router after a provider ended its voices: its update takes the voice ability, and the suggestion of one, out of the description. */
const VOICELESS = bumped(ROUTER_SRC, '1.1.0', (p) => { delete p.abilities.voice; delete p.roles.recommended['speech-out']; });
/** A phone with the router added: its voices, Speech out as annai reads it, and a save of it. */
async function withVoices() {
  const ctx = await setup();
  const id = await addProvider(ctx, ROUTER_SRC, { key: 'sk-r' });
  const voices = Object.values((await readConfig(ctx.ws)).models).filter((m) => m.ability === 'voice').map((m) => m.id);
  const out = async () => (await readConfig(ctx.ws)).roles['speech-out'].models;
  const list = async (/** @type {string[]} */ models) => saveRoles(ctx.ws, { ...(await readConfig(ctx.ws)).roles, 'speech-out': { models, level: 'off' } });
  return { ...ctx, id, voices, out, list };
}

test("an update takes a provider's voices away: a Speech out that held only them reads as one never saved, so she speaks with the browser voice, and a voice added later joins it", async () => {
  const p = await withVoices();
  await p.list(p.voices);
  assert.equal(await syncProviders(p, [VOICELESS]), 1);
  assert.deepEqual(await p.out(), ['browser-voice']);
  const more = await addProvider(p, OPENAI_SRC, { key: 'sk-o' });
  const cfg = await readConfig(p.ws);
  assert.deepEqual(cfg.roles['speech-out'].models.map((id) => cfg.models[id]?.provider ?? id), ['browser-voice', more]);
});

test("an update takes a provider's voices away: a Speech out the traveller emptied stays empty", async () => {
  const p = await withVoices();
  await p.list([]);
  assert.equal(await syncProviders(p, [VOICELESS]), 1);
  assert.deepEqual(await p.out(), []);
});

test("a voice switched off for now is not gone: Speech out stays as it was saved", async () => {
  const p = await withVoices();
  await p.list(p.voices);
  const rec = (await readConfig(p.ws)).providers[p.id];
  await saveProvider(p.ws, { ...rec, user: { ...rec.user, abilities: { voice: { on: false } } } });
  assert.deepEqual(await p.out(), p.voices);
});

test("a model added by id or from a list starts with its ability's modelDefaults: an Anthropic model takes both cache lifetimes, so it gets the hour", async () => {
  const ctx = await setup();
  const claude = await addProvider(ctx, ANTHROPIC_SRC, { key: 'sk-ant' });
  const other = await addProvider(ctx, ROUTER_SRC, { roles: null });
  const model = async (/** @type {string} */ id) => modelOf((await readConfig(ctx.ws)).models[id]);
  const haiku = await addModelById(ctx, claude, 'chat', 'claude-haiku-6');
  assert.deepEqual((await model(haiku)).cacheTtls, ['5m', '1h']);
  assert.equal(ttlFor(await model(haiku), '1h'), '1h');
  assert.deepEqual((await model(haiku)).providerTools.map((t) => t.id), ['anthropic-web-search']);
  const listed = await addListedModel(ctx, claude, 'chat', { providerId: 'claude-sonnet-6', name: 'Claude Sonnet 6', contextWindow: 1000 });
  assert.deepEqual([(await model(listed)).cacheTtls, (await model(listed)).contextWindow], [['5m', '1h'], 1000]);
  assert.equal((await readConfig(ctx.ws)).models[listed].template?.id, 'list/claude-sonnet-6');
  assert.deepEqual((await model(await addModelById(ctx, other, 'chat', 'some/model'))).cacheTtls, []);
  const twice = await addListedModel(ctx, other, 'chat', { providerId: 'x/big', name: 'Big' });
  assert.equal((await model(twice)).name, 'Big (2)', 'a listed model gets a name of its own');
  await assert.rejects(addModelById(ctx, claude, 'voice', 'x'), /ability/);
});

test("a model added to a provider that was removed meanwhile is refused with the words for that, whichever add it was (model-names-next)", async () => {
  const ctx = await setup();
  const id = await addProvider(ctx, OPENAI_SRC, { key: 'sk-o' });
  await removeProviderRecords(ctx.ws, id);
  const gone = (/** @type {any} */ e) => e.shown === 'That provider no longer exists.' && e.message === 'That provider no longer exists.' && !e.held;
  await assert.rejects(addModelById(ctx, id, 'chat', 'x'), gone);
  await assert.rejects(addListedModel(ctx, id, 'chat', { providerId: 'x', name: 'X' }), gone);
});

test("an ability has one model for each provider model id: an add of one it has is refused with words, from a list or by id, whichever came first; another ability may have it (form-keep-next touch 2)", async () => {
  const ctx = await setup();
  const id = await addProvider(ctx, ROUTER_SRC, { key: 'sk-r', roles: null });
  const count = async () => Object.keys((await readConfig(ctx.ws)).models).length;
  const refused = (/** @type {string} */ providerId) => (/** @type {any} */ e) => e.shown === `"${providerId}" is already added here.` && e.message === e.shown && e.held === true; // `held`: the provider page's list says "Already added" for this refusal only
  await addModelById(ctx, id, 'chat', 'x/one');
  const before = await count();
  // A list drawn before the add by id offers it again.
  await assert.rejects(addListedModel(ctx, id, 'chat', { providerId: 'x/one', name: 'One' }), refused('x/one'));
  // A model a list added under its own name is added by id: the names differ, the ids do not.
  await addListedModel(ctx, id, 'chat', { providerId: 'x/two', name: 'Two' });
  await assert.rejects(addModelById(ctx, id, 'chat', 'x/two'), refused('x/two'));
  // The description's own models count too.
  await assert.rejects(addListedModel(ctx, id, 'chat', { providerId: 'big', name: 'Big again' }), refused('big'));
  assert.equal(await count(), before + 1, 'only the model from the list was added');
  // Another ability of the provider may have the same id.
  assert.ok(await addListedModel(ctx, id, 'voice', { providerId: 'x/one', name: 'One voice' }));
  // A refused add leaves the lock free: the next add saves.
  assert.ok(await addModelById(ctx, id, 'chat', 'x/three'));
});

test("one rule, the provider model id: an add by an id whose name another model has takes a free name, as the list's add does; the name refuses nothing (models-next, shape c)", async () => {
  const ctx = await setup();
  const id = await addProvider(ctx, ROUTER_SRC, { key: 'sk-r', roles: null });
  const other = await addProvider(ctx, OPENAI_SRC, { key: 'sk-o', roles: null });
  const name = async (/** @type {string} */ m) => modelOf((await readConfig(ctx.ws)).models[m]).name;
  // A model renamed "x/two" on its page, then x/two by id: "already used by another model" on main.
  const renamed = await addModelById(ctx, id, 'chat', 'x/one');
  await updateModel(ctx.ws, renamed, (r) => ({ ...r, user: { ...r.user, name: 'x/two' } }));
  const two = await addModelById(ctx, id, 'chat', 'x/two');
  assert.equal(await name(two), 'x/two (2)');
  assert.equal(await name(renamed), 'x/two', 'the renamed model keeps its name');
  // A listed model's name, and the name of another provider's model (in any case), as the list's add takes them.
  await addListedModel(ctx, id, 'chat', { providerId: 'x/four', name: 'Four' });
  assert.equal(await name(await addModelById(ctx, id, 'chat', 'four')), 'four (2)');
  assert.equal(await name(await addModelById(ctx, other, 'chat', 'Big')), 'Big (2)', "Router's Big has the name");
  assert.equal(await name(await addListedModel(ctx, other, 'chat', { providerId: 'x/four', name: 'Four' })), 'Four (3)', '"four (2)" is the one added by id');
  // The id still refuses: one model for each provider model id on an ability.
  await assert.rejects(addModelById(ctx, id, 'chat', 'x/two'), (/** @type {any} */ e) => e.held === true);
  const all = Object.values((await readConfig(ctx.ws)).models).map((m) => modelOf(m).name.toLowerCase());
  assert.equal(new Set(all).size, all.length, 'names stay unique');
});

test("a plugin update that describes a model the traveller already added makes no second one: theirs stays as it is, by id or from the list; a removed model stays removed, a renamed one keeps its name, and another ability still gets it (models-next, shape a)", async () => {
  const ctx = await setup();
  const id = await addProvider(ctx, ROUTER_SRC, { key: 'sk-r', roles: null });
  const byId = await addModelById(ctx, id, 'chat', 'x/new');
  const listed = await addListedModel(ctx, id, 'chat', { providerId: 'y/new', name: 'Y new', contextWindow: 1000 });
  const voiced = await addModelById(ctx, id, 'voice', 'z/new');
  let cfg = await readConfig(ctx.ws);
  const big = /** @type {any} */ (Object.values(cfg.models).find((m) => modelOf(m).providerId === 'big'));
  await saveModel(ctx.ws, { ...big, user: { name: 'Big one' } });
  await updateModel(ctx.ws, listed, (r) => ({ ...r, user: { ...r.user, name: 'Mine' } }));
  const paid = /** @type {any} */ (Object.values(cfg.models).find((m) => modelOf(m).providerId === 'paid-voice'));
  await removeModel(ctx.ws, paid.id);
  const next = bumped(ROUTER_SRC, '1.1.0', (p) => {
    p.abilities.chat.models.push({ providerId: 'x/new', name: 'X new', contextWindow: 2000 }, { providerId: 'y/new', name: 'Y new', contextWindow: 3000 }, { providerId: 'z/new', name: 'Z new' });
  });
  assert.equal(await syncProviders(ctx, [next]), 1);
  cfg = await readConfig(ctx.ws);
  const of = (/** @type {string} */ ability, /** @type {string} */ providerId) => Object.values(cfg.models).filter((m) => m.provider === id && m.ability === ability && modelOf(m).providerId === providerId);
  assert.deepEqual(of('chat', 'x/new').map((m) => m.id), [byId], 'one x/new: the one added by id ("x/new" and "X new" on main)');
  assert.deepEqual(of('chat', 'y/new').map((m) => m.id), [listed], 'one y/new: the one added from the list ("Y new (2)" too on main)');
  // Theirs keeps its own layer: the description's name and window don't reach it.
  assert.deepEqual([modelOf(cfg.models[byId]).name, modelOf(cfg.models[byId]).contextWindow], ['x/new', null]);
  assert.deepEqual([modelOf(cfg.models[listed]).name, modelOf(cfg.models[listed]).contextWindow], ['Mine', 1000], 'a renamed model keeps its name through a sync');
  assert.equal(modelOf(cfg.models[big.id]).name, 'Big one');
  // z/new is the traveller's on voice, not on chat: chat gets the description's.
  assert.deepEqual([of('voice', 'z/new').map((m) => m.id), of('chat', 'z/new').map((m) => modelOf(m).name)], [[voiced], ['Z new']]);
  assert.equal(of('voice', 'paid-voice').length, 0, "a model the user removed isn't added again");
  // A later update with no change for them adds nothing either, even once the traveller's x/new is removed.
  await removeModel(ctx.ws, byId);
  assert.equal(await syncProviders(ctx, [bumped(next, '1.2.0', () => {})]), 1);
  cfg = await readConfig(ctx.ws);
  assert.deepEqual([of('chat', 'x/new').length, of('chat', 'y/new').length], [0, 1], 'skipped as a removed model is');
  const all = Object.values(cfg.models).map((m) => modelOf(m).name.toLowerCase());
  assert.equal(new Set(all).size, all.length);
});

test("a default new to an ability's modelDefaults reaches the models added from its list or by id before it, unless the user set that field (phone-fixes-1 item 2: Claude read only text)", async () => {
  const ctx = await setup();
  const claude = await addProvider(ctx, ANTHROPIC_SRC, { key: 'sk-ant' });
  const model = async (/** @type {string} */ id) => modelOf((await readConfig(ctx.ws)).models[id]);
  const listed = await addListedModel(ctx, claude, 'chat', { providerId: 'claude-sonnet-6', name: 'Claude Sonnet 6', contextWindow: 1000 });
  const byId = await addModelById(ctx, claude, 'chat', 'claude-haiku-6');
  const mine = await addListedModel(ctx, claude, 'chat', { providerId: 'claude-opus-6', name: 'Claude Opus 6' });
  const rec = (await readConfig(ctx.ws)).models[mine];
  await saveModel(ctx.ws, { ...rec, user: { input: ['text'] } });
  assert.deepEqual((await model(listed)).input, ['text'], 'before: text only');
  const next = bumped(ANTHROPIC_SRC, '1.1.0', (p) => { p.abilities.chat.modelDefaults.input = ['text', 'image', 'pdf']; p.abilities.chat.modelDefaults.cacheTtls = ['5m']; });
  assert.equal(await syncProviders(ctx, [next]), 1);
  assert.deepEqual((await model(listed)).input, ['text', 'image', 'pdf']);
  assert.deepEqual((await model(byId)).input, ['text', 'image', 'pdf']);
  assert.deepEqual((await model(mine)).input, ['text'], "the user's own choice stays");
  assert.deepEqual([(await model(listed)).cacheTtls, (await model(listed)).contextWindow], [['5m', '1h'], 1000], 'a default the model had already stays as it started');
});

test('Custom provider: abilities start off; an ability added on with its own address keeps it', async () => {
  const ctx = await setup();
  const id = await addProvider(ctx, ANOTHER_SRC, { name: 'maiGo', baseUrl: 'https://router.example/v1', key: 'sk-m', abilities: { 'chat-completions': { on: true }, voice: { on: true, baseUrl: 'https://voice.example/v1' } } });
  const p = providerOf((await readConfig(ctx.ws)).providers[id]);
  assert.equal(p.name, 'maiGo');
  assert.deepEqual(Object.fromEntries(Object.values(p.abilities).map((a) => [a.id, [a.on, a.baseUrl]])), {
    'chat-completions': [true, 'https://router.example/v1'], messages: [false, 'https://router.example/v1'], voice: [true, 'https://voice.example/v1'],
  });
  const second = await addProvider(ctx, ANOTHER_SRC, {});
  const plain = providerOf((await readConfig(ctx.ws)).providers[second]);
  assert.ok(Object.values(plain.abilities).every((a) => !a.on));
  assert.equal(plain.name, 'Custom provider');
});

test('speech lists: a transcription model after "Send audio", a voice ahead of the browser voice; behind puts them last; a stand-in added back goes last', () => {
  assert.deepEqual(withSpeech(['send-audio', 'dictation'], ['m1'], 'speech-in'), ['send-audio', 'm1', 'dictation']);
  assert.deepEqual(withSpeech(['browser-voice'], ['v1', 'v1'], 'speech-out'), ['v1', 'browser-voice']);
  assert.deepEqual(speechBehind(['send-audio', 'dictation'], ['m1', 'dictation']), ['send-audio', 'dictation', 'm1']);
  assert.deepEqual(speechBehind([], ['m1']), []);
  assert.deepEqual(speechAdd(['dictation', 'm1'], 'dictation', 'speech-in'), ['m1', 'dictation']);
});

/** A data-only provider plugin with models: chat through type-a (on), chat through type-b (off), a voice through type-v. @param {string} [version] @param {any} [more] */
const PX = (version = '1.0.0', more = {}) => ({
  'annai-plugin.json': JSON.stringify({
    id: 'provider-x', name: 'X', version, api: 1, requires: [{ id: 'proto-a', version: '^0' }, { id: 'proto-v', version: '^0' }],
    provider: {
      baseUrl: 'https://x.example/v1', key: 'required',
      abilities: {
        chat: { kind: 'chat', type: 'type-a', models: [{ providerId: 'x-1', name: 'X one' }] },
        extra: { kind: 'chat', type: 'type-b', on: false, models: [{ providerId: 'x-2', name: 'X two' }] },
        voice: { kind: 'voice', type: 'type-v', baseUrl: 'https://voice.x.example/v1', models: [{ providerId: 'v-1', name: 'X voice' }] },
        ...more,
      },
      roles: { recommended: { main: ['x-1'], 'speech-out': ['v-1'] } },
    },
  }),
});
/** Another provider plugin: chat through type-c. */
const PY = {
  'annai-plugin.json': JSON.stringify({ id: 'provider-y', name: 'Y', version: '1.0.0', api: 1, requires: [{ id: 'proto-c', version: '^0' }],
    provider: { baseUrl: 'https://y.example/v1', key: 'optional', abilities: { chat: { kind: 'chat', type: 'type-c', models: [{ providerId: 'y-1', name: 'Y one' }] } } } }),
};
const PLUGINS = () => ({
  'proto-a': PROTO('proto-a', 'type-a', '0.3.0', { list: true }), 'proto-b': PROTO('proto-b', 'type-b', '0.2.0'), 'proto-c': PROTO('proto-c', 'type-c', '0.1.0'),
  'proto-v': PROTO('proto-v', 'type-v', '0.1.0', { speech: 'out' }), 'provider-x': PX(), 'provider-y': PY,
});
/** The model service on a host with a stand-in catalog. @param {{ probe?: (url: string) => Promise<boolean>, fetch?: any, whyNoPlugins?: () => string | undefined }} [o] */
async function serviceKit(o = {}) {
  const k = await hostKit();
  const s = await site(PLUGINS());
  /** @type {string[]} */
  const reached = [];
  const get = async (/** @type {any} */ url, /** @type {any} */ init) => {
    if (String(url).startsWith('https://')) {
      reached.push(`${url} ${JSON.stringify(init?.headers ?? {})}`);
      if (o.fetch) return o.fetch(url, init);
      return new Response(JSON.stringify({ data: [{ id: 'listed-1' }] }));
    }
    return s.fetch(url);
  };
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: get, probe: o.probe, whyNoPlugins: o.whyNoPlugins });
  return { ...k, s, llm, reached };
}
const HI = /** @type {any} */ ({ messages: [{ role: 'user', parts: [{ type: 'text', text: 'Hi' }] }] });

test('the service adds a provider from a catalog plugin with what it requires, and a role call goes through its ability', async () => {
  const k = await serviceKit();
  const id = await k.llm.addProvider('provider-x', { key: 'sk-x-1234567890' });
  await k.llm.useSuggestion(id, 'recommended'); // adding fills no chat role with a model that costs money
  assert.deepEqual(Object.keys(await k.host.installed()).sort(), ['proto-a', 'proto-v', 'provider-x'], 'proto-b: its ability starts off, and nothing requires it');
  assert.deepEqual(k.llm.providers().map((p) => [p.plugin, p.name, p.version]), [['provider-x', 'X', '1.0.0']]);
  const r = await k.llm.call({ request: HI });
  assert.equal(r.reply.text, 'hi from chat');
  assert.equal(r.answeredBy, 'X one');
  const [req] = await k.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS, { types: ['net.request'] }));
  assert.equal(req.data.endpoint, 'X', "the trace's endpoint is the provider's name");
  assert.equal(await k.llm.keyFor(id), 'sk-x-1234567890');
  const voice = /** @type {any} */ (Object.values((await k.llm.config()).models).find((m) => m.ability === 'voice'));
  const clip = await k.llm.synthesize({ modelId: voice.id, text: 'Hello.' });
  assert.equal(clip.clip?.mediaType, 'audio/mpeg');
  assert.ok(k.reached.some((x) => x.startsWith('https://voice.x.example/v1/audio/speech')), "the voice goes to its ability's own address");
});

test("the free-tier switch is the provider's, kept in the user's layer: on, every one of its calls costs nothing; off, the switch is gone from the file", async () => {
  const k = await serviceKit();
  const id = await k.llm.addProvider('provider-x', { key: 'sk-x-1234567890' });
  await k.llm.useSuggestion(id, 'recommended');
  await k.llm.setFree(id, true);
  const rec = (await k.llm.config()).providers[id];
  assert.equal(rec.user.free, true);
  const r = await k.llm.call({ request: HI });
  assert.equal(r.cost, 0);
  await k.llm.setFree(id, false);
  assert.equal('free' in (await k.llm.config()).providers[id].user, false);
});

test("on a page plugins can't load on (no service worker took it, spec §5.3), a missing protocol is said in those words, in a turn's card and a voice's error", async () => {
  const words = "annai needs a reload: it opened without its offline service, so its plugins can't start.";
  let held = false;
  const k = await serviceKit({ whyNoPlugins: () => (held ? words : undefined) });
  await k.llm.addProvider('provider-x', { key: 'sk-x' });
  await k.llm.addProvider('provider-y', {});
  const cfg = await k.llm.config();
  await saveRoles(k.ws, { ...cfg.roles, main: { models: Object.values(cfg.models).filter((m) => m.ability === 'chat').map((m) => m.id), level: 'off' } });
  await k.host.uninstall('proto-a');
  await k.host.uninstall('proto-v');
  const voice = /** @type {any} */ (Object.values(cfg.models).find((m) => m.ability === 'voice'));
  await assert.rejects(k.llm.synthesize({ modelId: voice.id, text: 'Hello.' }), (/** @type {any} */ e) => e.kind === 'type-missing' && /Settings → Models/.test(e.message));
  held = true;
  const r = await k.llm.call({ request: HI });
  assert.deepEqual(r.attempts.map((a) => [a.outcome, a.error, a.said]), [['type-missing', words, { code: 'held' }], ['ok', undefined, undefined]]);
  await assert.rejects(k.llm.synthesize({ modelId: voice.id, text: 'Hello.' }), (/** @type {any} */ e) => e.kind === 'type-missing' && e.message === words && e.said?.code === 'held' && e.shown === words);
});

test('a call never installs a protocol plugin: a model whose type is missing is skipped as type-missing, and the next one answers (anti-goal 1)', async () => {
  const k = await serviceKit();
  await k.llm.addProvider('provider-x', { key: 'sk-x' });
  await k.llm.addProvider('provider-y', {});
  const cfg = await k.llm.config();
  await saveRoles(k.ws, { ...cfg.roles, main: { models: Object.values(cfg.models).filter((m) => m.ability === 'chat').map((m) => m.id), level: 'off' } });
  await k.host.uninstall('proto-a');
  k.s.asked.length = 0;
  const r = await k.llm.call({ request: HI });
  assert.deepEqual(r.attempts.map((a) => a.outcome), ['type-missing', 'ok']);
  assert.equal(r.reply.text, 'hi from chat');
  assert.equal(k.s.asked.filter((p) => p.startsWith('/plugins-official/') || p === '/catalog/plugins.json').length, 0);
  // A voice whose type is missing isn't installed by speaking either.
  await k.host.uninstall('proto-v');
  const voice = /** @type {any} */ (Object.values(cfg.models).find((m) => m.ability === 'voice'));
  await assert.rejects(k.llm.synthesize({ modelId: voice.id, text: 'Hello.' }), (/** @type {any} */ e) => e.kind === 'type-missing' && /Settings → Models/.test(e.message));
  assert.equal(k.s.asked.length, 0);
  // Setting up may install: Test fetches what the model needs, and its code (the same bytes) runs again at once.
  await k.llm.test(Object.values(cfg.models).find((m) => modelOf(m).providerId === 'x-1')?.id ?? '');
  assert.ok(k.s.asked.includes('/plugins-official/proto-a/index.js'));
  assert.ok(k.host.active.has('proto-a'));
});

test("removing the last provider of a plugin removes the plugin and the protocol plugins nothing else needs, the plugin logged as the user's Remove and the protocols as annai's own take-out; removing one of two keeps both", async () => {
  const k = await serviceKit();
  const a = await k.llm.addProvider('provider-x', { key: 'sk-a' });
  const b = await k.llm.addProvider('provider-x', { key: 'sk-b', name: 'X (home)' });
  await k.llm.addProvider('provider-y', {});
  assert.deepEqual(await k.llm.removalOf(a), { plugin: null, protocols: [] }, 'what Remove would take, said before it is tapped');
  assert.deepEqual(await k.llm.removeProvider(a), { plugin: null, protocols: [] });
  assert.deepEqual(await k.llm.removalOf(b), { plugin: 'provider-x', protocols: ['proto-a', 'proto-v'] });
  assert.ok((await k.host.installed())['provider-x']);
  assert.equal(await k.llm.keyFor(a), null);
  assert.equal(await k.llm.keyFor(b), 'sk-b');
  assert.deepEqual(await k.llm.removeProvider(b), { plugin: 'provider-x', protocols: ['proto-a', 'proto-v'] });
  assert.deepEqual(Object.keys(await k.host.installed()).sort(), ['proto-c', 'provider-y']);
  assert.deepEqual(Object.keys((await k.llm.config()).providers).length, 1);
  // The user's Remove takes the plugin out as theirs; the protocols nothing needs any more go as annai's own take-out, which main logged as the user's too (plugin-outcome-next, round 1).
  assert.deepEqual((await k.log()).filter((e) => e.type === 'plugin.remove').map((e) => [e.data.plugin, e.actor]), [['provider-x', 'user'], ['proto-a', 'system'], ['proto-v', 'system']]);
});

test("turning an ability on installs its official protocol plugin; offline, a protocol annai doesn't ship reads as one it doesn't know, and the ability stays off", async () => {
  const k = await serviceKit();
  const id = await k.llm.addProvider('provider-x', { key: 'sk-x' });
  k.s.offline = true;
  // type-b is this fixture's, not a name annai ships (official-names.js, written from the catalog), so offline it reads as a type annai
  // doesn't know, as a third party's would; annai's own names asking for the connection offline is pinned in llm-plugins.test.js.
  await assert.rejects(k.llm.setAbility(id, 'extra', true), /isn't an endpoint type annai knows\. Install a plugin that provides it/);
  assert.equal(providerOf((await k.llm.config()).providers[id]).abilities.extra.on, false);
  k.s.offline = false;
  await k.llm.setAbility(id, 'extra', true);
  assert.ok((await k.host.installed())['proto-b']);
  assert.equal(providerOf((await k.llm.config()).providers[id]).abilities.extra.on, true);
  await k.llm.setAbility(id, 'extra', false);
  assert.deepEqual((await k.llm.config()).providers[id].user.abilities?.extra ?? {}, {}, 'back as the description has it: no layer of its own');
  // Security review: a protocol the user switched off isn't switched on by turning an ability on.
  await k.llm.setAbility(id, 'extra', true);
  await k.host.setEnabled('proto-b', false);
  await k.llm.setAbility(id, 'extra', false);
  await assert.rejects(k.llm.setAbility(id, 'extra', true), /which is turned off, isn't switched on by (adding it|this)/);
  assert.equal((await k.host.installed())['proto-b'].enabled, false);
});

test('a started data-only provider plugin registers its description, and a newer version refreshes the providers made from it', async () => {
  const k = await serviceKit();
  const id = await k.llm.addProvider('provider-x', { key: 'sk-x' });
  await k.host.install(new Map(Object.entries(PX('1.1.0', { ears: { kind: 'transcription', type: 'type-v', models: [{ providerId: 'e-1', name: 'X ears' }] } })).map(([n, t]) => [n, new TextEncoder().encode(t)])), { source: 'official' });
  await k.host.start('provider-x');
  assert.equal(k.llm.providers()[0].version, '1.1.0');
  assert.equal(await k.llm.syncProviders(), 1);
  const cfg = await k.llm.config();
  assert.equal(providerOf(cfg.providers[id]).abilities.ears.on, false, 'new in the update: off');
  assert.ok(Object.values(cfg.models).some((m) => modelOf(m).name === 'X ears'));
});

/**
 * Watches a workspace for the first thing a sync does, and what every name-taker does before it works out a name: listing the providers
 * (readConfig), and lets the work in memory that can run, run. All of it is promises (no timer and no I/O in the memory store or the
 * Workspace), so one turn of the event loop ends only once every chain has come to a wait, however slow the host: a name-taker that is
 * not held back by the one before it has read by then, and one that is has not (a fixed wait was a guess at how long that takes). The
 * test after the helper checks that premise.
 * @param {import('../../src/core/workspace.js').Workspace} ws
 */
function watchReads(ws) {
  let reads = 0;
  /** @type {any} */
  const watched = ws;
  const list = ws.list.bind(ws);
  watched.list = (/** @type {any[]} */ ...a) => {
    if (a[1] === '/llm/providers/') reads++;
    return /** @type {any} */ (list)(...a);
  };
  return { reads: () => reads, settle: () => new Promise((done) => setImmediate(done)) };
}

test("a sync that nothing holds has read within one turn of the event loop: what the lock tests wait on", async () => {
  const k = await serviceKit();
  await k.llm.addProvider('provider-x', { key: 'sk-x' });
  await k.llm.syncProviders(); // after the start-up sync and the add: the line is empty
  const watch = watchReads(k.ws);
  const syncing = k.llm.syncProviders();
  await watch.settle();
  assert.ok(watch.reads() > 0, 'a sync with nothing in its way had not read after one turn: the lock tests would no longer catch a lock that lets it through');
  await syncing;
});

test("an add and a sync that run together never give one free name to two models: the sync waits its turn behind the add (words-next)", async () => {
  const k = await serviceKit();
  await k.llm.addProvider('provider-x', { key: 'sk-x' });
  // provider-x 1.1.0 renames its chat model to the name provider-y's has.
  const next = PX('1.1.0', { chat: { kind: 'chat', type: 'type-a', models: [{ providerId: 'x-1', name: 'Y one' }] } });
  await k.host.install(new Map(Object.entries(next).map(([n, t]) => [n, new TextEncoder().encode(t)])), { source: 'official' });
  await k.host.start('provider-x');
  // provider-y's add is held where it has read the names taken and is about to write its models.
  const write = k.ws.writeAcross.bind(k.ws);
  /** @type {() => void} */
  let release = () => {};
  /** @type {() => void} */
  let reached = () => {};
  const held = new Promise((resolve) => { reached = () => resolve(undefined); });
  let first = true;
  k.ws.writeAcross = async (changes, o) => {
    if (first && changes.some((c) => c.path.startsWith('/llm/providers/'))) {
      first = false;
      reached();
      await new Promise((go) => { release = () => go(undefined); });
    }
    return write(changes, o);
  };
  const adding = k.llm.addProvider('provider-y', { key: 'sk-y' });
  await held;
  const watch = watchReads(k.ws);
  const syncing = k.llm.syncProviders();
  await watch.settle();
  assert.equal(watch.reads(), 0, 'the sync read the names while the add, which was about to write its models, still held its turn');
  release();
  await Promise.all([adding, syncing]);
  const cfg = await readConfig(k.ws);
  const chat = (/** @type {string} */ plugin) => Object.values(cfg.models).filter((m) => cfg.providers[m.provider].plugin === plugin && m.ability === 'chat').map((m) => modelOf(m).name);
  assert.deepEqual([chat('provider-y'), chat('provider-x')], [['Y one'], ['Y one (2)']], 'the add came first, the sync after it took the next free name');
  const all = Object.values(cfg.models).map((m) => modelOf(m).name.toLowerCase());
  assert.equal(new Set(all).size, all.length, 'no two models are named alike');
});

test("the Models screen's adds (a model from a list, a model by its id) and a sync that run together never give one name to two models: the sync waits its turn behind the add (words-next)", async () => {
  const adds = /** @type {[string, (k: any, yId: string) => Promise<string>][]} */ ([
    ['by id', (k, yId) => k.llm.addModelById(yId, 'chat', 'Z two')],
    ['from a list', (k, yId) => k.llm.addListedModel(yId, 'chat', { providerId: 'z-new', name: 'Z two' })],
  ]);
  for (const [how, add] of adds) {
    const k = await serviceKit();
    await k.llm.addProvider('provider-x', { key: 'sk-x' });
    const yId = await k.llm.addProvider('provider-y', {});
    // provider-x 1.1.0 renames its chat model to the name the add is about to take.
    const next = PX('1.1.0', { chat: { kind: 'chat', type: 'type-a', models: [{ providerId: 'x-1', name: 'Z two' }] } });
    await k.host.install(new Map(Object.entries(next).map(([n, t]) => [n, new TextEncoder().encode(t)])), { source: 'official' });
    await k.host.start('provider-x');
    // The add is held where it has read the names taken and is about to write its model.
    const write = k.ws.write.bind(k.ws);
    /** @type {() => void} */
    let release = () => {};
    /** @type {() => void} */
    let reached = () => {};
    const held = new Promise((resolve) => { reached = () => resolve(undefined); });
    let first = true;
    k.ws.write = async (scope, path, ...rest) => {
      if (first && String(path).startsWith('/llm/models/')) {
        first = false;
        reached();
        await new Promise((go) => { release = () => go(undefined); });
      }
      return write(scope, path, ...rest);
    };
    const adding = add(k, yId);
    await held;
    const watch = watchReads(k.ws);
    const syncing = k.llm.syncProviders();
    await watch.settle();
    assert.equal(watch.reads(), 0, `${how}: the sync read the names while the add, which was about to write its model, still held its turn`);
    release();
    await Promise.all([adding, syncing]);
    const cfg = await readConfig(k.ws);
    const chat = (/** @type {string} */ plugin) => Object.values(cfg.models).filter((m) => cfg.providers[m.provider].plugin === plugin && m.ability === 'chat').map((m) => modelOf(m).name).sort();
    assert.deepEqual([chat('provider-y'), chat('provider-x')], [['Y one', 'Z two'], ['Z two (2)']], `${how}: the add came first, the sync after it took the next free name`);
    const all = Object.values(cfg.models).map((m) => modelOf(m).name.toLowerCase());
    assert.equal(new Set(all).size, all.length, `${how}: no two models are named alike`);
  }
});

/**
 * provider-y's Add, held at its first download (a connection gone dead): reached once it is held, go to let it on.
 * @param {any} k the service kit
 */
function holdDownload(k) {
  const fetch = k.s.fetch;
  /** @type {() => void} */
  let go = () => {};
  /** @type {() => void} */
  let reach = () => {};
  const reached = new Promise((resolve) => { reach = () => resolve(undefined); });
  const letOn = new Promise((resolve) => { go = () => resolve(undefined); });
  let first = true;
  k.s.fetch = async (/** @type {any} */ url) => {
    if (first && new URL(String(url), 'http://annai.test').pathname.startsWith('/plugins-official/provider-y/')) {
      first = false;
      reach();
      await letOn;
    }
    return fetch(url);
  };
  return { adding: k.llm.addProvider('provider-y', {}), reached, go };
}
/**
 * Whether work ends within 5 s. All of it is in memory, a few ms; 5 s leaves room for a loaded host, and work waiting behind a held
 * download never ends while it is held. @param {Promise<unknown>} work @returns {Promise<boolean>}
 */
async function endsSoon(work) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(false), 5000); });
  try {
    return await Promise.race([work.then(() => true), late]);
  } finally {
    clearTimeout(timer);
  }
}

test("a sync runs at once while a provider's Add waits on a download: the install line is for installs (model-names-next, P1)", async () => {
  const k = await serviceKit();
  await k.llm.addProvider('provider-x', { key: 'sk-x' });
  const next = PX('1.1.0', { chat: { kind: 'chat', type: 'type-a', models: [{ providerId: 'x-1', name: 'X first' }] } });
  await k.host.install(new Map(Object.entries(next).map(([n, t]) => [n, new TextEncoder().encode(t)])), { source: 'official' });
  await k.host.start('provider-x');
  const held = holdDownload(k);
  await held.reached;
  assert.ok(await endsSoon(k.llm.syncProviders()), 'the sync ended while the download was held');
  assert.ok(modelNames(await readConfig(k.ws)).includes('X first'), 'and it brought the update in');
  held.go();
  await held.adding;
});

test("the Models screen's adds run at once while a provider's Add waits on a download (model-names-next, P2)", async () => {
  const k = await serviceKit();
  const xId = await k.llm.addProvider('provider-x', { key: 'sk-x' });
  const held = holdDownload(k);
  await held.reached;
  const adds = Promise.all([k.llm.addListedModel(xId, 'chat', { providerId: 'z-new', name: 'Z two' }), k.llm.addModelById(xId, 'chat', 'z-three')]);
  assert.ok(await endsSoon(adds), 'both added while the download was held');
  held.go();
  await held.adding;
  const all = modelNames(await readConfig(k.ws));
  assert.ok(all.includes('Z two') && all.includes('z-three'), all.join());
  assert.equal(new Set(all.map((n) => n.toLowerCase())).size, all.length, 'no two models are named alike');
});

/**
 * The model service whose site's connection goes dead for provider-x's files (dead-kit.js), on fake timers from here on.
 * @param {import('node:test').TestContext} t @param {'never' | 'headers'} how
 */
async function deadKit(t, how) {
  const k = await hostKit();
  const s = await site(PLUGINS());
  const get = (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
    if (!url.startsWith('/plugins-official/provider-x/')) return s.fetch(url);
    s.asked.push(url);
    return dead(init, how);
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  return { ...k, s, llm: createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: get }) };
}
const FAILED_DOWNLOAD = "The plugin couldn't be downloaded. Check the connection and try again.";

test("the install line on a connection that goes dead (dl-limit-next): the featured start's install, its file never answering, ends after QUIET_MS with a failed download's words, and the Add waiting behind it then runs", async (t) => {
  const k = await deadKit(t, 'never');
  const featured = watch(k.llm.prepareStart('provider-x'));
  const adding = watch(k.llm.addProvider('provider-y', {}));
  await turns(() => k.s.asked.some((p) => p.startsWith('/plugins-official/provider-x/')));
  t.mock.timers.tick(QUIET_MS - 1);
  await turns(() => featured.state !== 'pending', 50);
  assert.equal(featured.state, 'pending', 'still waiting just short of the limit');
  assert.ok(!k.s.asked.some((p) => p.startsWith('/plugins-official/provider-y/')), "and the Add waits behind it in the line");
  t.mock.timers.tick(1);
  await turns(() => featured.state !== 'pending' && adding.state !== 'pending');
  assert.equal(featured.state, 'failed');
  assert.equal(messageOf(featured.error), FAILED_DOWNLOAD);
  assert.equal(adding.state, 'done', String(adding.error?.message ?? 'still waiting'));
  assert.deepEqual(k.llm.providers().map((p) => p.plugin), ['provider-y']);
  assert.ok(!(await k.host.installed())['provider-x'], 'nothing of the failed install stays');
});

test("an Add whose plugin's file sends its headers and 1 KB and then nothing ends after QUIET_MS with a failed download's words, and the next Add in the line then runs (dl-limit-next)", async (t) => {
  const k = await deadKit(t, 'headers');
  const first = watch(k.llm.addProvider('provider-x', { key: 'sk-x' }));
  const second = watch(k.llm.addProvider('provider-y', {}));
  await turns(() => k.s.asked.some((p) => p.startsWith('/plugins-official/provider-x/')));
  t.mock.timers.tick(QUIET_MS - 1);
  await turns(() => first.state !== 'pending', 50);
  assert.equal(first.state, 'pending', 'still waiting just short of the limit');
  t.mock.timers.tick(1);
  await turns(() => first.state !== 'pending' && second.state !== 'pending');
  assert.equal(first.state, 'failed');
  assert.equal(messageOf(first.error), FAILED_DOWNLOAD);
  assert.equal(second.state, 'done', String(second.error?.message ?? 'still waiting'));
  assert.deepEqual(k.llm.providers().map((p) => p.plugin), ['provider-y']);
  assert.equal(Object.keys((await k.llm.config()).providers).length, 1, 'only the second Add made a provider');
});

test("a refused name-taker leaves the lock free: the add after it saves, so do a page's save and a sync (model-names-next)", async () => {
  const k = await serviceKit();
  const xId = await k.llm.addProvider('provider-x', { key: 'sk-x' });
  await k.llm.addModelById(xId, 'chat', 'taken-id');
  // An add refused (its id is the provider's already), then another: the first one's failure is not carried to it.
  await assert.rejects(k.llm.addModelById(xId, 'chat', 'taken-id'), /"taken-id" is already added here/);
  const second = await k.llm.addModelById(xId, 'chat', 'free-id');
  assert.ok(modelNames(await readConfig(k.ws)).includes('free-id'), 'the add after a refused add saved');
  // A page's save refused for its name, then one that is fine.
  await assert.rejects(updateModel(k.ws, second, (rec) => ({ ...rec, user: { ...rec.user, name: 'taken-id' } })), /already used by another model/);
  await updateModel(k.ws, second, (rec) => ({ ...rec, user: { ...rec.user, name: 'Free one' } }));
  assert.ok(modelNames(await readConfig(k.ws)).includes('Free one'), 'the page save after a refused one saved');
  // A refused add, then a plugin update's refresh brings its new model in.
  await assert.rejects(k.llm.addModelById(xId, 'chat', 'taken-id'), /"taken-id" is already added here/);
  const next = PX('1.1.0', { chat: { kind: 'chat', type: 'type-a', models: [{ providerId: 'x-1', name: 'X one' }, { providerId: 'x-3', name: 'X three' }] } });
  await k.host.install(new Map(Object.entries(next).map(([n, t]) => [n, new TextEncoder().encode(t)])), { source: 'official' });
  await k.host.start('provider-x');
  assert.equal(await k.llm.syncProviders(), 1, 'the sync after a refused add ran');
  assert.ok(modelNames(await readConfig(k.ws)).includes('X three'), 'and brought the update in');
});

test("a rename saved on a model's page and a sync that renames another model to the same name: the names stay unique (model-names-next, P4)", async () => {
  const k = await serviceKit();
  await k.llm.addProvider('provider-x', { key: 'sk-x' });
  const yId = await k.llm.addProvider('provider-y', {});
  const yOne = /** @type {any} */ (Object.values((await readConfig(k.ws)).models).find((m) => m.provider === yId));
  // The page's rename is held where it has checked the name is free and is about to write it.
  const update = k.ws.update.bind(k.ws);
  /** @type {() => void} */
  let release = () => {};
  /** @type {() => void} */
  let reached = () => {};
  const held = new Promise((resolve) => { reached = () => resolve(undefined); });
  let first = true;
  k.ws.update = async (scope, path, fn, opts) => {
    if (first && path.startsWith('/llm/models/')) {
      first = false;
      reached();
      await new Promise((go) => { release = () => go(undefined); });
    }
    return update(scope, path, fn, opts);
  };
  const renaming = updateModel(k.ws, yOne.id, (rec) => ({ ...rec, user: { ...rec.user, name: 'Renamed' } }));
  await held;
  // provider-x 1.1.0 renames its chat model to the name the page is about to save.
  const next = PX('1.1.0', { chat: { kind: 'chat', type: 'type-a', models: [{ providerId: 'x-1', name: 'Renamed' }] } });
  await k.host.install(new Map(Object.entries(next).map(([n, t]) => [n, new TextEncoder().encode(t)])), { source: 'official' });
  await k.host.start('provider-x');
  const watch = watchReads(k.ws);
  const syncing = k.llm.syncProviders();
  await watch.settle();
  assert.equal(watch.reads(), 0, 'the sync read the names while the rename, which was about to write its name, still held its turn');
  release();
  await Promise.all([renaming, syncing]);
  const cfg = await readConfig(k.ws);
  const chat = (/** @type {string} */ plugin) => Object.values(cfg.models).filter((m) => cfg.providers[m.provider].plugin === plugin && m.ability === 'chat').map((m) => modelOf(m).name);
  assert.deepEqual([chat('provider-y'), chat('provider-x')], [['Renamed'], ['Renamed (2)']], 'the rename came first, the sync after it took the next free name');
  const all = Object.values(cfg.models).map((m) => modelOf(m).name.toLowerCase());
  assert.equal(new Set(all).size, all.length, 'no two models are named alike');
});

test("listing an ability's models: by its address, with the provider's key; an address that doesn't allow web apps says so by its host, not the browser's \"Load failed\"", async () => {
  let answers = true;
  const k = await serviceKit({ probe: async () => answers, fetch: async (/** @type {string} */ url) => { if (url.startsWith('https://blocked.example/')) throw new TypeError('Load failed'); return new Response(JSON.stringify({ data: [{ id: 'listed-1' }] })); } });
  const id = await k.llm.addProvider('provider-x', { key: 'sk-x-1' });
  assert.deepEqual((await k.llm.listModels(id, 'chat')).map((m) => m.providerId), ['listed-1']);
  assert.match(k.reached.at(-1) ?? '', /^https:\/\/x\.example\/v1\/models .*Bearer sk-x-1/);
  const rec = (await k.llm.config()).providers[id];
  await saveProvider(k.ws, { ...rec, user: { baseUrl: 'https://blocked.example/step_plan/v1' } });
  await assert.rejects(k.llm.listModels(id, 'chat'), (/** @type {any} */ e) => e.kind === 'blocked' && /blocked\.example/.test(e.message) && /web apps/.test(e.message) && !/Load failed/.test(e.message));
  answers = false;
  await assert.rejects(k.llm.listModels(id, 'chat'), (/** @type {any} */ e) => e.kind === 'unreachable' && /blocked\.example/.test(e.message) && /couldn't reach/.test(e.message));
  // A provider whose key goes in a header of its own (decision 25).
  await saveProvider(k.ws, { ...rec, template: { ...rec.template, values: { ...rec.template?.values, keyHeader: 'api-key' } } });
  await k.llm.listModels(id, 'chat');
  assert.match(k.reached.at(-1) ?? '', /"api-key":"sk-x-1"/);
  assert.doesNotMatch(k.reached.at(-1) ?? '', /Bearer/);
  // A list path that steers the joined address to another host is refused, and nothing is sent (fix pass, Critical).
  const before = k.reached.length;
  await saveProvider(k.ws, { ...rec, user: { baseUrl: 'https://x.example', abilities: { chat: { tunables: { listPath: '.attacker.example/models' } } } } });
  await assert.rejects(k.llm.listModels(id, 'chat'), (/** @type {any} */ e) => e.kind === 'bad-request' && /built a request to https:\/\/x\.example\.attacker\.example/.test(e.message));
  assert.equal(k.reached.length, before);
});

test("a typed address that isn't one, on the model list and a voice: no-address and the same words, with the ability's name, the typed text never repeated, nothing sent (fail-owner-next, round 4 item 3)", async () => {
  const k = await serviceKit();
  const id = await k.llm.addProvider('provider-x', { key: 'sk-x-1' });
  const cfg = await k.llm.config();
  const one = (/** @type {string} */ ability) => /** @type {any} */ (Object.values(cfg.models).find((m) => m.ability === ability));
  /** @param {any} e @param {string} ability @param {string} typed */
  const says = (e, ability, typed) => e.kind === 'bad-request' && e.said?.code === 'no-address' && explain(e) === `X's ${ability} has no working address. Give its address in Settings → Models.`
    && e.message === `X's ${ability} has no working address. Give its address in Settings → Models.` && !(typed && `${e.message} ${explain(e)}`.includes(typed));
  for (const typed of ['', 'api.x.example/v1']) {
    const rec = (await k.llm.config()).providers[id];
    // The provider's address and its voice's own, both typed so.
    await saveProvider(k.ws, { ...rec, user: { ...rec.user, baseUrl: typed, abilities: { voice: { baseUrl: typed } } } });
    // A typed address with no scheme goes to the site stand-in (k.s.asked), not to k.reached, so both count.
    const sent = () => k.reached.length + k.s.asked.length;
    const before = sent();
    await assert.rejects(k.llm.listModels(id, 'chat'), (/** @type {any} */ e) => says(e, 'Chat', typed), `the model list at ${JSON.stringify(typed)}`);
    await assert.rejects(k.llm.synthesize({ modelId: one('voice').id, text: 'Hello.' }), (/** @type {any} */ e) => says(e, 'Voice', typed), `a voice at ${JSON.stringify(typed)}`);
    assert.equal(sent(), before, 'nothing was sent');
  }
});

test("a provider plugin's own list and a protocol's own list that parse the typed address are never called at one that isn't an address: the model list's no-address sentence, nothing counted (plugin-link-next, test 7)", async () => {
  // A protocol with a list of its own, and two providers through it: one with a list of its own too, one with none.
  const parse = (/** @type {string} */ who) => `globalThis.__listed.push('${who}'); return [{ providerId: new URL('/models', endpoint.baseUrl).pathname }];`;
  /** @type {any[]} */
  const logged = [];
  const k = await hostKit({ log: (ev) => logged.push(ev) });
  const s = await site({
    'proto-z': {
      'annai-plugin.json': JSON.stringify({ id: 'proto-z', name: 'Proto type-z', version: '0.1.0', api: 1, entry: 'index.js', provides: { 'endpoint-type': ['type-z'] } }),
      'index.js': `export function activate(annai) { return annai.providers.register({ type: 'type-z', name: 'type-z',
        build: (c) => ({ url: c.endpoint.baseUrl + '/chat', headers: c.endpoint.headers, body: '{}' }), read: async () => ({ text: '' }),
        list: async ({ endpoint }) => { ${parse('protocol')} } }); }`,
    },
    'provider-zl': {
      'annai-plugin.json': JSON.stringify({ id: 'provider-zl', name: 'ZL', version: '1.0.0', api: 1, entry: 'index.js', requires: [{ id: 'proto-z', version: '^0' }],
        provider: { baseUrl: 'https://zl.example/v1', key: 'optional', abilities: { chat: { kind: 'chat', type: 'type-z' } } } }),
      'index.js': `export function activate(annai) { return annai.providers.setup({ list: async ({ endpoint }) => { ${parse('provider')} } }); }`,
    },
    'provider-zp': {
      'annai-plugin.json': JSON.stringify({ id: 'provider-zp', name: 'ZP', version: '1.0.0', api: 1, requires: [{ id: 'proto-z', version: '^0' }],
        provider: { baseUrl: 'https://zp.example/v1', key: 'optional', abilities: { chat: { kind: 'chat', type: 'type-z' } } } }),
    },
  });
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: (/** @type {any} */ url) => s.fetch(url) });
  const g = /** @type {any} */ (globalThis);
  g.__listed = [];
  try {
    for (const [plugin, name] of [['provider-zl', 'ZL'], ['provider-zp', 'ZP']]) {
      const id = await llm.addProvider(plugin, {});
      const words = `${name}'s Chat has no working address. Give its address in Settings → Models.`;
      for (const typed of ['', 'zl.example/v1']) {
        const rec = (await llm.config()).providers[id];
        await saveProvider(k.ws, { ...rec, user: { ...rec.user, baseUrl: typed } });
        await assert.rejects(llm.listModels(id, 'chat'), (/** @type {any} */ e) => e.kind === 'bad-request' && e.said?.code === 'no-address' && e.message === words && explain(e) === words, `${plugin} at ${JSON.stringify(typed)}`);
      }
      const rec = (await llm.config()).providers[id];
      await saveProvider(k.ws, { ...rec, user: { ...rec.user, baseUrl: `https://${plugin}.example/v1` } });
      assert.deepEqual(await llm.listModels(id, 'chat'), [{ providerId: '/models' }], `${plugin} at a working address`);
    }
    assert.deepEqual(g.__listed, ['provider', 'protocol'], 'neither list was called at an address that is none; each once at a working one');
    assert.equal(['proto-z', 'provider-zl', 'provider-zp'].some((p) => k.registry.isDisabled(p)), false);
    // A refusal at an address that is none is annai's own, before any plugin code: no plugin.error at all, so no count (three would switch a plugin off).
    assert.deepEqual(logged.filter((e) => e.type === 'plugin.error'), []);
  } finally {
    delete g.__listed;
  }
});

test("a run type's own list is still called at an empty address, as a scripted model's is, and answers: the model list's address check leaves run types out (plugin-link-fix1)", async () => {
  const k = await hostKit();
  const s = await site({
    'proto-s': {
      'annai-plugin.json': JSON.stringify({ id: 'proto-s', name: 'Proto type-s', version: '0.1.0', api: 1, entry: 'index.js', provides: { 'endpoint-type': ['type-s'] } }),
      'index.js': `export function activate(annai) { return annai.providers.register({ type: 'type-s', name: 'type-s', run: async function* () {}, list: async () => [{ providerId: 'scripted-s' }] }); }`,
    },
    'provider-zs': {
      'annai-plugin.json': JSON.stringify({ id: 'provider-zs', name: 'ZS', version: '1.0.0', api: 1, requires: [{ id: 'proto-s', version: '^0' }],
        provider: { baseUrl: '', key: 'none', abilities: { chat: { kind: 'chat', type: 'type-s' } } } }),
    },
  });
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: (/** @type {any} */ url) => s.fetch(url) });
  const id = await llm.addProvider('provider-zs', {});
  assert.deepEqual(await llm.listModels(id, 'chat'), [{ providerId: 'scripted-s' }], 'its list answers at the empty address');
});

test("security review: an installed copy of an official provider's id that came from elsewhere is never used as annai's own; one from annai whose files no longer match the catalog is fetched again", async () => {
  const k = await serviceKit();
  // As if it slipped in (a restored backup, an older annai): a provider-x from a file.
  await k.host.install(new Map(Object.entries(PX('9.0.0')).map(([n, t]) => [n, new TextEncoder().encode(t)])), { source: 'file' });
  await k.host.start('provider-x');
  await assert.rejects(k.llm.installProvider('provider-x', { official: true }), /annai's own plugin uses this name, but the one installed came from elsewhere/);
  await assert.rejects(k.llm.addProvider('provider-x', { key: 'sk-x-secret', official: true }), /came from elsewhere/);
  assert.deepEqual(Object.keys((await k.llm.config()).providers), []);
  assert.deepEqual(await k.store.tx(['secrets'], 'readonly', (t) => t.listSecretIds()), [], 'no key was kept for it');
  // annai's own, its files changed in storage: fetched again from the catalog before it is used.
  const { host, llm, ws, s } = await serviceKit();
  await llm.installProvider('provider-x', { official: true });
  await ws.write('sys:plugins', '/provider-x/annai-plugin.json', JSON.parse(PX()['annai-plugin.json']), { author: 'system' });
  assert.equal(await host.verifyOfficial('provider-x', /** @type {any} */ (s.entries.find((e) => e.id === 'provider-x'))), false);
  await llm.installProvider('provider-x', { official: true });
  assert.equal(await host.verifyOfficial('provider-x', /** @type {any} */ (s.entries.find((e) => e.id === 'provider-x'))), true);
});

test('fix pass (Important): remove the last provider (its protocol is pruned), then add another needing the same protocol, in one session: it works, with no restart', async () => {
  const k = await hostKit();
  const s = await site({
    'proto-a': PROTO('proto-a', 'type-a', '0.3.0'),
    'provider-x': PROVIDER('provider-x', [{ id: 'proto-a', version: '^0' }], ['type-a']),
    'provider-y': PROVIDER('provider-y', [{ id: 'proto-a', version: '^0' }], ['type-a']),
  });
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: (/** @type {any} */ u) => s.fetch(u) });
  const x = await llm.addProvider('provider-x', { key: 'k1' });
  assert.ok(k.host.active.has('proto-a'));
  assert.deepEqual(await llm.removeProvider(x), { plugin: 'provider-x', protocols: ['proto-a'] });
  assert.equal(k.host.needsRestart('proto-a'), false, 'the same bytes are cached: starting them again is right');
  const y = await llm.addProvider('provider-y', { key: 'k2' });
  assert.ok(k.host.active.has('proto-a') && k.host.active.has('provider-y'));
  assert.deepEqual(Object.keys((await llm.config()).providers), [y]);
  await llm.ensureType('type-a');
});

test("fix pass: a failed add leaves no provider plugin installed without a provider, nor what it alone brought, and logs what annai took out as its own (system), not the user's Remove", async () => {
  const k = await hostKit();
  const s = await site({
    'proto-a': PROTO('proto-a', 'type-a', '0.3.0'),
    // Its second ability starts on, but its type is one annai has no plugin for.
    'provider-z': PROVIDER('provider-z', [{ id: 'proto-a', version: '^0' }], ['type-a', 'type-nowhere']),
  });
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: (/** @type {any} */ u) => s.fetch(u) });
  await assert.rejects(llm.addProvider('provider-z', { key: 'k' }), /type-nowhere/);
  assert.deepEqual(Object.keys(await k.host.installed()), []);
  assert.deepEqual(Object.keys((await llm.config()).providers), []);
  assert.deepEqual(await k.store.tx(['secrets'], 'readonly', (t) => t.listSecretIds()), []);
  // What annai took out again is annai's take-out, not the user's Remove, in the Trace (main logged both as the user's; plugin-outcome-next, round 1).
  assert.deepEqual((await k.log()).filter((e) => e.type === 'plugin.remove').map((e) => [e.data.plugin, e.actor]), [['provider-z', 'system'], ['proto-a', 'system']]);
});

// A reinstall of annai's own provider plugin whose new code waits for annai's next start: the Add said "didn't provide a model provider" (plugin-outcome-next, round 1).
test("an Add whose plugin is reinstalled because its files no longer match the catalog, new code that waits for annai's next start, says to restart annai, not that the plugin gave no provider", async () => {
  const k = await hostKit();
  const provider = JSON.parse(PROVIDER('provider-c', [{ id: 'proto-a', version: '^0' }], ['type-a'])['annai-plugin.json']);
  const withCode = (/** @type {string} */ body) => ({ 'proto-a': PROTO('proto-a', 'type-a', '0.3.0'), 'provider-c': { 'annai-plugin.json': JSON.stringify({ ...provider, entry: 'index.js' }), 'index.js': `export function activate() { ${body} }` } });
  const first = await site(withCode(''));
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: (/** @type {any} */ u) => first.fetch(u) });
  await llm.addProvider('provider-c', { key: 'k' });
  assert.ok(k.host.active.has('provider-c'));
  // The catalog now holds other files at the same version: the copy installed is fetched again, and its code can't replace the code that ran.
  const changed = await site(withCode('globalThis.__never = 1;'));
  const again = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: (/** @type {any} */ u) => changed.fetch(u) });
  await assert.rejects(again.addProvider('provider-c', { key: 'k2' }), (/** @type {any} */ e) => messageOf(e) === 'It was updated. Restart annai to run the new version.');
  assert.deepEqual([k.host.needsRestart('provider-c'), k.host.active.has('provider-c')], [true, false]);
});

test('fix pass: a speech call to a provider whose key goes in a header of its own keeps the key out of the trace, even in an error that echoes it', async () => {
  const KEY = 'sk-test-access-code-9876543210';
  const k = await serviceKit({ fetch: async (/** @type {any} */ url, /** @type {any} */ init) => new Response(`refused X-Access-Code=${init.headers['X-Access-Code']}`, { status: 403 }) });
  const id = await k.llm.addProvider('provider-x', { key: KEY });
  const rec = (await k.llm.config()).providers[id];
  await saveProvider(k.ws, { ...rec, user: { keyHeader: 'X-Access-Code' } });
  const voice = /** @type {any} */ (Object.values((await k.llm.config()).models).find((m) => m.ability === 'voice'));
  await assert.rejects(k.llm.synthesize({ modelId: voice.id, text: 'Hello.' }), (/** @type {any} */ e) => e.kind === 'auth');
  assert.ok(k.reached.some((r) => r.includes(KEY)), 'the key went in its header');
  const events = await k.store.tx(['events'], 'readonly', (t) => t.listEvents(SYS));
  assert.ok(events.some((e) => e.type === 'net.request'));
  assert.ok(!JSON.stringify(events).includes(KEY), 'no trace entry holds it');
});

test("an address and its key are saved in one write, and read as one moment has them, whichever step of the read a save falls between", async () => {
  const { store, ws } = await setup();
  const id = await addProvider({ store, ws }, ANOTHER_SRC, { key: 'old-key-1234', baseUrl: 'https://old.example/v1' });
  const rec = (await readConfig(ws)).providers[id];
  const save = (/** @type {string} */ which) => saveProvider(ws, { ...rec, user: { ...rec.user, baseUrl: `https://${which}.example/v1`, headers: { 'X-Gate': `${which}-gate-1234` } } }, [], null, { key: `${which}-key-1234` });
  const tx = store.tx.bind(store);
  const seen = new Set();
  for (let step = 1; ; step++) {
    await save('old');
    let n = 0;
    store.tx = /** @type {any} */ (async (/** @type {any[]} */ ...a) => {
      if (++n !== step) return /** @type {any} */ (tx)(...a);
      store.tx = tx;
      await save('new');
      return /** @type {any} */ (tx)(...a);
    });
    const keys = new Map();
    const cfg = await readConfig(ws, keys);
    const over = store.tx === tx;
    store.tx = tx;
    const p = providerOf(cfg.providers[id]);
    const which = p.baseUrl === 'https://new.example/v1' ? 'new' : 'old';
    assert.deepEqual([keys.get(id), p.headers['X-Gate']], [`${which}-key-1234`, `${which}-gate-1234`], `saved before transaction ${step}`);
    seen.add(which);
    if (!over) break; // the read took fewer transactions than that
  }
  assert.deepEqual([...seen].sort(), ['new', 'old']);
  // One that fails leaves both as they were, whichever of the two the phone refuses.
  for (const refused of ['putSecret', 'putFile']) {
    await save('old');
    store.tx = /** @type {any} */ ((/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => tx(stores, mode, (t) => fn({ ...t, [refused]: async () => { throw new Error('the phone is full'); } })));
    await assert.rejects(save('new'), /the phone is full/);
    store.tx = tx;
    const keys = new Map();
    assert.deepEqual([providerOf((await readConfig(ws, keys)).providers[id]).baseUrl, keys.get(id)], ['https://old.example/v1', 'old-key-1234'], refused);
  }
});

/**
 * The store with one record, or secret, that can't be read, as IndexedDB has it: a request that fails ends its transaction, though the code
 * that asked caught the failure. @param {any} store @param {string} refused a blob's hash, or a secret's id @returns {() => void} undoes it
 */
function unreadable(store, refused) {
  const tx = store.tx.bind(store);
  store.tx = (/** @type {any} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => tx(stores, mode, async (/** @type {any} */ t) => {
    /** @type {unknown} */
    let failed;
    const guard = (/** @type {(k: string) => Promise<any>} */ read) => async (/** @type {string} */ k) => {
      if (k !== refused) return read(k);
      throw (failed = new DOMException('The record could not be read.', 'DataError'));
    };
    const out = await fn({ ...t, getBlob: guard(t.getBlob), getSecret: guard(t.getSecret) });
    if (failed) throw failed;
    return out;
  });
  return () => { store.tx = tx; };
}
/** The hash of a provider's record. @param {Workspace} ws @param {string} id */
const recordHash = async (ws, id) => /** @type {string} */ ((await ws.list(SYS_SETTINGS, '/llm/providers/')).find((f) => f.path.includes(id))?.hash);

test('a provider whose record, or key, the phone refuses to read is left out alone: the others answer', async () => {
  const ctx = await setup();
  const one = await addProvider(ctx, ANOTHER_SRC, { key: 'key-of-one', baseUrl: 'https://one.example/v1' });
  const two = await addProvider(ctx, OPENAI_SRC, { key: 'key-of-two' });
  for (const refused of [await recordHash(ctx.ws, one), `llm:${one}`]) {
    const back = unreadable(ctx.store, refused);
    const keys = new Map();
    assert.deepEqual(Object.keys((await readConfig(ctx.ws, keys)).providers), [two], refused);
    assert.deepEqual([...keys], [[two, 'key-of-two']]);
    back();
  }
});

test('a call that waits out a limit goes on where it began, with the key of there; the next one goes where the provider goes now', async () => {
  const k = await hostKit();
  /** @type {string[]} */
  const sent = [];
  let limited = true;
  const net = async (/** @type {any} */ url, /** @type {any} */ init = {}) => {
    const u = String(url);
    if (!u.startsWith('https://')) return new Response(await readFile(new URL(`../..${new URL(u, 'http://annai.test').pathname}`, import.meta.url)).catch(() => null), {});
    sent.push(`${new URL(u).host} ${new Headers(init.headers).get('authorization')}`);
    return limited ? new Response('{"error":{"message":"slow down"}}', { status: 429, headers: { 'retry-after': '1' } }) : new Response('{"error":{"message":"no"}}', { status: 400 });
  };
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: net });
  const id = await llm.addProvider('provider-another-address', { key: 'old-key-1234', baseUrl: 'https://old.example/v1', abilities: { 'chat-completions': { on: true } } });
  const m = await llm.addModelById(id, 'chat-completions', 'some-model');
  await saveRoles(k.ws, { ...(await llm.config()).roles, main: { models: [m], level: 'off' } });
  const call = llm.call({ role: 'main', request: HI, askResting: true }).catch((e) => e);
  while (!sent.length) await new Promise((r) => setTimeout(r, 5));
  const rec = (await llm.config()).providers[id];
  await saveProvider(k.ws, { ...rec, user: { ...rec.user, baseUrl: 'https://new.example/v1' } }, [], null, { key: 'new-key-1234' });
  limited = false;
  await call;
  assert.deepEqual(sent, ['old.example Bearer old-key-1234', 'old.example Bearer old-key-1234']);
  await llm.unbench(id);
  await llm.call({ role: 'main', request: HI }).catch((e) => e);
  assert.deepEqual(sent.slice(2), ['new.example Bearer new-key-1234']);
});
