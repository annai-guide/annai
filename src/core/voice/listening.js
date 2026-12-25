import { record } from './recorder.js';
import { newId } from '../scopes.js';

/**
 * A listening session (spec §10.2): start, stop, and a stream of segments. Recording opens the
 * microphone and the end-of-sentence detector cuts what it hears into segments; phone dictation
 * gives the words itself. They can't run together. When dictation fails, the session records from
 * the next segment on, or with nothing to hear a recording ends with that error (§10.3). A session never decides to stop listening: its owner does.
 * @typedef {import('./resolve.js').Heard} Heard
 * @param {{ platform: import('./platform.js').VoicePlatform, kind: 'record' | 'dictation', records?: boolean, pauseMs: number, lang?: string, now?: () => number, recording?: { type: string, format: string },
 *   onSegment: (h: Heard) => void, onSpeech?: () => void, onQuiet?: () => void, onLevel?: (x: number) => void,
 *   onError: (e: Error) => void, onSwitch?: (e: Error) => void }} c
 *   records: false when nothing would hear a recording; onQuiet: what began like speech wasn't (a click); onSwitch: dictation failed
 * @returns {Promise<{ readonly kind: 'record' | 'dictation', stop(): void }>}
 */
export async function listen(c) {
  const now = c.now ?? Date.now;
  /** @type {{ close(): void } | null} */
  let running = null;
  /** @type {'record' | 'dictation'} */
  let kind = c.kind;
  let stopped = false;
  const recording = async () => {
    kind = 'record';
    const r = await record({
      mic: c.platform.mic, pauseMs: c.pauseMs, now, recording: c.recording, onSpeech: c.onSpeech, onDiscard: c.onQuiet, onLevel: c.onLevel, onError: c.onError,
      onSegment: (s) => c.onSegment({ id: s.id, source: 'mic', audio: s.audio, ms: s.ms, at: s.at, ...(s.encoded ? { encoded: s.encoded } : {}) }),
    });
    if (stopped) r.close();
    else running = r;
  };
  if (kind === 'dictation') {
    /** Speech it reported that neither words nor a quiet have answered: its failing ends it, or the owner would hear someone speaking for good. */
    let began = false;
    running = c.platform.dictation.open({
      lang: c.lang,
      onSpeech: () => { began = true; c.onSpeech?.(); },
      onQuiet: () => { began = false; c.onQuiet?.(); },
      onSegment: (text) => { began = false; c.onSegment({ id: newId('s'), source: 'dictation', text, ms: 0, at: now() }); },
      onError: (e) => {
        if (stopped) return;
        running?.close();
        running = null;
        if (began) c.onQuiet?.();
        c.onSwitch?.(e);
        if (c.records === false) return c.onError(e);
        recording().catch((err) => {
          if (!stopped) c.onError(err); // a failed open after a Stop is nobody's: its owner's next microphone is not this one to close
        });
      },
    });
  } else {
    await recording();
  }
  return {
    get kind() {
      return kind;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      running?.close();
      running = null;
    },
  };
}
