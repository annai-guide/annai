// Helpers for Koe live's tests (K5): Shiori as two halves with a realtime model, at the stand-in Gemini Live server.
import assert from 'node:assert/strict';
import { agentKit, idleAtOnce } from './agent-kit.js';
import { clip, quiet, cat } from './voice-kit.js';
import { startRealtimeServer } from '../fakes/realtime-server.js';

export const sleep = { toolCalls: [{ name: 'sleep', input: {} }] };
/** Voice-like 24 kHz 16-bit PCM, seconds long. @param {number} [seconds] */
export const tone = (seconds = 0.6) => new Uint8Array(Int16Array.from({ length: Math.round(24_000 * seconds) }, (_, i) => Math.round(6000 * Math.sin(i / 9))).buffer);

/** A reply still arriving, for one spread into a turn: its first 2 s of sound come at once, the rest 4 s later, so a drop meanwhile cuts it (one all made is said to its end: live.js #closed). */
export const ARRIVING = { gap: { at: 96_000, ms: 4000 } };
/**
 * Shiori as two halves with a realtime model (m-live) first in Koe's list, at a stand-in Gemini Live server
 * that answers with turns; a voice (on unless voice says otherwise), and Kokoro's scripts. The quiet spell that closes a session is the
 * setting's longest, 300 s: 3 s on the agent's 10 ms second (agentKit), not the default's 300 ms, which an event-loop stall of a loaded host
 * (200 to 400 ms) could run out while a test waits on something else. A test about the spell itself gives its own (voice.closeAfterSeconds). A session that a
 * reminder or a note opened closes after a shorter window (answerSeconds): 1 s here for the same stall, not 80 ms, and well inside the 3 s that
 * some tests wait for that close. A test about the window sets its own.
 * @param {any[]} turns @param {{ pace?: number, kokoro?: any[], koe?: any, voice?: any, live?: any, agent?: any, open?: boolean, ready?: Promise<void>, server?: { closeWith?: { code: number, reason: string }, onText?: { match: RegExp, turn: any }, holdSetup?: (n: number) => Promise<unknown> | undefined, endEchoMs?: number }, hold?: (c: any) => Promise<unknown> }} [o]
 *   server: the stand-in's options; hold: agentKit's, before each scripted model call
 */
export async function liveKit(turns, o = {}) {
  const server = await startRealtimeServer({ flavour: o.live?.type === 'openai-realtime' ? 'openai' : 'gemini', turns, pace: o.pace ?? 0.05, ...o.server });
  /** @type {Awaited<ReturnType<typeof agentKit>>} */
  let k;
  try {
    k = await agentKit(o.kokoro ?? [{ rules: [{ match: '.', reply: sleep }] }], {
      live: { origin: server.origin, ...o.live }, koe: o.koe, agent: o.agent, voice: { speechIn: ['m-hear'], closeAfterSeconds: 300, ...o.voice }, open: o.open, ready: o.ready, hold: o.hold,
    });
    // Bounded by idleAtOnce's 2000 ms: this first wait took at most 47.8 ms over 1530 waits in the 25 files that use the kit (2.3 ms at light load,
    // 47.8 ms at a load average of about 155; test-waits-next's review, 2026-11-22). A wait that never ends would keep the server open, and the run with it.
    if (!o.ready) await idleAtOnce(k);
  } catch (e) {
    // A kit that can't be built lets go of its agent and its server, or the open socket keeps the run from ending.
    k?.agent.hush('away');
    await server.stop();
    throw e;
  }
  k.agent.live.answerSeconds = 100;
  return { ...k, server, done: async () => { k.agent.hush('away'); await server.stop(); } };
}
/** @param {any} k @param {string} [state] the live.session entries, or those in one state */
export const lives = async (k, state) => (await k.events(['live.session'])).filter((/** @type {any} */ e) => !state || e.data.state === state);
/** The instruction blocks Kokoro got. @param {any} k */
export const blocks = async (k) => (await k.events(['halves'])).map((/** @type {any} */ e) => e.data.state);
/** What the stand-in got, of one kind. @param {any} k @param {string} key */
export const got = (k, key) => k.server.received().filter((/** @type {any} */ m) => m[key]);
/** The text turns it got. @param {any} k */
export const texts = (k) => got(k, 'clientContent').flatMap((/** @type {any} */ m) => m.clientContent.turns.flatMap((/** @type {any} */ t) => t.parts.filter((/** @type {any} */ p) => p.text).map((/** @type {any} */ p) => p.text)));
/** Waits for an async condition. The limit only ends a test that is failing, so it is long enough for a starved CPU. @param {() => Promise<boolean>} fn */
export async function soon(fn, ms = 60_000) {
  const end = Date.now() + ms;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error(`still waiting after ${ms} ms`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
/**
 * The user says one of the speech clips into the microphone, as soon as she listens: the dock says so only once the microphone is open,
 * which is checked here (words said to a closed one would be heard by no one). @param {any} k @param {string} name
 */
export const say = async (k, name) => {
  assert.ok(k.platform.mic.isOpen(), 'she listens only once the microphone is open');
  k.platform.mic.feed(cat(quiet(0.3), await clip(name), quiet(1)), 16_000);
};

