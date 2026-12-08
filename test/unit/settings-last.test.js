import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce } from './agent-kit.js';
import { useClock } from './clock.js';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, SYS_SETTINGS } from '../../src/core/scopes.js';
import { readAppSettings, updateAppSettings, APP } from '../../src/core/settings.js';

// A read of annai's settings the phone refuses is answered with the last one read on the page, as the page's own changes since left it
// (settings-last-next: the Deferred entry "With the app settings read refused as her turn starts, the turn fails and a heard line it carries isn't
// written", and the look of 2026-12-08). Each refusal here is the store's, beneath readAppSettings, as clip-read-next's test made it.

const say = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }] });

/**
 * Refuses the reads of the settings file that which() picks by the stack they come from (the caller's name is in it), from now on.
 * @param {any} ws @param {(stack: string) => boolean} which @returns {{ count: () => number, heal: () => void }}
 */
function refuseSettings(ws, which) {
  const read = ws.readJSON;
  let n = 0;
  ws.readJSON = async (/** @type {string} */ scope, /** @type {string} */ path) => {
    if (scope === SYS_SETTINGS && path === APP && which(String(new Error().stack))) {
      n++;
      throw new DOMException('The read was refused.', 'UnknownError');
    }
    return read.call(ws, scope, path);
  };
  return { count: () => n, heal: () => { ws.readJSON = read; } };
}

/** A heard line with Keep voice clips on, the reads which() picks refused from the tap's listening on. @param {import('node:test').TestContext} t @param {(stack: string) => boolean} which */
async function heardWithRefusals(t, which) {
  useClock(t);
  const k = await agentKit([[say('Tacos are close.')]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat'], keepClips: true } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  const r = refuseSettings(k.ws, which);
  await hear(k, 'where-eat');
  await idleAtOnce(k);
  r.heal();
  const [heard] = await k.events(['heard']);
  const [written] = await k.events(['heard.text']);
  return { k, refused: r.count(), heard, written };
}

test('every read of the settings refused from a heard line on: the line is written with its clip and its words, her answer is said aloud, and voice stays on', async (t) => {
  const { k, refused, heard, written } = await heardWithRefusals(t, () => true);
  assert.ok(heard?.data.clip, 'the line is written, with its clip');
  assert.equal(written?.data.text, 'where should we eat', 'and its words written down');
  assert.ok(k.said.includes('Tacos are close.'), 'her answer is said aloud');
  assert.equal(k.voice.on, true, 'voice is still on');
  assert.ok(refused > 1, `the reads were refused (${refused})`);
});

// The two reads of her turn's setup that failed it on main (the look: #voiceOn, loop.js), each refused once.
for (const at of ['Voice.refresh', 'toolSwitches']) {
  test(`one read of the settings refused as her turn starts (${at}): the line is written with its clip and its words, and her answer is said aloud`, async (t) => {
    let left = 1;
    const { k, refused, heard, written } = await heardWithRefusals(t, (stack) => left > 0 && stack.includes('#voiceOn') && stack.includes(at) && left-- > 0);
    assert.equal(refused, 1, 'the read was refused');
    assert.ok(heard?.data.clip, 'the line is written, with its clip');
    assert.equal(written?.data.text, 'where should we eat', 'and its words written down');
    assert.ok(k.said.includes('Tacos are close.'), 'her answer is said aloud');
    assert.equal(k.voice.on, true, 'voice is still on');
  });
}

test("a read of the languages refused as the line is sent to the transcription model: its words are written down, and the model doesn't rest", async (t) => {
  let left = 1;
  const { k, refused, written } = await heardWithRefusals(t, (stack) => left > 0 && stack.includes('Voice.languages') && stack.includes('#hear') && left-- > 0);
  assert.equal(refused, 1, 'the read was refused');
  assert.equal(written?.data.text, 'where should we eat', 'its words, not "[audio, not transcribed]"');
  assert.equal(k.llm.bench.until('m-hear'), 0, 'the transcription model is not rested');
});

test("readAppSettings: a refused read answers with the last read, with the page's own changes since; what a caller changes in what it was given isn't kept", async () => {
  const ws = new Workspace(createMemoryStore());
  await ensureBaseScopes(ws);
  await updateAppSettings(ws, { units: 'metric', web: { searchOff: ['exa'] } });
  const read = await readAppSettings(ws);
  read.web.searchOff.push('brave'); // never saved
  await updateAppSettings(ws, { theme: 'dark', units: null });
  const r = refuseSettings(ws, () => true);
  const refused = await readAppSettings(ws);
  assert.deepEqual(refused, { web: { searchOff: ['exa'] }, theme: 'dark' }, 'the last read, with the update in it');
  refused.theme = 'light';
  assert.equal((await readAppSettings(ws)).theme, 'dark', 'what a refused read gives is a copy too');
  assert.equal(r.count(), 2);
  r.heal();
});

test('readAppSettings: with nothing read yet on the page, a refused read fails as the read did; an update before any read keeps nothing', async () => {
  const ws = new Workspace(createMemoryStore());
  await ensureBaseScopes(ws);
  await updateAppSettings(ws, { units: 'metric' });
  const r = refuseSettings(ws, () => true);
  await assert.rejects(readAppSettings(ws), (e) => e instanceof DOMException && e.name === 'UnknownError');
  r.heal();
  assert.deepEqual(await readAppSettings(ws), { units: 'metric' });
});
