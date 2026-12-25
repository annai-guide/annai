import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, hear, idleAtOnce } from './agent-kit.js';
import { Transcript } from '../../src/core/agent/transcript.js';
import { WRITE_DOWN } from '../../src/core/voice/voice.js';
import { NOT_TRANSCRIBED } from '../../src/core/voice/resolve.js';
import { record } from '../../src/core/agent/log.js';
import { useClock } from './clock.js';
import { updateAppSettings, APP } from '../../src/core/settings.js';
import { SYS_SETTINGS } from '../../src/core/scopes.js';
import { clip, quiet, cat } from './voice-kit.js';
import { ProviderError } from '../../src/core/llm/contract.js';

const say = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }] });
const speakOnly = (/** @type {string} */ text) => ({ toolCalls: [{ name: 'speak', input: { text } }] });
/** Taps Shiori and says one of the clips. @param {any} k @param {string} name */
async function tapAndSay(k, name) {
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, name);
  await idleAtOnce(k);
}

test('after a turn that worked, what was heard is written down and its sound let go; later turns send the words (spec §10.3)', async (t) => {
  useClock(t);
  const k = await agentKit([[say('Tacos are close.'), say('Still tacos.')]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat'] } });
  await tapAndSay(k, 'where-eat');
  const [written] = await k.events(['heard.text']);
  const [heard] = await k.events(['heard']);
  assert.deepEqual([written.data.of, written.data.text, written.data.by], [heard.data.id, 'where should we eat', 'ears']);
  assert.equal(k.voice.memory.size, 0);
  k.agent.send('And again?');
  await idleAtOnce(k);
  assert.deepEqual(k.transcribed, ['m-hear'], 'the transcript made for the reply was reused, and not made again');
  assert.deepEqual(k.requests[1].messages[0].parts.slice(0, 2), [{ type: 'text', text: '[heard]' }, { type: 'text', text: 'where should we eat' }]);
});

test("tapping Shiori while her heard line's transcription waits to be sent again ends her turn at once, and a line typed just after it reaches her without that wait (llm-rest-next)", async (t) => {
  useClock(t);
  /** Each request the model got: when, by the clock, and whether it holds the typed line. @type {{ at: number, next: boolean }[]} */
  const got = [];
  const k = await agentKit([[say('Here.')]], { waits: true, voice: { speechIn: ['m-hear'], hears: ['where should we eat'] }, hold: async (c) => { got.push({ at: Date.now(), next: JSON.stringify(c.request).includes('Next one') }); } });
  // The transcription model's server fails once: the same recording would go again after 1 s (nextStep). The next turn's transcription works.
  const hears = k.llm.transcribe;
  let tries = 0;
  k.llm.transcribe = async (/** @type {any} */ c) => { if (!tries++) throw new ProviderError('server', 'down'); return hears(c); };
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await until(() => tries === 1);
  await new Promise((r) => setTimeout(r, 20)); // 20 ms on the test clock: the first try failed, and the 1 s wait has begun
  const stopped = Date.now();
  k.agent.interrupt();
  k.agent.send('Next one');
  await idleAtOnce(k, 20_000); // far past the 1 s wait, so a turn held by it ends too, and the time says so
  const next = got.find((g) => g.next);
  // 500 ms, half the wait it must not sit out: on the test clock it comes at 0, and on main (the wait a plain timer) at 978.
  assert.ok(next && next.at - stopped < 500, `the typed line went at once, not after the wait: ${next ? next.at - stopped : 'never'} ms after the tap`);
  assert.deepEqual((await k.events(['out.speak'])).map((e) => e.data.text), ['Here.']);
});

test('sound sent to a model that takes audio is written down by that model, after the turn (spec §10.3)', async (t) => {
  useClock(t);
  const k = await agentKit([[say('Tacos are close.'), { text: 'where should we eat' }]], { models: [{ input: ['text', 'image', 'audio'] }], voice: { speechIn: ['send-audio'] } });
  await tapAndSay(k, 'where-eat');
  assert.equal(k.requests[0].messages[0].parts[1].type, 'audio');
  assert.equal(k.requests[1].system, WRITE_DOWN);
  assert.deepEqual(k.requests[1].messages[0].parts.map((/** @type {any} */ p) => p.type), ['audio']);
  const [written] = await k.events(['heard.text']);
  assert.deepEqual([written.data.text, written.data.by], ['where should we eat', 'model-0']);
  assert.deepEqual(k.transcribed, []);
});

test('a turn that fails keeps what was heard; the next one still has the words, transcribed once (spec §10.3)', async (t) => {
  useClock(t);
  const k = await agentKit([[{ error: 'bad-request', status: 400 }, say('Now I hear you.')]], { voice: { speechIn: ['m-hear'], hears: ['find a gas station'] } });
  await tapAndSay(k, 'gas-station');
  assert.equal(k.notices.at(-1)?.title, "Shiori can't reach her model");
  assert.equal((await k.events(['heard.text'])).length, 0);
  assert.equal(k.voice.memory.size, 1);
  k.agent.send('Try again');
  await idleAtOnce(k);
  assert.match(JSON.stringify(k.requests[1].messages), /find a gas station/);
  assert.deepEqual(k.transcribed, ['m-hear']);
  assert.equal((await k.events(['heard.text'])).length, 1);
  assert.equal(k.voice.memory.size, 0);
});

test('keep voice clips: each clip is kept with the conversation, named by its heard event; off by default (spec §10.2, §4.9)', async (t) => {
  useClock(t);
  const kept = await agentKit([[say('Noted.')]], { voice: { speechIn: ['m-hear'], keepClips: true } });
  await tapAndSay(kept, 'where-eat');
  const [heard] = await kept.events(['heard']);
  assert.match(heard.data.clip, /^[0-9a-f]{64}$/);
  assert.deepEqual(heard.refs, [heard.data.clip]);
  const blob = await kept.store.tx(['blobs'], 'readonly', (/** @type {any} */ t) => t.getBlob(heard.data.clip));
  assert.equal(blob?.type, 'audio/wav', 'a phone with no encoder keeps WAV');
  assert.deepEqual([heard.data.clipFormat, heard.data.clipBytes], ['wav', blob?.size]);
  const plain = await agentKit([[say('Noted.')]], { voice: { speechIn: ['m-hear'] } });
  await tapAndSay(plain, 'where-eat');
  const [unkept] = await plain.events(['heard']);
  assert.equal(unkept.data.clip, undefined);
  assert.equal(unkept.refs, undefined);
  const types = [];
  for (const b of await plain.store.tx(['blobs'], 'readonly', (/** @type {any} */ t) => t.listBlobs())) types.push((await plain.store.tx(['blobs'], 'readonly', (/** @type {any} */ t) => t.getBlob(b.hash)))?.type);
  assert.ok(!types.some((t) => String(t).startsWith('audio/')), 'no sound is stored');
});

test("a heard line is written when the phone refuses the settings reads made as it is saved and written down, with Keep voice clips on: its clip kept, as the last read says, and its words written down (clip-read-next, settings-last-next)", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Tacos are close.')]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat'], keepClips: true } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  const read = k.ws.readJSON.bind(k.ws);
  /** Where the refused reads came from. @type {Set<string>} */
  const refused = new Set();
  k.ws.readJSON = async (/** @type {string} */ scope, /** @type {string} */ path) => {
    // Only the reads made as the heard line is saved and written down (settings-last.test.js refuses the others too).
    const at = /writeDown|Voice\.keep/.exec(String(new Error().stack))?.[0];
    if (scope === SYS_SETTINGS && path === APP && at) { refused.add(at); throw new DOMException('The read was refused.', 'UnknownError'); }
    return read(scope, path);
  };
  await hear(k, 'where-eat');
  await idleAtOnce(k);
  k.ws.readJSON = read;
  const [heard] = await k.events(['heard']);
  assert.deepEqual([...refused].sort(), ['Voice.keep', 'writeDown'], 'the reads as the line is saved and as it is written down were refused');
  assert.ok(heard.data.clip, 'its clip is kept: the refused read answers with the last one read');
  const [written] = await k.events(['heard.text']);
  assert.equal(written?.data.text, 'where should we eat', 'its words are written down');
});

test('a kept clip is stored as the smallest format the device makes and plays, named by its heard event (§4.9); after a restart it is heard again from that file', async (t) => {
  useClock(t);
  const k = await agentKit([[say('Noted.'), say('Again.')]], { voice: { speechIn: ['m-hear'], keepClips: true, encoder: { makes: ['ogg', 'webm'] }, plays: ['ogg', 'webm', 'mp3', 'wav'] } });
  await tapAndSay(k, 'where-eat');
  const [heard] = await k.events(['heard']);
  const blob = await k.store.tx(['blobs'], 'readonly', (/** @type {any} */ t) => t.getBlob(heard.data.clip));
  assert.equal(blob?.type, 'audio/ogg');
  assert.match(new TextDecoder().decode(new Uint8Array(blob.data)), /^ogg<\d+@16000>$/);
  assert.deepEqual(heard.refs, [heard.data.clip]);
  assert.deepEqual([heard.data.clipFormat, heard.data.clipBytes], ['ogg', blob.size]);
  const webm = await agentKit([[say('Noted.')]], { voice: { speechIn: ['m-hear'], keepClips: true, encoder: { makes: ['ogg', 'webm'] }, plays: ['webm', 'mp3', 'wav'] } });
  await tapAndSay(webm, 'where-eat');
  assert.equal((await webm.events(['heard']))[0].data.clipFormat, 'webm', "a phone that can't play Ogg keeps WebM");
  // annai restarted: the sound left memory, and the kept Ogg file is read back for a transcription model that takes WAV.
  k.voice.memory.drop(heard.data.id);
  const r = await k.voice.resolver(heard.scope)({ id: 'm-0', name: 'E0', input: ['text'] }, { messages: [{ role: 'user', parts: [{ type: 'speech', id: heard.data.id, clip: heard.data.clip }] }] });
  assert.deepEqual(r.messages[0].parts, [{ type: 'text', text: 'what was said' }]);
  assert.ok(k.platform.log.includes('decode'));
});

test('after a reload, the conversation has the same heard speech (spec §6.7)', async (t) => {
  useClock(t);
  const k = await agentKit([[speakOnly('Want tacos?'), say('Done.')]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat', 'yes'] } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await until(() => k.agent.state.name === 'listening' && k.requests.length === 1);
  await hear(k, 'first-one');
  await idleAtOnce(k);
  assert.deepEqual((await Transcript.load(k.store, k.trip)).messages, k.agent.transcript.messages);
});

test("no usable entry: a tap says what to add; speak says it couldn't listen, without a card each time (spec §10.3)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakOnly('Hello?'), speakOnly('Still there?'), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { speechIn: [] } });
  assert.equal(k.agent.tap(), 'listening');
  await until(() => k.notices.length === 1);
  assert.equal(k.notices[0].title, "Shiori can't hear you yet");
  assert.match(k.notices[0].body, /speech-in list is empty/);
  k.agent.send('Hi');
  await idleAtOnce(k);
  const speaks = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'speak');
  assert.match(speaks[0].data.content, /^Said aloud\. annai couldn't listen: Shiori can't hear you: the speech-in list is empty\./);
  assert.equal(k.notices.length, 1);
  assert.equal(k.platform.opens, 0);
});

test("the card for a main model that takes no audio names it by its provider's name first; what the model reads names it alone (the user, 2026-11-16; the final review's finding src2-1)", async (t) => {
  useClock(t);
  // Only "Send audio to the model" is in the speech-in list, and no phone dictation: nothing hears the user.
  const k = await agentKit([[speakOnly('Hello?'), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { speechIn: ['send-audio'], dictation: false } });
  k.agent.tap();
  await until(() => k.notices.length === 1);
  assert.equal(k.notices[0].title, "Shiori can't hear you yet");
  assert.match(k.notices[0].body, /^Shiori can't hear you yet: E0 \/ model-0 doesn't take audio,/);
  k.agent.send('Hi');
  await idleAtOnce(k);
  const speaks = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'speak');
  assert.match(speaks[0].data.content, /annai couldn't listen: Shiori can't hear you yet: model-0 doesn't take audio/);
});

test('a microphone that is refused: a card with this phone’s steps (spec §17 rule 3)', async (t) => {
  useClock(t);
  const k = await agentKit([[say('x')]], { voice: { micFails: 'NotAllowedError' } });
  k.agent.tap();
  await until(() => k.notices.length === 1);
  assert.equal(k.notices[0].title, "annai can't use the microphone");
  assert.match(k.notices[0].body, /Settings → Apps → Safari → Microphone/);
  assert.equal(k.agent.state.name, 'sleeping');
});

test("a microphone that can't open says so once for her own listening, however many replies, and again at a tap", async (t) => {
  useClock(t);
  const turn = (/** @type {string} */ text) => [speakOnly(text), { toolCalls: [{ name: 'sleep', input: {} }] }];
  const k = await agentKit([[...turn('One?'), ...turn('Two?'), ...turn('Three?')]], { voice: { speechIn: ['m-hear'], hears: [], micFails: 'NotReadableError' } });
  const cards = () => k.notices.map((/** @type {any} */ n) => n.title);
  for (const line of ['a', 'b', 'c']) {
    k.agent.send(line);
    await idleAtOnce(k);
  }
  assert.deepEqual(cards(), ['The microphone is busy']);
  k.agent.tap();
  await until(() => k.notices.length === 2);
  assert.deepEqual(cards(), ['The microphone is busy', 'The microphone is busy']);
});

test('phone dictation in the loop: its words need no transcription; when it fails, recording takes over (spec §10.3)', async (t) => {
  useClock(t);
  const k = await agentKit([[say('A gas station is 2 miles on.'), say('And a café.')]], { voice: { dictation: true, speechIn: ['dictation', 'm-hear'], hears: ['and a coffee'] } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.say('is there a gas station nearby');
  await idleAtOnce(k);
  assert.deepEqual(k.requests[0].messages[0].parts.slice(0, 2), [{ type: 'text', text: '[heard]' }, { type: 'text', text: 'is there a gas station nearby' }]);
  assert.deepEqual(k.transcribed, []);
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.fail('network');
  await until(() => k.platform.log.includes('mic open'));
  await hear(k, 'gas-station');
  await idleAtOnce(k);
  assert.deepEqual(k.transcribed, ['m-hear']);
  assert.match(JSON.stringify(k.requests[1].messages.at(-1)), /and a coffee/);
});

// The free set-up: a main model that takes no sound, speech-in as annai starts with it, no transcription model.
for (const code of ['network', 'audio-capture']) {
  test(`phone dictation fails (${code}) and nothing else hears: a card says so, nothing is recorded, and the next tap hears them (spec §10.3)`, async (t) => {
    useClock(t);
    const k = await agentKit([[say('A gas station is 2 miles on.')]], { voice: { speechIn: ['send-audio', 'dictation'], dictation: true } });
    k.agent.tap();
    await until(() => k.agent.state.name === 'listening');
    k.platform.dictation.fail(code);
    await until(() => k.notices.length > 0);
    assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ['Phone dictation stopped']);
    assert.equal(k.agent.state.name, 'sleeping');
    k.agent.tap();
    await until(() => k.agent.state.name === 'listening');
    k.platform.dictation.say('is there a gas station nearby');
    await idleAtOnce(k);
    assert.deepEqual(k.requests.map((/** @type {any} */ r) => r.messages.at(-1).parts[1].text), ['is there a gas station nearby']);
    assert.ok(!k.platform.log.includes('mic open'), 'no recording that nothing hears');
    const lines = (await k.events(['speech.browser'])).map((/** @type {any} */ e) => [e.data.failed, e.data.message]);
    assert.deepEqual(lines.filter(([failed]) => failed), [[code, `Phone dictation failed (${code}).`]], 'the Trace has the code');
  });
}

test("said on an iPhone with no connection, a line is in the chat at once as words, though a model that takes sound comes first in Speech in (spec §10.3)", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Two stops ahead.')]], { models: [{ input: ['text', 'audio'] }], voice: { speechIn: ['send-audio', 'dictation'], dictation: true } });
  Object.defineProperty(globalThis.navigator, 'onLine', { value: false, configurable: true });
  t.after(() => { delete (/** @type {any} */ (globalThis.navigator)).onLine; });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.say('where should we stop for lunch');
  await idleAtOnce(k);
  assert.deepEqual((await k.events(['heard'])).map((/** @type {any} */ e) => [e.data.source, e.data.text]), [['dictation', 'where should we stop for lunch']]);
  assert.ok(!k.platform.log.includes('mic open'));
});

test("phone dictation that fails in her own listening, with nothing else to hear: speak's result says why (spec §7.1)", async (t) => {
  useClock(t);
  const k = await agentKit([[speakOnly('Anything else?'), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { dictation: true, speechIn: ['dictation'] } });
  k.agent.send('Thanks');
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.fail('network');
  await idleAtOnce(k);
  const [speak] = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'speak');
  assert.match(speak.data.content, /annai couldn't listen: Phone dictation stopped\./);
});

test("her own listening's dictation that keeps failing, nothing else to hear, says so once until a line is heard; a tap's says so each time (spec §10.3)", async (t) => {
  useClock(t);
  const turn = (/** @type {string} */ text) => [speakOnly(text), { toolCalls: [{ name: 'sleep', input: {} }] }];
  const k = await agentKit([[...turn('Anything else?'), ...turn('And food?'), ...turn('A drink?'), ...turn('Tea or coffee?')]], { voice: { dictation: true, speechIn: ['send-audio', 'dictation'] } });
  const opens = () => k.platform.log.filter((/** @type {string} */ l) => l === 'dictation open').length;
  const cards = () => k.notices.map((/** @type {any} */ n) => n.title);
  /** A typed line, her reply and her own listening, once it hears; then does what her dictation does. @param {string} line @param {() => void} then */
  const listens = async (line, then) => {
    const n = opens();
    k.agent.send(line);
    await until(() => opens() > n && k.agent.state.name === 'listening');
    then();
    await idleAtOnce(k);
  };
  const fails = () => k.platform.dictation.fail('network');
  await listens('Thanks', fails);
  assert.deepEqual(cards(), ['Phone dictation stopped']);
  await listens('Thanks again', fails);
  assert.deepEqual(cards(), ['Phone dictation stopped'], 'one card for her own listening');
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  fails();
  await until(() => cards().length === 2);
  await listens('Hm', () => k.platform.dictation.say('a coffee please'));
  await listens('Good', fails);
  assert.deepEqual(cards(), ['Phone dictation stopped', 'Phone dictation stopped', 'Phone dictation stopped'], 'it heard a line since: told again');
});

test("a tap's dictation that fails with nothing else to hear leaves annai's own card waiting, and its button answers it (spec §10.4)", async (t) => {
  useClock(t);
  const k = await agentKit([[]], { voice: { mode: 'on', speechIn: ['send-audio', 'dictation'], dictation: true } });
  const got = k.agent.confirm({ id: 'c1', wake: 'w1' }, { question: 'Remove the booked dinner?', options: ['Remove it', 'Not now'] });
  await until(() => k.agent.state.name === 'waiting' && !k.voice.speaker.speaking, 40_000);
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.fail('network');
  await until(() => k.notices.length > 0);
  assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), ['Phone dictation stopped']);
  assert.equal(k.agent.cardWaits, true);
  k.agent.answer(/** @type {string} */ (k.agent.pendingId), 'Remove it');
  assert.deepEqual(await got, { chosen: 'Remove it', how: 'tap' });
});

test('sound that gets stuck under her own listening is said each time, one card already up or not (spec §10.1)', async (t) => {
  useClock(t);
  const turn = (/** @type {string} */ text) => [speakOnly(text), { toolCalls: [{ name: 'sleep', input: {} }] }];
  const k = await agentKit([[...turn('Anything else?'), ...turn('And food?')]], { voice: { speechIn: ['m-hear'], hears: [] } });
  await k.voice.unlock();
  const mics = () => k.platform.log.filter((/** @type {string} */ l) => l === 'mic open').length;
  for (const [i, line] of ['Thanks', 'Thanks again'].entries()) {
    const n = mics();
    k.agent.send(line);
    // Her listening hears by then, so the microphone's own failure says the card, not a voice that couldn't speak.
    await until(() => mics() > n && k.agent.state.name === 'listening');
    k.voice.soundStopped();
    await idleAtOnce(k);
    assert.equal(k.notices.length, i + 1, line);
    await k.voice.unlock();
  }
});

test("phone dictation that reports speech and then fails before its words, recording taking over: the speech it began ends with it, and the tap's microphone closes at its 8 s (B6)", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Okay.')]], { voice: { dictation: true, speechIn: ['dictation', 'm-hear'] } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.begin(); // speech starts, no words come
  await until(() => k.agent.state.name === 'hearing');
  k.platform.dictation.fail('network'); // recording takes over from the next segment on
  await until(() => k.platform.log.includes('mic open'));
  assert.equal(k.agent.state.name, 'listening', "the speech dictation began is over: nothing is being said");
  await new Promise((r) => setTimeout(r, 9 * k.agent.secondMs));
  assert.deepEqual([k.agent.state.name, k.platform.mic.isOpen()], ['sleeping', false], "the tap's 8 s closed the recording that took over");
});

test("phone dictation in a tap's microphone: a first line wakes her; a second whose words begin at 7 s (the plugin reports speech under way as they come) and are final at 9 s, past the tap's 8 s, is heard whole, and the microphone closes then (B7)", async (t) => {
  useClock(t);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  let calls = 0;
  const k = await agentKit([[{ toolCalls: [{ name: 'list', input: { path: '/trip/' } }] }, say('Okay.')]], { voice: { dictation: true, speechIn: ['dictation'] }, hold: async () => { if (++calls === 1) await held; } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  const t0 = Date.now();
  const at = (/** @type {number} */ s) => new Promise((r) => setTimeout(r, Math.max(0, t0 + s * k.agent.secondMs - Date.now())));
  k.platform.dictation.say('is there coffee nearby'); // wakes her; her lookup is held
  await until(() => calls === 1, 20_000);
  await at(7);
  k.platform.dictation.begin(); // the second line's first words come
  await at(9);
  assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('dictation ')), ['dictation open'], "dictation is open at 9 s: the line under way is not cut at the tap's 8 s");
  k.platform.dictation.late('and a place to eat');
  await at(9.5);
  assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('dictation ')), ['dictation open', 'dictation close'], 'closed at its words, the tap\'s end long past');
  release();
  await idleAtOnce(k, 60_000);
  assert.deepEqual((await k.events(['heard'])).map((/** @type {any} */ e) => e.data.text), ['is there coffee nearby', 'and a place to eat'], 'both lines were heard');
});

test("phone dictation in a tap's microphone: a line begins at 1 s and a second start for the same line comes at 9 s, past the tap's 8 s: the microphone stays open for the line, which is heard when its words come (B5, a second start)", async (t) => {
  useClock(t);
  const k = await agentKit([[say('Okay.')]], { voice: { dictation: true, speechIn: ['dictation'] } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  const t0 = Date.now();
  const at = (/** @type {number} */ s) => new Promise((r) => setTimeout(r, Math.max(0, t0 + s * k.agent.secondMs - Date.now())));
  const dictations = () => k.platform.log.filter((/** @type {string} */ l) => l.startsWith('dictation '));
  await at(1);
  k.platform.dictation.begin(); // the line begins, no words yet
  await at(9);
  assert.deepEqual(dictations(), ['dictation open'], "the line under way is not cut at the tap's 8 s");
  k.platform.dictation.begin(); // a second start for the same line (the plugin reports one, and the interim words another)
  await at(9.5);
  assert.deepEqual(dictations(), ['dictation open'], 'a second start of the same line does not close it');
  k.platform.dictation.late('the rest of the line');
  await idleAtOnce(k, 60_000);
  assert.deepEqual((await k.events(['heard'])).map((/** @type {any} */ e) => e.data.text), ['the rest of the line'], 'the line was heard whole');
  assert.deepEqual(dictations(), ['dictation open', 'dictation close']);
});

test('phone dictation that hears a noise and no words: the silence limit starts again, so speak hears nothing and a tap window closes (spec §7.1, §10.4)', async (t) => {
  useClock(t);
  const k = await agentKit([[speakOnly('Anything else?'), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { dictation: true, speechIn: ['dictation'] } });
  k.agent.send('Thanks');
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.noise();
  await until(() => k.agent.state.name === 'sleeping', 1500);
  await idleAtOnce(k);
  const [speak] = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'speak');
  assert.equal(speak.data.content, 'Said aloud. Heard nothing (20 seconds).');
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.noise();
  await until(() => k.agent.state.name === 'sleeping', 1500);
  assert.equal(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('dictation ')).at(-1), 'dictation close');
});

test('a write-down that fails keeps the sound: nothing is written as not transcribed, and the next turn that works writes the words (spec §10.3)', async (t) => {
  useClock(t);
  const k = await agentKit([[say('Tacos are close.'), { error: 'bad-request', status: 400 }, say('Still tacos.'), { text: 'where should we eat' }]], { models: [{ input: ['text', 'image', 'audio'] }], voice: { speechIn: ['send-audio'] } });
  await tapAndSay(k, 'where-eat');
  assert.equal(k.requests[1].system, WRITE_DOWN);
  assert.equal((await k.events(['heard.text'])).length, 0, 'nothing is written while the sound is at hand');
  assert.equal(k.voice.memory.size, 1);
  k.agent.send('And again?');
  await idleAtOnce(k);
  assert.equal(k.requests[2].messages[0].parts[1].type, 'audio', 'the next turn still sends the sound');
  assert.deepEqual((await k.events(['heard.text'])).map((/** @type {any} */ e) => e.data.text), ['where should we eat']);
  assert.equal(k.voice.memory.size, 0);
});

test('a segment that three turns that worked could not write down is written as not transcribed, and its sound let go (spec §10.3)', async (t) => {
  useClock(t);
  const fail = { error: 'bad-request', status: 400 };
  const k = await agentKit([[say('One.'), fail, say('Two.'), fail, say('Three.'), fail]], { models: [{ input: ['text', 'image', 'audio'] }], voice: { speechIn: ['send-audio'] } });
  await tapAndSay(k, 'where-eat');
  for (const text of ['Again', 'And again']) {
    assert.equal((await k.events(['heard.text'])).length, 0);
    k.agent.send(text);
    await idleAtOnce(k);
  }
  assert.deepEqual((await k.events(['heard.text'])).map((/** @type {any} */ e) => e.data.text), ['[audio, not transcribed]']);
  assert.equal(k.voice.memory.size, 0);
});

test('housekeeping first writes down what was heard in the part it summarizes: the summary and the log have the words (spec §10.3, §6.5)', async (t) => {
  useClock(t);
  const fail = { error: 'bad-request', status: 400 };
  const k = await agentKit([[fail, fail]], { utility: [{ text: 'They looked for food.' }], voice: { speechIn: ['m-hear'], hears: ['where should we eat'] } });
  await tapAndSay(k, 'where-eat'); // the turn fails: the words aren't written down yet
  k.agent.send('Hello?');
  await idleAtOnce(k);
  assert.equal((await k.events(['heard.text'])).length, 0);
  assert.equal(await k.agent.compact('cold', { forced: true }), true);
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /User \(spoke\): where should we eat/);
  assert.deepEqual((await k.events(['heard.text'])).map((/** @type {any} */ e) => [e.data.text, e.data.wake]), [['where should we eat', 'housekeeping']]);
  assert.equal(k.voice.memory.size, 0);
});

// The line housekeeping itself writes down belongs to the part it summarizes, so it counts for that summary's language (lines-next review F1): `said` is
// read after the write-down. Read before it, the summary named English and the next one, where the words are an orphan, English again.
test('a spoken line housekeeping writes down at the cut counts for the language of the summary that holds it', async (t) => {
  useClock(t);
  const fail = { error: 'bad-request', status: 400 };
  const k = await agentKit([[fail, fail]], { utility: [{ text: 'They looked for food.' }], voice: { speechIn: ['m-hear'], hears: ['今日の夕食はどこにしますか'] } });
  await updateAppSettings(k.ws, { languages: { spoken: ['en', 'ja'] } });
  await tapAndSay(k, 'where-eat'); // the turn fails: the words aren't written down yet
  k.agent.send('Hello?'); // one word: a reply, no vote for a language
  await idleAtOnce(k);
  assert.equal((await k.events(['heard.text'])).length, 0);
  assert.equal(await k.agent.compact('cold', { forced: true }), true);
  assert.equal((await k.events(['heard.text'])).length, 1, 'housekeeping wrote the line down');
  assert.match(k.requests.at(-1).system, /as plain text, in Japanese, the language most of what the user wrote is in\.$/);
});

test('housekeeping waits while what was heard can\'t be written down, unless the conversation would overflow: then it is written as not transcribed (spec §10.3)', async (t) => {
  useClock(t);
  // Her model is rate-limited, so no turn works and none writes the line down: its sound is at hand while the transcription model is down.
  const k = await agentKit([[{ error: 'rate', message: 'slow down' }]], { utility: [{ text: 'Someone spoke.' }], voice: { speechIn: ['m-hear'], failing: ['m-hear'] } });
  await tapAndSay(k, 'where-eat');
  // Four typed lines, which with the heard one are five exchanges: housekeeping keeps the last KEEP_EXCHANGES (three) word for word and summarizes the rest, so
  // the heard line is in the part it cuts from the third line on. Measured with housekeeping made never to wait for the write-down: with two lines the test
  // passes (compact is false for want of a cut, not for the wait), with three it fails, as it should; four is one past that.
  for (let i = 0; i < 4; i++) {
    k.agent.send(`Message ${i}`);
    await idleAtOnce(k);
  }
  assert.equal(await k.agent.compact('cold'), false, 'not now: the sound is still at hand');
  assert.equal((await k.events(['compaction'])).length, 0);
  assert.equal(k.voice.memory.size, 1);
  assert.equal(await k.agent.compact('cold', { forced: true }), true);
  assert.match(k.requests.at(-1).messages[0].parts[0].text, /User \(spoke\): \[audio, not transcribed\]/);
  assert.deepEqual((await k.events(['heard.text'])).map((/** @type {any} */ e) => e.data.text), ['[audio, not transcribed]']);
  assert.equal(k.voice.memory.size, 0);
});

test('heard sound that is no longer in memory (annai restarted) is written as not transcribed after the next turn that works, so its bubble gets words (spec §10.3)', async (t) => {
  useClock(t);
  const k = await agentKit([[say('Hello again.')]], { voice: { speechIn: ['m-hear'] }, open: false });
  // Heard before a restart: the event is in the log, its sound went with the page.
  await record(k.store, k.trip, { type: 'heard', actor: 'user', data: { id: 'h-gone', ms: 1200, source: 'mic' } });
  await k.agent.open(k.trip);
  k.agent.send('Are you there?');
  await idleAtOnce(k);
  const written = (await k.events(['heard.text'])).map((e) => [e.data.of, e.data.text]);
  assert.deepEqual(written, [['h-gone', NOT_TRANSCRIBED]]);
  assert.deepEqual(k.agent.transcript.unwritten(), []);
});

// Phase 2 (Step S3): the stray flag is not the live path's alone.
test('a short dictated line in a language the user does not speak is flagged in the Trace and read by the model with a note; a sentence, or a listed language, is not (Step S3)', async (t) => {
  useClock(t);
  const { updateAppSettings } = await import('../../src/core/settings.js');
  const k = await agentKit([[say('Sorry?'), say('A station is near.')]], { voice: { dictation: true, speechIn: ['dictation', 'm-hear'] } });
  await updateAppSettings(k.ws, { languages: { spoken: ['en', 'zh', 'ja'] } });
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.say('¿Qué?');
  await idleAtOnce(k);
  const [flagged] = await k.events(['heard']);
  assert.deepEqual([flagged.data.text, flagged.data.strayLanguage], ['¿Qué?', 'Spanish']);
  assert.deepEqual(k.requests[0].messages[0].parts.slice(0, 2), [{ type: 'text', text: '[heard]' }, { type: 'text', text: '¿Qué? (heard; may be misheard as Spanish)' }]);
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  k.platform.dictation.say('is there a gas station nearby');
  await idleAtOnce(k);
  const heard = await k.events(['heard']);
  assert.equal(heard.at(-1).data.strayLanguage, undefined);
  assert.match(JSON.stringify(k.requests[1].messages.at(-1)), /is there a gas station nearby"/);
  assert.doesNotMatch(JSON.stringify(k.requests[1].messages.at(-1)), /misheard/);
});

test('words written down later (heard.text) are flagged too, and the model reads the note on later turns (Step S3)', async (t) => {
  useClock(t);
  const { updateAppSettings } = await import('../../src/core/settings.js');
  const k = await agentKit([[say('Sorry?'), say('Still here.')]], { voice: { speechIn: ['m-hear'], hears: ['¿Qué?'] } });
  await updateAppSettings(k.ws, { languages: { spoken: ['en'] } });
  await tapAndSay(k, 'where-eat');
  const [written] = await k.events(['heard.text']);
  assert.deepEqual([written.data.text, written.data.strayLanguage], ['¿Qué?', 'Spanish']);
  k.agent.send('Hello again');
  await idleAtOnce(k);
  assert.deepEqual(k.requests[1].messages[0].parts.slice(0, 2), [{ type: 'text', text: '[heard]' }, { type: 'text', text: '¿Qué? (heard; may be misheard as Spanish)' }]);
});

// Item 10 of the second drive: after she speaks she keeps listening by default.
test('classic: a turn that spoke without sleep leaves the microphone open, listening; what is said goes through the gate, and a silence closes it', async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Let me check.' } }, { name: 'wait', input: { seconds: 1 } }] }, { text: 'done' }, say('It is open.')]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat', 'is it open', 'yes'] } });
  await updateAppSettings(k.ws, { voice: { silenceSeconds: 30 } }); // 300 ms here
  await tapAndSay(k, 'where-eat');
  assert.equal(k.platform.mic.isOpen(), true, 'it listens after the turn');
  assert.equal(k.agent.state.name, 'listening');
  await until(() => !k.platform.mic.isOpen(), 2000);
  assert.equal(k.agent.state.name, 'sleeping');
});

test('classic: speak with sleep in the same reply closes the microphone at once', async (t) => {
  useClock(t);
  const k = await agentKit([[say('Tacos are close.')]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat'] } });
  await tapAndSay(k, 'where-eat');
  assert.equal(k.platform.mic.isOpen(), false);
});

test("classic: a speak that listened and heard nothing ends the turn with no model call for a sleep; the window isn't opened twice", async (t) => {
  useClock(t);
  const k = await agentKit([[speakOnly('Tacos are close.'), say('should never run')]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat'] } });
  await updateAppSettings(k.ws, { voice: { silenceSeconds: 2 } });
  await tapAndSay(k, 'where-eat');
  assert.equal(k.requests.length, 1, 'one model call');
  assert.equal(k.platform.mic.isOpen(), false);
  // Her turn's end is its turn.end record; the speak's stored result says nothing of it (no `end`, which only the version before turn.end read).
  const [speak] = (await k.events(['tool.result'])).filter((/** @type {any} */ e) => e.data.name === 'speak');
  assert.equal('end' in speak.data, false);
  assert.equal((await k.events(['turn.end'])).length, 1);
});

test("classic: the window after a turn isn't a tap's: chatter goes through the gate and is written as such; it neither closes the window nor extends it, which ends that long after her last words", async (t) => {
  useClock(t);
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Let me check.' } }] }, { text: 'done' }]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat', 'yes', 'did you lock the car'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }, { toolCalls: [{ name: 'decide', input: { option: 'B' } }] }] } });
  await updateAppSettings(k.ws, { voice: { silenceSeconds: 100 } }); // 1 s here
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await until(() => k.agent.state.name === 'listening'); // she spoke, and listens
  const from = Date.now();
  await hear(k, 'gas-station'); // the answer
  await until(() => k.requests.filter((/** @type {any} */ r) => !String(r.system ?? '').startsWith('You make one quick decision')).length === 2);
  await until(() => !k.agent.busy);
  assert.equal(k.platform.mic.isOpen(), true, 'it listens after the turn');
  const wakes = (await k.events(['wake'])).length;
  await hear(k, 'first-one');
  while ((await k.events(['heard'])).length < 3) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await k.events(['wake'])).length, wakes, 'it woke no one');
  assert.equal((await k.events(['heard']))[2].data.dismissed, true);
  assert.equal(k.platform.mic.isOpen(), true, 'chatter closes nothing');
  await until(() => !k.platform.mic.isOpen(), 2000);
  assert.ok(Date.now() - from <= 1050, `${Date.now() - from} ms: chatter extends nothing`);
});

test("classic: the window after a turn, chatter back to back (talk radio, music): the line being said at its deadline is heard to its end, and the window closes there, with that line's verdict and the one before it still to come (changed by tap-ear-next: before, it closed at the first verdict past the deadline, in the middle of the line)", async (t) => {
  useClock(t);
  let gates = 0;
  /** @type {Record<number, () => void>} */
  const verdict = {};
  let slow = true; // the verdicts from the second on wait for the test, until it lets them all go
  const k = await agentKit([[{ toolCalls: [{ name: 'speak', input: { text: 'Let me check.' } }] }, { text: 'done' }]], {
    voice: { speechIn: ['m-hear'], hears: ['where should we eat', 'yes', 'la la', 'la la la'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }, ...[1, 2, 3].map(() => ({ toolCalls: [{ name: 'decide', input: { option: 'B' } }] }))] },
    hold: async (/** @type {any} */ c) => { if (c.model.providerId === 'model-d' && ++gates >= 2 && slow) await new Promise((r) => { verdict[gates] = () => r(undefined); }); },
  });
  await updateAppSettings(k.ws, { voice: { silenceSeconds: 60 } }); // 600 ms here (the setting takes 2 to 60)
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await until(() => k.agent.state.name === 'listening'); // she spoke, and listens
  const from = Date.now();
  await hear(k, 'gas-station'); // the answer
  await until(() => k.requests.filter((/** @type {any} */ r) => !String(r.system ?? '').startsWith('You make one quick decision')).length === 2);
  await until(() => !k.agent.busy);
  await hear(k, 'first-one'); // a line of the radio's: its verdict is slow
  await until(() => gates === 2);
  k.platform.mic.feed(cat(quiet(0.3), await clip('gas-station')), 16_000); // the next line begins
  await until(() => k.agent.speakingNow);
  await new Promise((r) => setTimeout(r, Math.max(0, from + 1100 - Date.now()))); // past the deadline
  assert.ok(k.platform.mic.isOpen(), 'the line being said is heard to its end');
  const ended = Date.now();
  k.platform.mic.feed(quiet(1), 16_000); // it ends, its verdict and the one before it still to come: the window closes there, for no verdict
  await until(() => !k.platform.mic.isOpen(), 300);
  assert.ok(Date.now() - ended <= 50, `${Date.now() - ended} ms: one line past the deadline, no more`);
  slow = false; // the line's verdict is asked only once the one before it is given: it isn't held either, or it would wait out its call's 30 s
  for (const n of Object.keys(verdict)) verdict[/** @type {any} */ (n)]();
  await idleAtOnce(k);
});

test('silenceSeconds: the default is 20, a saved value stays; a tap window and a question aloud keep 8 s', async () => {
  const { voiceSettings } = await import('../../src/core/voice/settings.js');
  assert.equal(voiceSettings({}).silenceSeconds, 20);
  assert.equal(voiceSettings({ voice: { silenceSeconds: 8 } }).silenceSeconds, 8);
  const { LIVE_ANSWER_S } = await import('../../src/core/koe/live.js');
  assert.equal(LIVE_ANSWER_S, 8);
});

// The fix pass: sleep closes the microphone only in a reply that also speaks, shows or asks.
/** Taps, lets her speak a question, and says a stray word into the window she listens in after it. @param {any} k */
async function strayInWindow(k) {
  k.agent.tap();
  await until(() => k.agent.state.name === 'listening');
  await hear(k, 'where-eat');
  await until(() => k.agent.state.name === 'listening' && k.requests.length === 1);
  await hear(k, 'gas-station'); // passes the gate: a word, maybe not for her
  await until(() => k.requests.length >= 2); // a reply whose call failed (already_told is no tool of hers alone) has one more step
  await until(() => !k.agent.busy);
}

test('classic: a stray word in the window answered with sleep alone keeps the window open, with no cue and no card, to the same deadline', async (t) => {
  useClock(t);
  const k = await agentKit([[speakOnly('Let me check.'), { toolCalls: [{ name: 'sleep', input: {} }] }]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat', 'mm'] } });
  await updateAppSettings(k.ws, { voice: { silenceSeconds: 100 } }); // 1 s here
  const from = Date.now();
  await strayInWindow(k);
  assert.equal(k.platform.mic.isOpen(), true, 'a sleep with nothing said does not close the window');
  assert.equal(k.agent.state.name, 'listening');
  assert.equal((await k.events(['wake'])).filter((/** @type {any} */ e) => e.data.kind === 'cue').length, 0, 'no "the user hasn\'t been answered"');
  assert.equal(k.requests.length, 2, 'one call for the stray word');
  assert.equal(k.notices.length, 0);
  await until(() => !k.platform.mic.isOpen(), 2000);
  assert.ok(Date.now() - from <= 1250, `${Date.now() - from} ms: the deadline is never extended`);
  assert.equal(k.notices.length, 0);
});

// A window line is one the window's microphone heard (spec §10.4); a tap that claims that microphone while its verdict is still to come makes it an ordinary line, which she owes an answer.
for (const claim of [false, true]) {
  test(`classic: a line in the window after she spoke, its verdict still to come, ${claim ? 'a tap claims the window: an ordinary line, so her sleep alone is cued and ends in a card' : 'no tap: a window line, so her sleep alone owes no cue and no card'}`, async (t) => {
    useClock(t);
    let release = () => {};
    const held = new Promise((r) => { release = () => r(undefined); });
    let armed = false;
    let judging = 0;
    const k = await agentKit([[speakOnly('Let me check.'), { text: 'done' }, { toolCalls: [{ name: 'sleep', input: {} }] }, { toolCalls: [{ name: 'sleep', input: {} }] }, { toolCalls: [{ name: 'sleep', input: {} }] }]], {
      voice: { speechIn: ['m-hear'], hears: ['where should we eat', 'yes', 'mm'], decide: [{ toolCalls: [{ name: 'decide', input: { option: 'A' } }] }] },
      hold: async (/** @type {any} */ c) => { if (armed && c.model.providerId === 'model-d') { judging++; await held; } },
    });
    await updateAppSettings(k.ws, { voice: { silenceSeconds: 100 } });
    const asked = () => k.requests.filter((/** @type {any} */ r) => !String(r.system ?? '').startsWith('You make one quick decision')).length;
    k.agent.tap();
    await until(() => k.agent.state.name === 'listening');
    await hear(k, 'where-eat');
    await until(() => k.agent.state.name === 'listening'); // she spoke, and listens
    await hear(k, 'gas-station'); // the answer
    await until(() => asked() === 2);
    await until(() => !k.agent.busy);
    assert.equal(k.platform.mic.isOpen(), true, 'the window after she spoke is open');
    armed = true;
    await hear(k, 'first-one'); // a line of the window's, its verdict held
    await until(() => judging === 1);
    if (claim) assert.equal(k.agent.tap(), 'listening', "a tap on the open window's microphone claims it");
    release();
    await idleAtOnce(k, 60_000);
    assert.equal(asked(), claim ? 4 : 3, claim ? 'the line, then the cue that she has not answered it' : 'the line, and no cue');
    assert.deepEqual(k.notices.map((/** @type {any} */ n) => n.title), claim ? ["Shiori didn't answer"] : []);
  });
}

test('classic: a real reply after the stray word is answered, and speak plus sleep closes the window', async (t) => {
  useClock(t);
  const k = await agentKit([[speakOnly('Let me check.'), { toolCalls: [{ name: 'sleep', input: {} }] }, say('It is open.')]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat', 'mm', 'is it open'] } });
  await updateAppSettings(k.ws, { voice: { silenceSeconds: 100 } });
  await strayInWindow(k);
  await hear(k, 'first-one');
  await until(() => k.requests.length === 3);
  await idleAtOnce(k);
  assert.ok(k.platform.log.some((/** @type {string} */ l) => l === 'play m-say:It is open.'), JSON.stringify(k.platform.log));
  assert.equal(k.notices.length, 0);
  assert.equal(k.platform.mic.isOpen(), false);
});

test('classic: speak with sleep in the window closes it; sleep with already_told does not', async (t) => {
  useClock(t);
  const spoke = await agentKit([[speakOnly('Let me check.'), say('Right.')]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat', 'mm'] } });
  await updateAppSettings(spoke.ws, { voice: { silenceSeconds: 100 } });
  await strayInWindow(spoke);
  assert.equal(spoke.platform.mic.isOpen(), false, 'speak plus sleep closes');
  const told = await agentKit([[speakOnly('Let me check.'), { toolCalls: [{ name: 'already_told', input: {} }, { name: 'sleep', input: {} }] }]], { voice: { speechIn: ['m-hear'], hears: ['where should we eat', 'mm'] } });
  await updateAppSettings(told.ws, { voice: { silenceSeconds: 100 } });
  await strayInWindow(told);
  assert.equal(told.platform.mic.isOpen(), true, 'a redundant note keeps the window');
});

// mic-own-next (spec §10.4: every microphone has one end, set as it opens): a line in the window after she spoke wakes her and makes the microphone her turn's, with
// the window's own end, her last words plus Listen for an answer; before, it stayed open through her silent work until she spoke or her turn ended.
test("classic: a line in the window after she spoke wakes her, then her long silent lookup: the microphone closes at the window's own end, 20 s from her words (1065-c)", async (t) => {
  useClock(t);
  /** @type {() => void} */
  let release = () => {};
  const held = new Promise((r) => { release = () => r(undefined); });
  let calls = 0;
  const lookup = { toolCalls: [{ name: 'list', input: { path: '/trip/' } }] };
  const k = await agentKit([[speakOnly('Where to?'), { toolCalls: [{ name: 'sleep', input: {} }] }, lookup, { toolCalls: [{ name: 'sleep', input: {} }] }]], {
    voice: { speechIn: ['m-hear'], hears: ['to the coast', 'and lunch', 'a second thought'] }, hold: async () => { if (++calls === 3) await held; },
  });
  const at = (/** @type {number} */ t0, /** @type {number} */ s) => new Promise((r) => setTimeout(r, Math.max(0, t0 + s * k.agent.secondMs - Date.now())));
  const dockAndMic = () => `${k.agent.state.name}${k.agent.state.work ? `[${k.agent.state.work}]` : ''} mic=${k.platform.mic.isOpen() ? 'open' : 'closed'}`;
  k.agent.send('Plan the day');
  await until(() => k.platform.log.at(-1) === 'mic open', 20_000);
  const t0 = Date.now(); // her listening opens as her words end: the window after she spoke runs to 20 s from here
  await at(t0, 2);
  await hear(k, 'where-eat'); // the answer; she sleeps, and her microphone becomes the window after she spoke
  await until(() => calls === 2 && !k.agent.busy, 20_000);
  assert.equal(dockAndMic(), 'listening mic=open', 'the window after she spoke');
  await at(t0, 6);
  await hear(k, 'gas-station'); // a line in the window wakes her
  await until(() => calls === 3, 20_000);
  await at(t0, 19);
  assert.equal(dockAndMic(), 'thinking[Thinking…] mic=open', 'she works, inside the window');
  await at(t0, 21);
  assert.equal(dockAndMic(), 'thinking[Thinking…] mic=closed', "the window's own end closed it: the waking line moved nothing");
  await at(t0, 60);
  await hear(k, 'first-one'); // a second thought, with nothing listening
  release();
  await idleAtOnce(k, 60_000);
  const marks = k.requests.flatMap((/** @type {any} */ r) => r.messages.at(-1).parts.filter((/** @type {any} */ x) => x.type === 'text' && /^\[heard/.test(x.text)).map((/** @type {any} */ x) => x.text));
  assert.deepEqual(marks, ['[heard]'], 'the waking line reached her; the second thought was not heard');
  assert.deepEqual(k.platform.log.filter((/** @type {string} */ l) => l.startsWith('mic ')), ['mic open', 'mic close'], 'one microphone throughout');
});
