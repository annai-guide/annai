import { h, crumb, linkIn, t, tc, settled, savedField, savedRadios, savedCheck, numberIn } from '../dom.js';
import { seconds, numField, list, sentences, asSentence, speaksScreens } from '../format.js';
import { readAppSettings, updateAppSettings } from '../../core/settings.js';
import { shownSettings } from '../../core/shown.js';
import { voiceSettings } from '../../core/voice/settings.js';
import { modelOf, modelNames } from '../../core/llm/config.js';
import { sample, speechProblem, listenHere } from '../speech-check.js';
import { shownWithoutSecrets } from '../../core/agent/net.js';
import { whereHeard, whereSaid, liveProviders } from '../../core/voice/where.js';
import { PROVIDERS_KEEP } from '../privacy.js';

/** @param {string} title @param {...any} children */
const section = (title, ...children) => h('section', { class: 'panel', 'aria-label': title }, h('h2', { class: 'section', text: title }), ...children);

/**
 * Settings → Voice (spec §10, §16.2): Shiori's voices and the browser voice, and listening, each
 * with a test. The speech lists themselves are on the Models screen.
 * @param {any} ctx
 */
export async function renderVoice(ctx) {
  await ctx.llm.ready;
  const voice = ctx.voice;
  const app = await readAppSettings(ctx.ws);
  const s = voiceSettings(app);
  const entries = await voice.outEntries();
  const synth = voice.platform?.synth;
  const cfg = await ctx.llm.config();
  // The tests' models, by their provider's name too.
  const names = modelNames(cfg);
  const languages = await voice.languages();
  // What this phone makes and plays (spec §10.6), for the device checks.
  const records = (voice.platform?.encoder?.records?.() ?? []).map((/** @type {any} */ r) => r.format);
  // The formats' names are codes, a developer's words.
  const [made, played] = [list(await voice.makes(), 'plain'), list(voice.plays(), 'plain')];
  const formats = records.length
    ? t`Speech leaves this phone in the smallest format each service takes. Made here: ${made} (recorded: ${list(records, 'plain')}). Played here: ${played}.`
    : t`Speech leaves this phone in the smallest format each service takes. Made here: ${made}. Played here: ${played}.`;
  /** Where your voice goes (spec §11.7), one entry a row. @param {import('../../core/voice/where.js').Where[]} rows */
  const whereRows = (rows) => rows.map((r) => h('li', {}, h('strong', { text: r.name }), h('p', { class: 'sub', text: r.where })));
  const heardWhere = h('ol', { class: 'where' }, ...whereRows(whereHeard(cfg, { dictation: Boolean(voice.platform?.dictation.available()) })));
  const saidWhere = h('ol', { class: 'where' });
  /** Saves a voice setting and works out the voice again. @param {Record<string, any>} change */
  const save = async (change) => {
    await updateAppSettings(ctx.ws, { voice: change });
    await voice.refresh();
  };
  const modeStatus = h('p', { class: 'sub', role: 'status', text: voice.on ? t`Voice is on.` : t`Voice is off.` });
  const mode = savedRadios(tc('voice mode')`Voice`, [['on', t`On`], ['off', t`Off`]], s.mode, async (m) => {
    await voice.choose(m);
    modeStatus.textContent = voice.on ? t`Voice is on.` : t`Voice is off.`;
  });
  const silence = h('input', { id: 'voice-silence', inputmode: 'numeric', value: numField(s.silenceSeconds) });
  const firstWords = h('input', { id: 'voice-first-words', inputmode: 'numeric', value: numField(s.firstWordsSeconds) });
  // What she says shows on the screen unless switched off here; it lives with the Shiori settings.
  const showWords = savedCheck(t`Show what she says`, shownSettings(app).showWords, (on) => updateAppSettings(ctx.ws, { shiori: { showWords: on } }));
  const clips = savedCheck(t`Keep voice clips`, s.keepClips, (on) => save({ keepClips: on }));
  // Koe live (K5): where a live session's audio goes, said plainly; its quiet spell, and whether speaking cuts her off.
  const live = liveProviders(cfg);
  const closeAfter = h('input', { id: 'voice-close-after', inputmode: 'numeric', value: numField(s.closeAfterSeconds) });
  // One setting, on by default: on a phone that can keep its screen on.
  const awake = ctx.awake?.available ? savedCheck(t`Keep the screen on while GPS is on or Shiori is working`, ctx.awake.chosen, (on) => ctx.awake.choose(on)) : null;
  const bargeIn = savedCheck(t`Cut her off by speaking`, s.bargeIn, (on) => save({ bargeIn: on }));
  // Only where annai can set the audio session (Safari's), the one place it does anything (spec §10.1).
  const music = voice.platform?.mixes?.() ? savedCheck(t`Keep my music playing`, s.keepMusic, (on) => save({ keepMusic: on })) : null;

  const sayStatus = h('p', { class: 'sub', role: 'status' });
  const sayButton = h('button', {
    class: 'btn pri', type: 'button',
    onclick: async () => {
      voice.unlock(); // inside the tap, before any await: an iPhone plays sound only from a tap (spec §10.1)
      sayButton.disabled = true;
      sayStatus.textContent = t`Speaking…`;
      await settled(); // the speed or pause just typed is saved first
      try {
        const words = sample(speaksScreens(await readAppSettings(ctx.ws)));
        ctx.agent.makeWay(null); // Koe's live voice, if she is talking, gives way first
        const r = await voice.say(words, { test: true }); // no bar (Speaker.begin)
        // A provider's own words may hold a key (spec §9.9): speechProblem blanks them, as in a model's Test. Each voice that failed says why.
        sayStatus.textContent = r.failed === 'blocked' ? t`This browser didn't let annai play sound yet. Tap anywhere on the page, then try again.`
          : await shownWithoutSecrets(ctx.store, sentences(...await Promise.all(r.failedVoices.map(async (/** @type {any} */ f) => asSentence(t`${names(f.name)} couldn't speak: ${await speechProblem(ctx.store, f.error, true)}`))),
            r.failed ? t`No voice could speak. The Trace shows what each voice answered; check them in Settings → Models.`
              : r.voices.length ? t`Spoken by ${r.voices.map(names).reduce((/** @type {string} */ a, /** @type {string} */ b) => tc('one voice, then the next')`${a}, then ${b}`)}.` : ''));
      } catch (e) {
        sayStatus.textContent = await speechProblem(ctx.store, e, true);
      } finally {
        sayButton.disabled = false;
      }
    },
  }, t`Test the voice`);

  const pick = h('select', { id: 'voice-browser' });
  // Her voice's row says whether the voice picked speaks on this phone (spec §11.7).
  const drawSaid = () => saidWhere.replaceChildren(...whereRows(whereSaid(cfg, { browser: Boolean(synth?.available()), languages, voiceOf: (locale) => voice.browserVoice(pick.value, locale) })));
  const fill = () => {
    const chosen = pick.value || s.browserVoice;
    pick.replaceChildren(h('option', { value: '', text: t`Automatic: one on this phone when there is one` }),
      ...(synth?.voices() ?? []).map((/** @type {any} */ v) => h('option', { value: v.id, text: v.local ? t`${v.name} (${v.lang})` : t`${v.name} (${v.lang}, online)` })));
    pick.value = chosen;
    drawSaid();
  };
  fill();
  pick.addEventListener('change', drawSaid);
  // The browser loads its voices a moment after the page opens.
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.addEventListener('voiceschanged', fill, { once: true });
  const rate = h('input', { id: 'voice-rate', inputmode: 'decimal', value: numField(s.rate) });
  const pause = h('input', { id: 'voice-pause', inputmode: 'numeric', value: numField(s.pauseMs) });
  const meter = h('meter', { min: '0', max: '1', value: '0', 'aria-label': t`How loud the microphone hears you` });
  const micStatus = h('p', { class: 'sub', role: 'status' });
  const micButton = h('button', {
    class: 'btn pri', type: 'button',
    onclick: async () => {
      micButton.disabled = true;
      micStatus.textContent = t`Say something…`;
      await settled();
      const off = voice.onLevel((/** @type {number} */ x, /** @type {string} */ who) => { if (who === 'you') meter.value = x; });
      try {
        const seg = await listenHere(voice, { seconds: 15, onSpeech: () => { micStatus.textContent = t`Hearing you…`; } });
        if (!seg) {
          micStatus.textContent = seg === null ? t`Nothing was heard in 15 seconds. Check that the microphone is on and that no other app is using it, then try again.` : '';
          return;
        }
        const lines = [t`Heard ${seconds(seg.ms, 'long')} of speech.`];
        const [first] = await voice.transcribers();
        if (first) {
          micStatus.textContent = sentences(lines[0], t`Writing it down…`);
          const text = await voice.transcribe(seg, first);
          const rec = (await ctx.llm.config()).models[first];
          const name = rec ? names(modelOf(rec).name) : first;
          lines.push(text ? t`${name} heard: "${text}"` : t`${name} heard speech but wrote nothing down.`);
        } else {
          lines.push(t`Add a transcription model in Settings → Models to see the words.`);
        }
        micStatus.textContent = sentences(...lines);
      } catch (e) {
        micStatus.textContent = await speechProblem(ctx.store, e); // a provider's own reason may hold a key
      } finally {
        off();
        meter.value = 0;
        micButton.disabled = false;
      }
    },
  }, t`Test the microphone`);

  const models = t`Settings → Models`;
  return h('div', { class: 'screen' },
    h('p', { class: 'crumbs' }, crumb('#/settings', t`Settings`)),
    h('h1', { class: 'title', text: tc('screen')`Voice` }),
    h('p', { class: 'sub', text: t`How Shiori speaks and hears you. Which voices and which transcription models she uses, and in what order, is in Settings → Models.` }),
    section(t`On or off`,
      h('p', { class: 'sub', text: t`On: Shiori speaks aloud and listens for your answer. Off: she writes. A tap on Shiori always turns voice on until that exchange ends; the keyboard button is how to type. With GPS on, voice is on while driving. It goes off by itself when a drive ends or headphones disconnect. The chip on the dock changes it too.` }),
      mode, modeStatus,
      h('div', { class: 'row' },
        savedField(t`Listen for an answer (seconds)`, silence, () => numberIn(silence, 2, 60, t`Listen for 2 to 60 seconds.`, { whole: true, need: true }), (n) => save({ silenceSeconds: n })),
        savedField(t`Wait for her first words (seconds)`, firstWords, () => numberIn(firstWords, 5, 120, t`Wait 5 to 120 seconds.`, { whole: true, need: true }), (n) => save({ firstWordsSeconds: n }))),
      music?.el,
      music && h('p', { class: 'sub', text: t`On: your music plays on at its own volume while Shiori speaks. She can't be heard while the phone is in silent mode, and she doesn't listen by herself after speaking: tap her to answer, which stops the music. With Live voice, a session she opens by herself doesn't listen; one you start with a tap listens until it closes, which stops the music too.` })),
    section(t`On the screen`,
      showWords.el,
      h('p', { class: 'sub', text: t`On: the words of what she says aloud show in the conversation, marked "said aloud", and in a bubble above her while she speaks. Off: a quiet screen. Her spoken lines fold away in the conversation until you tap "Show what she said".` })),
    section(t`Shiori's voice`,
      h('p', { class: 'sub', text: entries.length ? t`Voices, tried in order: ${list(entries.map((/** @type {any} */ e) => names(e.name)), 'plain')}.` : t`Voices, tried in order: none.` }),
      h('div', { class: 'acts' }, sayButton), sayStatus),
    section(t`Browser voice`,
      h('p', { class: 'sub', text: synth?.available() ? t`The browser’s own voice. Some of its voices speak on this phone; those marked online send her words to their service.` : t`This browser has no voice of its own.` }),
      h('div', { class: 'row' },
        savedField(t`Voice`, pick, () => pick.value, (v) => save({ browserVoice: v })),
        savedField(t`Speed (0.5 to 2)`, rate, () => numberIn(rate, 0.5, 2, t`The speed goes from 0.5 (slow) to 2 (fast); 1 is normal.`, { need: true }), (r) => save({ rate: r })))),
    section(tc('section')`Listening`,
      h('p', { class: 'sub', text: t`annai hears that you finished a sentence when you pause. A longer pause lets you think mid-sentence; a shorter one answers sooner.` }),
      savedField(t`Pause that ends a sentence (ms)`, pause, () => numberIn(pause, 300, 3000, t`The pause goes from 300 to 3000 milliseconds; 700 is the usual.`, { whole: true, need: true }), (ms) => save({ pauseMs: ms })),
      meter, h('div', { class: 'acts' }, micButton), micStatus,
      clips.el,
      h('p', { class: 'sub', text: sentences(t`Off: this phone keeps your words, not the sound. On: each clip is kept with the conversation, and in backups.`, PROVIDERS_KEEP) }),
      h('p', { class: 'sub', text: formats })),
    section(t`Live voice`,
      h('p', { class: 'sub', text: t`Live on: Shiori hears you and answers in one stream, with a live model. Live off: what you say is written down, then answered. The Live chip on the dock switches it.` }),
      h('p', { class: 'sub', text: live.length
        ? t`While a live session listens, what you say goes straight to ${list(live, 'or')} as audio, only while someone speaks, and the chip says "Listening live". It closes after the time below with no exchange, when she's asked to sleep, on voice off, or when annai leaves the screen. With sound that never stops, such as music, Shiori decides when to sleep.`
        : t`While a live session listens, what you say goes straight to its provider as audio, only while someone speaks, and the chip says "Listening live". It closes after the time below with no exchange, when she's asked to sleep, on voice off, or when annai leaves the screen. With sound that never stops, such as music, Shiori decides when to sleep.` }),
      // An iPhone may give her voice a volume of its own while listening (not checked on a phone): worded to hold either way.
      voice.where === 'ios' ? h('p', { class: 'sub', text: t`While she listens, set her voice's volume with the iPhone's volume buttons: iPhone may keep it apart from the volume of music and videos.` }) : null,
      savedField(t`Close a live session after (seconds with no exchange)`, closeAfter, () => numberIn(closeAfter, 10, 300, t`Close after 10 to 300 seconds with no exchange.`, { whole: true, need: true }), (n) => save({ closeAfterSeconds: n })),
      bargeIn.el,
      h('p', { class: 'sub', text: t`Only with headphones or car audio: on the phone's own speaker the microphone hears her, so there only a tap cuts her off. Off: only a tap, everywhere, for a car whose speakers echo her voice back.` })),
    awake && section(t`GPS`,
      awake.el,
      h('p', { class: 'sub', text: t`The chip on the dock turns GPS on and off. Keeping the screen on uses more battery, and a reminder that repeats every few minutes may keep it on while annai is on screen. This only keeps auto-lock away: locking with the side button, or another app on screen, still stops annai following where you are and pauses Shiori's work, as any lock does with this off.` })),
    section(t`Where your voice goes`,
      h('p', { class: 'sub' }, ...linkIn(t`What you say goes to the first of these that can hear it; what she says, to the first voice that works. To change the order, go to ${models}.`, h('a', { href: '#/models' }, models))),
      h('h3', { class: 'section', text: t`What you say` }), heardWhere,
      live.length ? h('p', { class: 'sub', text: t`While a live session listens, what you say goes to ${list(live, 'or')} instead, as sound.` }) : null,
      // A page can't start keyboard dictation, but what it types arrives as a typed message.
      h('p', { class: 'sub', text: t`To keep your voice on the phone, type with your keyboard's microphone key: iPhone and most Android keyboards can dictate on the phone itself.` }),
      h('h3', { class: 'section', text: t`What she says` }), saidWhere));
}
