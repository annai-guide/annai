// Koe live: after a resume she goes on by herself and that turn never gets its turnComplete; the traveller asks something by voice, which cuts it. All of it was made, so the sound that comes next is her next turn's
// (live.js #on): her answer is played and written. It matters where the provider sends no `interrupted` for the old turn as they speak (the stand-in sends none for a turn with no end; real Gemini's way here was not run).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone, say } from './koe-live-kit.js';
import { wait, silences } from './live-flight-kit.js';

const asleep = { toolCalls: [{ name: 'sleep', input: {} }] };
const ON = 'The museum is open until five today.';
const NEXT = 'The bay is ten minutes further on.';
/** @param {any} k */
const drop = (k) => k.server.close(1001, 'Connection lost.');
/** @param {any} k */
const back = (k) => soon(async () => k.server.connections().length === 2 && k.server.openCount() === 1 && k.agent.live.state === 'open', 10_000);
/** @param {any} k */
const hers = async (k) => (await k.events(['out.speak'])).filter((/** @type {any} */ e) => e.data.live).map((/** @type {any} */ e) => e.data.text);

const NOEND = { noEnd: true };
const CARD = { name: 'show', args: { card: { title: 'The bay', text: 'Ten minutes further on.' } } };
for (const [name, end, reply, answer] of /** @type {[string, any, any, any][]} */ ([
  ['no turnComplete', NOEND, { said: NEXT, audio: tone(0.5) }, { played: 1, written: true, cards: 0 }],
  ['control: turnComplete as usual', {}, { said: NEXT, audio: tone(0.5) }, { played: 1, written: true, cards: 0 }],
  ['no turnComplete, and a lookup of that turn still runs', { ...NOEND, tool: { name: 'list', args: { path: '/trip/' } } }, { said: NEXT, audio: tone(0.5) }, { played: 1, written: true, cards: 0 }],
  ['no turnComplete, and her answer is a card alone', NOEND, { tool: CARD }, { played: 0, written: false, cards: 1 }],
])) {
  test(`Koe live, ${name}: she goes on after a resume, the traveller asks by voice: they hear the answer`, async () => {
    const k = await liveKit([
      { said: 'Let me check.', audio: tone(0.4), tool: { name: 'list', args: { path: '/trip/' } }, endAt: 500, andThen: true },
      { said: ON, audio: tone(0.5), delayMs: 3000 }, // owed on the first connection, lost with it
      { heard: 'And the bay?', ...reply },
    ], { pace: 1, koe: { type: [asleep, asleep, asleep] } });
    try {
      k.platform.streamSpeed = 1;
      await k.voice.unlock();
      k.agent.tap();
      await until(() => k.agent.live.listening, 3000);
      await k.agent.send('Is the museum open?'); // typed here only so her lookup line starts at once: a spoken first question waits 1.2 real s, past this kit's 1 s rule
      await soon(async () => k.server.ended() === 1 && (await hers(k)).length === 1, 10_000); // her lookup line, its call answered: the wait for what she says after it
      drop(k);
      await back(k);
      await wait(200);
      let release = () => {};
      if (end.tool) { // her lookup runs until the test ends
        const call = k.agent.koe.liveCall.bind(k.agent.koe);
        const gate = new Promise((r) => { release = () => r(undefined); });
        k.agent.koe.liveCall = async (/** @type {any} */ e, /** @type {any[]} */ ...a) => { if (e.name === 'list') await gate; return call(e, ...a); };
      }
      k.server.goOn({ said: ON, audio: tone(0.6), ...end });
      await wait(1100); // her sound has played out: the microphone hears again
      assert.ok(k.platform.streams.length === 2, 'she went on by herself');
      const heard = k.platform.streams.length;
      await say(k, 'where-eat');
      await wait(2500); // past the 8-second rule (1 s here)
      release();
      await idleAtOnce(k);
      assert.deepEqual({ played: k.platform.streams.length - heard, written: (await hers(k)).includes(NEXT), cards: (await k.events(['out.show'])).length, silent: (await silences(k)).map((m) => m.replace(/.*seconds/, '').trim()) },
        { ...answer, silent: [] }, 'her answer to the second question reaches them, and is taken as one');
    } finally {
      await k.done();
    }
  });
}
