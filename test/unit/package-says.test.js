import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hostKit, files, refuseEach } from './package-kit.js';
import { site, PROTO } from './provider-kit.js';
import { createLlm } from '../../src/core/llm/service.js';
import { getKey, providerOf } from '../../src/core/llm/config.js';
import { installWith } from '../../src/core/requires.js';

// What a package from elsewhere is, on every screen that names it: what it is called here, where it came from, what it brings, and what is gone once it is.

/** A provider package of one id, its chat at an address. @param {string} version @param {string} base @param {any} [more] of its description */
const maple = (version, base, more = {}) => files({ 'annai-plugin.json': JSON.stringify({ id: 'maple-llm', name: 'Maple LLM', version, api: 1, requires: [{ id: 'proto-x', version: '^0' }],
  provider: { baseUrl: base, key: 'required', ...more, abilities: { chat: { kind: 'chat', type: 'type-x', models: [{ providerId: 'm-1', name: 'Maple 1' }] } }, roles: { recommended: { main: ['m-1'] } } } }) });
const from = (/** @type {string} */ host) => ({ source: /** @type {const} */ ('url'), url: `https://${host}/maple/annai-plugin.json` });

/** Maple LLM from good.example, installed, with two providers made from it, and a third from another package. */
async function mapled() {
  const s = await site({ 'proto-x': PROTO('proto-x', 'type-x', '0.1.0') });
  const k = await hostKit();
  const llm = createLlm({ store: k.store, ws: k.ws, plugins: k.host, fetch: s.fetch });
  const env = { fetch: s.fetch, tap: true };
  await installWith(k.host, maple('1.0.0', 'https://api.good.example/v1'), from('good.example'), env);
  const made = [await llm.addProvider('maple-llm', { key: 'made-up-key-one', roles: 'recommended' }), await llm.addProvider('maple-llm', { key: 'made-up-key-two' })];
  await k.host.install(files({ 'annai-plugin.json': JSON.stringify({ id: 'birch-llm', name: 'Birch LLM', version: '1.0.0', api: 1, provider: { baseUrl: 'https://birch.example/v1', key: 'required', abilities: { chat: { kind: 'chat', type: 'type-x', models: [{ providerId: 'b-1' }] } } } }) }), { source: 'file' });
  await k.host.start('birch-llm');
  const other = await llm.addProvider('birch-llm', { key: 'made-up-key-birch', roles: null });
  return { ...k, llm, env, made, other };
}

test('Install fresh over a provider plugin takes the providers made from it, with their models, places in roles and keys, in its one write; another package\'s stay, and Install, keep its settings and keys keeps them', async () => {
  const k = await mapled();
  const now = async () => {
    const cfg = await k.llm.config();
    return { providers: Object.keys(cfg.providers).sort(), models: Object.values(cfg.models).map((m) => m.provider).sort(), main: cfg.roles.main?.models.length ?? 0, keys: await Promise.all([...k.made, k.other].map((id) => getKey(k.store, id))) };
  };
  const was = await now();
  assert.deepEqual(was, { providers: [...k.made, k.other].sort(), models: [...k.made, k.other].sort(), main: 1, keys: ['made-up-key-one', 'made-up-key-two', 'made-up-key-birch'] });
  const fresh = () => installWith(k.host, maple('1.0.1', 'https://api.else.example/v1'), { ...from('else.example'), fresh: true }, k.env);
  // A write the storage refuses, whichever it is, leaves them all.
  const refused = await refuseEach(k.ws, fresh, async (n) => assert.deepEqual(await now(), was, `refused at write ${n}`));
  assert.ok(refused > 10, `${refused} refusals failed the install`);
  await k.host.start('maple-llm');
  await k.llm.syncProviders();
  assert.deepEqual(await now(), { providers: [k.other], models: [k.other], main: 0, keys: [null, null, 'made-up-key-birch'] });

  const kept = await mapled();
  await installWith(kept.host, maple('1.0.1', 'https://api.else.example/v1'), from('else.example'), kept.env);
  await kept.host.start('maple-llm');
  await kept.llm.syncProviders();
  assert.deepEqual([providerOf((await kept.llm.config()).providers[kept.made[0]]).baseUrl, await getKey(kept.store, kept.made[0])], ['https://api.else.example/v1', 'made-up-key-one']);
});
