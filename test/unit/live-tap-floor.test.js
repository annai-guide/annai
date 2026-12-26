// What a tap gives the traveller on Koe · Live, besides stopping her: the quiet spell runs from it, their first word goes before what waits, counted from when the microphone hears them, and a soft
// voice counts for a while. Lines and places are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { until, idleAtOnce } from './agent-kit.js';
import { liveKit, soon, tone, texts } from './koe-live-kit.js';
import { hum, quiet, cat } from './voice-kit.js';
import { NOTE, FOR_USER, tell, wait } from './live-flight-kit.js';
import { updateAppSettings } from '../../src/core/settings.js';
import { ProviderError } from '../../src/core/llm/contract.js';

const RATE = 16_000;
const FUEL = { said: FOR_USER, audio: tone(0.3) };
const notes = (/** @type {any} */ k) => texts(k).filter((t) => t.includes(NOTE)).length;

for (const how of ['a reminder opened, in its short window after it', 'they opened, near the end of its quiet spell']) {
  test(`a tap on a session that listens already, one ${how}: the quiet spell runs from the tap`, async () => {
    const reminder = how.startsWith('a reminder');
    const k = await liveKit([{ said: 'The sun sets in half an hour.', audio: tone(0.1) }], { agent: { secondMs: 100 } }); // the window after a reminder is 0.6 s here, the spell 1 s
    try {
      await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 10 } });
      k.agent.live.answerSeconds = 6;
      await k.voice.unlock();
      if (reminder) {
        await k.agent.wake({ kind: 'trigger', text: 'Sunset in 30 minutes' });
        await soon(async () => (await k.events(['out.speak'])).length === 1);
      } else k.agent.tap();
      await until(() => k.agent.live.listening, 3000);
      await wait(reminder ? 400 : 750);
      assert.equal(k.agent.tap(), 'listening');
      const tapped = Date.now();
      await until(() => k.agent.live.state === 'closed', 3000);
      assert.ok(Date.now() - tapped >= 900, `it closed ${Date.now() - tapped} ms after the tap, its spell being 1000`);
    } finally {
      await k.done();
    }
  });
}

for (const how of ['kept at a Stop, and a tap that opens a session', 'on its way in, and a tap while the session it opened still connects']) {
  test(`a note ${how}, 2.6 s in connecting: the note goes in 2 s after the microphone hears them, not as the session comes up`, async () => {
    const stop = how.startsWith('kept');
    const slow = stop ? 1 : 0; // which connection takes its time
    const k = await liveKit([...(stop ? [{ said: 'Breakfast is at seven thirty, then the falls at nine forty five.', audio: tone(6) }] : []), FUEL], { agent: { secondMs: 1000 }, pace: 1, server: { holdSetup: (/** @type {number} */ n) => wait(n === slow ? 2600 : 0) } });
    try {
      await k.voice.unlock();
      k.platform.streamSpeed = 1;
      if (stop) {
        k.agent.send('Read me my plan.');
        await until(() => k.platform.streams.length === 1, 6000);
        await tell(k);
        await wait(300);
        k.agent.stop();
        assert.equal(k.agent.live.state, 'closed');
        await wait(100); // her voice has faded out
      } else {
        await tell(k);
        await until(() => k.agent.live.state === 'opening', 2000);
      }
      assert.equal(k.agent.tap(), 'listening');
      await until(() => k.agent.live.listening, 6000);
      const hears = Date.now();
      assert.equal(notes(k), 0, 'not as the session came up');
      await soon(async () => notes(k) === 1, 6000);
      assert.ok(Date.now() - hears >= 1900 && Date.now() - hears < 3000, `it went in ${Date.now() - hears} ms after the microphone opened`);
    } finally {
      await k.done();
    }
  });
}

for (const takes of [1500, 2600]) { // one quicker than the 2 s from the tap, and one slower
  const after = takes === 1500; // a note that comes once it hears them, within those 2 s
  test(`a tap on a session she speaks in with no microphone, a note comes ${after ? 'just after' : 'while'} one that takes ${takes} ms opens: their 2 s run from when it hears them`, async () => {
    const k = await liveKit([{ said: 'Breakfast is at seven thirty, then the falls at nine forty five.', audio: tone(6) }, FUEL], { agent: { secondMs: 1000 }, pace: 1 });
    try {
      await k.voice.unlock();
      k.platform.streamSpeed = 1;
      const open = k.platform.mic.open.bind(k.platform.mic);
      k.platform.mic.open = async (/** @type {any} */ o) => { await wait(takes); return open(o); }; // a slow microphone
      k.agent.send('Read me my plan.');
      await until(() => k.platform.streams.length === 1, 6000);
      await wait(500);
      assert.equal(k.agent.tap(), 'cut');
      if (!after) await tell(k);
      await until(() => k.agent.live.listening, 6000);
      const hears = Date.now();
      if (after) await tell(k);
      await soon(async () => notes(k) === 1, 6000);
      assert.ok(Date.now() - hears >= 1900 && Date.now() - hears < 3000, `it went in ${Date.now() - hears} ms after the microphone opened`);
    } finally {
      await k.done();
    }
  });
}

test('a tap while a session connects that never comes up starts no quiet spell: what a Stop kept for the next session stays kept', async () => {
  const k = await liveKit([{ said: 'Breakfast is at seven thirty, then the falls at nine forty five.', audio: tone(6) }], { agent: { secondMs: 100 }, pace: 1 });
  try {
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 10 } }); // the spell: 1 s here
    await k.voice.unlock();
    k.platform.streamSpeed = 1;
    k.agent.send('Read me my plan.');
    await until(() => k.platform.streams.length === 1, 6000);
    await tell(k);
    await wait(300);
    k.agent.stop();
    await idleAtOnce(k, 4000);
    k.llm.live = async () => { await wait(500); throw new ProviderError('unreachable', 'No link.'); };
    await k.agent.wake({ kind: 'trigger', text: 'Sunset in 30 minutes' }); // annai opens one to say it
    await until(() => k.agent.live.state === 'opening', 3000);
    assert.equal(k.agent.tap(), 'listening');
    await until(() => k.agent.live.state === 'closed', 3000);
    await wait(1500);
    assert.deepEqual((await k.events(['reminder'])).map((/** @type {any} */ e) => e.data.text), [], 'the note waits for the next session, on no card');
  } finally {
    await k.done();
  }
});

test('a tap whose session could not open gives no later one its lift: in a session a note opens, sound softer than their voice begins no turn', async () => {
  const k = await liveKit([FUEL], { agent: { secondMs: 100 } });
  try {
    await updateAppSettings(k.ws, { voice: { closeAfterSeconds: 300 } });
    k.agent.live.answerSeconds = 600;
    await k.voice.unlock();
    k.server.goDead('refused');
    k.agent.tap();
    await until(() => Boolean(k.agent.live.tapping), 1000);
    assert.equal(await k.agent.live.tapping, 'failed');
    await idleAtOnce(k, 6000);
    k.server.goDead('works');
    k.agent.live.level.heard(-5); // their voice is known, louder than what follows
    k.agent.live.level.heard(-5);
    await tell(k);
    await until(() => k.agent.live.listening, 6000);
    await soon(async () => (await k.events(['out.speak'])).length === 1);
    await idleAtOnce({ agent: k.agent.live });
    k.platform.mic.feed(cat(quiet(1.5, 0.006), hum(0.6, 0.02), quiet(1, 0.006)), RATE); // soft music
    await wait(300);
    assert.deepEqual((await k.events(['live.turn'])).filter((/** @type {any} */ e) => !['kept', 'dropped'].includes(e.data.end)), []);
  } finally {
    await k.done();
  }
});
