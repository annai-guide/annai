import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agentKit, until, idleAtOnce } from './agent-kit.js';
import { TELL_RECAP } from '../../src/core/after/recap.js';

test('asked to tell the recap, Shiori reads it and says it aloud, even with voice off; the tap is the user\'s, so budgets don\'t hold it (spec §13, choice 6)', async () => {
  const k = await agentKit([{
    rules: [{
      match: "asked to hear the trip's recap",
      reply: { toolCalls: [{ name: 'read', input: { path: '/trip/recap.md' } }] },
      then: { toolCalls: [{ name: 'speak', input: { text: 'Friday began at Bixby Bridge.' } }, { name: 'sleep', input: {} }] },
    }],
  }], { voice: { mode: 'off' } });
  await k.ws.write(k.trip, '/recap.md', '# Big Sur\n\nFriday began at Bixby Bridge.\n', { author: 'shiori' });
  const { updateAppSettings } = await import('../../src/core/settings.js');
  await updateAppSettings(k.ws, { shiori: { budgets: { wakesPerHour: 1 } } });
  await k.agent.wake({ kind: 'trigger', text: 'something fired' }); // uses the hour's one wake
  await idleAtOnce(k);
  await k.agent.wake({ kind: 'recap', aloud: true, text: TELL_RECAP });
  await idleAtOnce(k);
  assert.ok(k.said.includes('Friday began at Bixby Bridge.'), k.said.join(' | '));
  const [speak] = (await k.events(['out.speak'])).slice(-1);
  assert.equal(speak.data.voice, true);
  const wake = (await k.events(['wake'])).at(-1);
  assert.deepEqual(wake.data.reasons.map((/** @type {any} */ r) => r.kind), ['recap']);
  assert.equal(k.voice.on, false); // the voice setting itself didn't change
});

// What she passes on to Kokoro comes back as text where voice is off, so the words she is woken with keep it with her (measured with a model, not here).
test('the tap tells her that she alone can say it aloud: to read the recap herself, now, and pass it on to nobody', () => {
  assert.match(TELL_RECAP, /only you can say it aloud\. Read \/trip\/recap\.md yourself, now, and tell it to them with speak/);
  assert.match(TELL_RECAP, /; don't pass it on\.$/);
});

test('told aloud with voice mode off, she speaks but never opens the microphone (spec §10.5, §6.2: review 5)', async () => {
  const k = await agentKit([[
    // Two lines in one reply: both are said. No sleep: with voice on she would listen now.
    { toolCalls: [{ name: 'speak', input: { text: 'Friday began at Bixby Bridge.' } }, { name: 'speak', input: { text: 'It ended in Cambria.' } }] },
    { toolCalls: [{ name: 'ask', input: { question: 'Hear about Saturday?', options: ['Yes', 'No'] } }] },
    { toolCalls: [{ name: 'sleep', input: {} }] },
  ]], { voice: { mode: 'off' } });
  await k.agent.wake({ kind: 'recap', aloud: true, text: TELL_RECAP });
  await until(() => k.agent.state.name === 'waiting'); // the question waits for a tap, as with voice off
  k.agent.answer((await k.events(['out.ask']))[0].data.id, 'No');
  await idleAtOnce(k);
  assert.deepEqual(k.said, ['Friday began at Bixby Bridge.', 'It ended in Cambria.']);
  assert.equal(k.platform.opens, 0);
  assert.ok(!k.platform.sessions.includes('play-and-record'), k.platform.sessions.join(', '));
  const result = (await k.events(['tool.result'])).filter((e) => e.data.name === 'speak').at(-1);
  assert.match(result.data.content, /Voice mode is off, so you didn't listen; the user may type\. Call sleep when you have told it all\.$/);
});
