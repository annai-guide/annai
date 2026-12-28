import { h, t, messageOf } from './dom.js';
import { createAvatar } from './avatar.js';
import { addFiles } from './add-files.js';
import { voiceChip } from './voice-chip.js';
import { liveChip } from './live-chip.js';
import { readAppSettings } from '../core/settings.js';
import { shownSettings } from '../core/shown.js';
import { wording, replies, mark, talkHref } from './format.js';
import { SYS_SETTINGS, scopeTitle } from '../core/scopes.js';
import { storedTexts } from '../core/agent/log.js';
import { component, mount, cleanUp, slotEntries, runAction, made } from './slots.js';
import { onTap } from './dock-hides.js';
import { createComposer, handOver } from './composer.js';
import { toTalk, tellNotOpen } from './open-trip.js';
import { parseHash } from './router.js';
import { openDraft, tapShiori } from './plus.js';
import { explainStorageFull } from './storage-full.js';
import { sentences } from '../core/intl.js';
import { StoppedError } from '../core/errors.js';
import { PHOTO_ONLY } from '../core/handover.js';

/** Her states the sign shows its Stop in without words of work: a tap's open, listening (a tap's, or for her answer), hearing, ignoring (Live's microphone keeping sound out) and speaking. */
const SIGNED = new Set(['opening', 'listening', 'hearing', 'ignoring', 'speaking']);
/** How long her last words stay in the bubble once she has stopped, to read them. */
const CAPTION_LINGER_MS = 2500;
/**
 * The words typed and not sent, on this device, written as they change, so the next start has them however this one ended: a phone that closes an app it has set aside
 * tells the page nothing first, and sessionStorage goes with the app. Erase takes them with the other annai.* keys; no backup, model or Trace reads them.
 */
const UNSENT = 'annai.unsent';
const unsent = {
  get() {
    try { return localStorage.getItem(UNSENT) ?? ''; } catch { return ''; }
  },
  set(/** @type {string} */ words) {
    try {
      if (words.trim()) localStorage.setItem(UNSENT, words);
      else localStorage.removeItem(UNSENT);
    } catch { /* storage blocked or full: the box has them till annai ends */ }
  },
};
const SVG = 'http://www.w3.org/2000/svg';
/** A line icon the dock's buttons show, drawn in the text colour. @param {string} d @param {string} [extra] the shapes beyond the path */
function icon(d, extra = '') {
  const svg = document.createElementNS(SVG, 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: '24', height: '24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ib-svg' })) svg.setAttribute(k, v);
  for (const part of [d, extra].filter(Boolean)) {
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', part);
    svg.append(path);
  }
  return svg;
}
/** A camera, and a keyboard: what the side buttons do, at a glance. */
const cameraIcon = () => icon(/* en */ 'M4 8h3l1.6-2.2h6.8L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z', /* en */ 'M12 9.8a3.4 3.4 0 1 0 0 6.8a3.4 3.4 0 1 0 0-6.8z');
const keyboardIcon = () => icon(/* en */ 'M4 6.5h16a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 16V8A1.5 1.5 0 0 1 4 6.5z', /* en */ 'M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M6.5 13.5h.01M17 13.5h.01M9.5 13.8h5');

/**
 * The dock at the bottom of a trip's screens (spec §16.2; shiori.css says where it is not): camera · Shiori · type. A tap on Shiori always talks
 * (§10.4): it listens, while she works too, with voice off too (the keyboard button opens typing), and cuts her voice while she speaks; the sign above
 * the bar says her work beside its Stop, which stops all of her and opens nothing (§6.7). dispose() lets go of everything it listens to, for a dock made again.
 * @param {any} ctx
 */
export function createDock(ctx) {
  const avatar = dockAvatar(ctx);
  const label = h('span', { class: 'talk-label', text: ctx.agent.state.label });
  // A smart text box: there only while it is needed. The keyboard button opens it and, tapped again, closes it;
  // sending closes it; Escape closes it; a tap elsewhere closes it while it is empty. Several lines (the user, 2026-11-16: "can you make it
  // multiline? auto expanding text box would be ideal. also the keyboard button is send not change line, maybe should do that? as we already
  // have a send button near the text box"): one line at rest, growing with what is typed to its cap (shiori.css), then scrolling inside.
  // Enter adds a line where the pointer is coarse (a phone or tablet: its touch keyboard's return key), and sends where it is fine (a mouse or
  // trackpad: a desktop's keyboard, as before), with Shift+Enter adding the line there; Ctrl or ⌘ with Enter sends on both, and so does the send arrow.
  const input = h('textarea', { id: 'dock-text', rows: 1, 'aria-label': t`Message to Shiori`, autocomplete: 'off', autocapitalize: 'sentences' });
  /**
   * As tall as what it holds, up to its cap (max-height), keeping where it is scrolled; hidden, it has no height to fit, and fits as it opens. While files are kept
   * and it holds nothing, it keeps the height of the words it shows (a turn, the box closed and opened again).
   */
  const fit = () => {
    if (input.readOnly && !input.value) return;
    const top = input.scrollTop;
    input.style.height = '';
    if (input.scrollHeight > input.clientHeight) input.style.height = `${input.scrollHeight + input.offsetHeight - input.clientHeight}px`;
    input.scrollTop = top;
  };
  // Chinese and Japanese are typed through an IME, whose Enter picks a candidate: it never sends the half-composed text, nor adds a line.
  // Chrome and Firefox say isComposing on that keydown; Safari ends the composition first and sends the Enter with keyCode 229. Some Android
  // keyboards send every Enter as 229: one with no composition just ended adds its line. A composition the box loses (blur, closed) holds
  // nothing back after. A tap on Send is deliberate: it sends the box as it stands, the underlined word too (an iPhone may leave it underlined through
  // the tap, not verified on a device; elsewhere the arrow takes the focus, which ends it first). A keyboard may end that word after the send emptied
  // the box, and put it back in: it goes.
  let composing = false;
  let wordSent = false;
  let endedAt = -Infinity;
  input.addEventListener('compositionstart', () => {
    composing = true;
    wordSent = false;
  });
  input.addEventListener('compositionend', (e) => {
    composing = false;
    endedAt = e.timeStamp;
    if (wordSent && input.value === e.data) put('');
    wordSent = false;
  });
  input.addEventListener('blur', () => { composing = false; });
  input.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.key !== 'Enter') return;
    if (e.isComposing || composing || (e.keyCode === 229 && e.timeStamp - endedAt < 100)) return void e.preventDefault();
    if (!(e.ctrlKey || e.metaKey || (!e.shiftKey && matchMedia('(pointer: fine)').matches))) return; // a line
    e.preventDefault();
    sheet.requestSubmit();
  });
  const sendArrow = h('button', { class: 'send-arrow', type: 'submit', 'aria-label': t`Send`, title: t`Send` }, icon(/* en */ 'M12 19V6M6.5 11.5L12 6l5.5 5.5'));
  // The + inside the box, before the words, and the chips of what it picked (the bookings-and-trips design, goal 1): sent with the
  // words, or alone. A long paste into an empty box (a confirmation email) becomes a chip too, which can be put back as words.
  const composer = createComposer(ctx, {
    onChange: () => ctx.agent.typing?.(Boolean(input.value.trim() || composer.items().length)),
    onPutBack: (/** @type {string} */ pasted) => {
      // As it was pasted, its lines kept, on a line of its own after any words typed since (one they end with is not a second), and the box as tall
      // as they are; focus() shows the end, where the caret is (checked in Chromium and WebKit with the box scrolled to its start).
      const words = pasted.trim();
      const typed = input.value.trimEnd();
      put(typed ? `${typed}\n${words}` : words);
      input.focus();
    },
    // Read it again: its words go at once, with the chips (goal 7).
    onSuggest: (/** @type {string} */ words) => {
      input.value = words;
      sheet.requestSubmit();
    },
  });
  /** The box's words changed: they are kept (unsent), its height, a turn of the user's, which waits while it holds text (spec §6.1, item 16), and the suggestions, which words hide. */
  const changed = () => {
    unsent.set(input.value);
    fit();
    ctx.agent.typing?.(Boolean(input.value.trim()));
    composer.typing(Boolean(input.value.trim()));
  };
  input.addEventListener('input', changed);
  /** annai puts words in the box, as if they were typed. @param {string} words */
  const put = (words) => {
    input.value = words;
    changed();
  };
  input.addEventListener('paste', (/** @type {ClipboardEvent} */ e) => { composer.paste(e, !input.value.trim()); });
  /** The files being kept: the box stays, saying how far it is, until they are all in. */
  let keepingNow = false;
  /**
   * Nothing open (in the gap after a removal before its draft opens, or when none could be made or opened): the draft first, as + opens it. Whether it opened; if not, the + card says so, and
   * whatever was typed or picked stays in the box (the user's pick of 2026-11-14, "Put it back in the type box"). @returns {Promise<boolean>}
   */
  const drafted = () => openDraft(ctx).then(() => true, (/** @type {unknown} */ e) => { tellNotOpen(ctx, e); return false; });
  /** Typed words no write kept go back in the box (the user's pick of 2026-11-14, "Put it back in the type box"), before any typed since; focus only on the conversation's screen. @param {string} words */
  const giveBack = (words) => {
    if (!words) return;
    wordSent = false; // they are back in the box: what the keyboard ends now takes none of them
    const since = input.value.trim();
    // On a phone that stays full the same line comes back at every start, and the box has it from the last one (unsent): once is enough.
    if (`${since}\n`.startsWith(`${words}\n`)) put(since);
    else put(since ? `${words}\n${since}` : words);
    openTyping(parseHash(location.hash).name === 'talk');
  };
  const sheet = h('form', {
    class: 'type-sheet', hidden: true,
    onsubmit: (/** @type {Event} */ e) => {
      e.preventDefault();
      if (keepingNow) return; // files being kept are sent once kept
      const text = input.value.trim();
      const items = composer.items();
      if (!text && !items.length) return;
      if (!ctx.agent.target) return void drafted().then((ok) => { if (ok) sheet.requestSubmit(); }); // sent from the box as it is then
      // Cleared as the words are taken, on both paths: words a refused write gives back (unsaved) must not be mixed with them, or wiped after.
      input.value = '';
      unsent.set(''); // they go as Send takes them; the log holds them a moment later (holdLine)
      composer.typing(false);
      wordSent = composing;
      const done = () => {
        composer.sent(items);
        if (input.value.trim() || composer.items().length) return; // given back, or picked meanwhile: they stay in an open box
        const at = document.activeElement;
        closeTyping();
        if (!at || at === document.body || sheet.contains(at)) typeButton.focus(); // not left in the hidden box; a field they went to keeps it
      };
      // handOver rejects only before it passed the words on (composer.js): back in the box.
      const notSent = (/** @type {unknown} */ x) => {
        giveBack(text);
        explainStorageFull(ctx, x, { said: sentences(t`Your files didn't reach Shiori`, text ? t`Your message is back in the box.` : '') }) || ctx.notices.card({ tone: 'warn', title: t`Your files didn't reach Shiori`, body: sentences(text ? t`Your message is back in the box.` : '', messageOf(x)) });
      };
      if (!items.some((a) => 'file' in a)) {
        done();
        if (items.length) return void handOver(ctx, text, items).catch(notSent);
        ctx.agent.send(text, { typed: true });
        toTalk(ctx);
        return;
      }
      keepingNow = true;
      input.readOnly = true;
      input.placeholder = text; // still read there, at the height they had, while the box itself holds nothing to send or give back twice
      composer.keeping(0, items.filter((a) => 'file' in a).length);
      handOver(ctx, text, items, { progress: (n, total) => composer.keeping(n, total) })
        .catch(notSent)
        .finally(() => {
          keepingNow = false;
          input.readOnly = false;
          input.placeholder = '';
          fit();
          composer.keeping(null);
          done();
        });
    },
  }, composer.el, h('div', { class: 'type-box' }, composer.plus, input, sendArrow));
  const typeButton = h('button', { class: 'ib', type: 'button', 'aria-label': t`Type`, 'aria-expanded': 'false', title: t`Type`, onclick: () => (sheet.hidden ? openTyping() : closeTyping()) }, keyboardIcon());
  /** A tap elsewhere on the page (onTap: never at its press): an empty box closes; one with a draft stays. @param {EventTarget | null} at */
  const elsewhere = (at) => {
    const node = /** @type {Node} */ (at);
    if (!input.value.trim() && !composer.items().length && !sheet.contains(node) && !typeButton.contains(node)) closeTyping();
  };
  /** @type {(() => void) | undefined} */
  let offTap;
  const closeTyping = () => {
    sheet.hidden = true;
    composing = false;
    typeButton.setAttribute('aria-expanded', 'false');
    offTap?.();
    ctx.agent.typing?.(false);
  };
  sheet.addEventListener('keydown', (/** @type {KeyboardEvent} */ e) => {
    if (e.key !== 'Escape') return;
    closeTyping();
    typeButton.focus();
  });
  /** @param {boolean} [focus] false: only shown (words given back while another screen is up must not take the focus from it) */
  const openTyping = (focus = true) => {
    sheet.hidden = false;
    fit(); // a draft kept from before, at this width
    typeButton.setAttribute('aria-expanded', 'true');
    if (focus) input.focus();
    offTap?.();
    offTap = onTap(elsewhere);
    ctx.agent.typing?.(Boolean(input.value.trim() || composer.items().length)); // a draft kept from before is typed text again
  };
  const camera = h('input', { id: 'dock-camera', type: 'file', accept: 'image/*', capture: 'environment', class: 'visually-hidden' });
  // A line of the camera's own, beside the box's (composer.status): neither blanks the other. It stands until the last photo on its way is in, two shots too.
  const photoLine = h('p', { class: 'keeping', role: 'status' });
  let photos = 0;
  camera.addEventListener('change', async () => {
    const files = [...(camera.files ?? [])];
    camera.value = '';
    if (!files.length) return;
    const here = location.hash; // a screen they go to while it is kept stands, as with the box's files (composer.js handOver)
    if (!ctx.agent.target) {
      // No conversation to keep it in, and none could be made: the photo isn't held anywhere, so the card says to take it again.
      const ok = await openDraft(ctx).then(() => true, (/** @type {unknown} */ e) => {
        explainStorageFull(ctx, e) || ctx.notices.card({ tone: 'warn', title: t`The photo wasn't added`, body: sentences(messageOf(e), t`Take the photo again.`) });
        return false;
      });
      if (!ok) return;
    }
    ctx.agent.photoComing?.(true); // words said while the photo is made wait for it (spec §6.8)
    const scope = ctx.agent.target;
    // Held before it is kept, as the box's files are (composer.js handOver): annai may be closed meanwhile.
    const own = ctx.agent.holdLine?.(PHOTO_ONLY, { scope, coming: files.length }) ?? {};
    photos += files.length;
    photoLine.textContent = t`Keeping the photo…`; // seconds, on a phone: with nothing said it looks lost, and is taken again
    try {
      const { paths, failed } = await addFiles(ctx, scope, files);
      if (failed) throw failed;
      // Snap and ask: the photo goes to Shiori, who guesses why it was taken (spec §16.2), in the conversation it was kept in.
      ctx.agent.typing?.(false); // text left in the box isn't being typed now
      ctx.agent.send('', { photos: paths.map((/** @type {string} */ p) => ({ path: `/trip${p}` })), scope, ...own });
      if (ctx.agent.target === scope && location.hash === here) toTalk(ctx);
    } catch (e) {
      if (own.line) ctx.agent.holdLine('', { line: own.line, scope });
      explainStorageFull(ctx, e, { said: t`The photo wasn't added` }) || ctx.notices.card({ tone: 'warn', title: t`The photo wasn't added`, body: messageOf(e) });
    } finally {
      if (!(photos -= files.length)) photoLine.textContent = '';
      ctx.agent.photoComing?.(false);
    }
  });
  const talk = h('button', {
    class: 'talk', type: 'button', 'aria-label': t`Shiori`,
    onclick: () => {
      // A tap talks: it listens, and while she speaks it cuts her voice first, with voice off too (spec §10.4). Typing opens only with no voice here, inside
      // the tap (a phone's keyboard needs it), or once a tap that waited for a draft is made.
      const typing = (/** @type {string | undefined} */ did) => { if (did === 'typing') openTyping(); };
      const did = tapShiori(ctx);
      if (did instanceof Promise) did.then(typing);
      else typing(did);
    },
  }, avatar.el, label);
  /** @type {((() => void) | undefined)[]} what it listens to, let go of by dispose() */
  const offs = [];
  // A turn of the phone wraps the words again: the box fits them at the new width.
  addEventListener('resize', fit);
  offs.push(() => removeEventListener('resize', fit));
  // Typed words no write kept come back to the box; the storage card says so for a refusal annai counts as storage. Not where annai has stopped (another tab took
  // it over, or Erase): the tab that has it now sends what the log holds of theirs, and would find it in its box as well.
  offs.push(ctx.agent.on('unsaved', (/** @type {{ words: string, error: unknown }} */ { words, error }) => {
    if (error instanceof StoppedError) return;
    giveBack(words);
    explainStorageFull(ctx, error, { said: t`Your message is back in the box.` });
  }));
  offs.push(ctx.agent.on('state', (/** @type {any} */ s) => {
    avatar.setState(s.name);
    label.textContent = s.label;
  }));
  // The glow follows the sound (spec §16.3): her voice while she speaks, yours while she hears you.
  offs.push(ctx.voice?.onLevel((/** @type {number} */ x, /** @type {'her' | 'you'} */ who) => {
    const s = ctx.agent.state.name;
    if ((who === 'her' && s === 'speaking') || (who === 'you' && s === 'hearing')) avatar.setLevel(x, who);
  }));
  avatar.setState(ctx.agent.state.name);
  // Voice (spec §10.5, §16.2): the chip, her words, and a larger dock while voice is on.
  const chip = ctx.voice ? voiceChip(ctx) : null;
  const live = ctx.live ? liveChip(ctx) : null;
  offs.push(chip?.dispose, live?.dispose);
  // Her words, in a bubble of their own that points down at her, never like a box to type in. It shows them while she speaks, with
  // voice on, and lets go a moment after she stops. Not a live region: the conversation's announcer says each of her lines once.
  const captionText = h('span', { class: 'caption-text' });
  const caption = h('p', { class: 'caption', 'aria-live': 'off', hidden: true }, captionText);
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let lingering;
  const hideCaption = () => { clearTimeout(lingering); caption.hidden = true; };
  /** Hides the bubble once she is not speaking: at once, if she is not now, else when she stops. */
  const letGo = () => {
    clearTimeout(lingering);
    if (ctx.agent.state.name !== 'speaking') lingering = setTimeout(hideCaption, CAPTION_LINGER_MS);
  };
  /** Her words in the bubble; a long answer shows its latest words, faded at the top. @param {string} words @param {ReturnType<typeof wording>} say @param {string[]} before her reply so far */
  const showCaption = (words, say, before) => {
    captionText.textContent = words;
    // The bubble's own: the caption is slanted unless its words are Chinese, Japanese or Korean (shiori.css).
    mark(caption, say(words, { before }));
    caption.hidden = !words;
    captionText.scrollTop = captionText.scrollHeight;
    captionText.classList.toggle('cut', captionText.scrollHeight > captionText.clientHeight + 1);
    letGo();
  };
  const clearCaption = () => {
    hideCaption();
    captionText.textContent = '';
  };
  /** "Show what she says" and the way to mark her words, read once and again whenever the app settings change: switched off mid-speech, the bubble goes at once, words and all. */
  const readOn = () => readAppSettings(ctx.ws).then((a) => ({ on: shownSettings(a).showWords, say: wording(a, true) }));
  let wordsOn = readOn();
  offs.push(ctx.ws?.onChange?.((/** @type {{ scope: string, path: string }} */ c) => {
    if (c.scope !== SYS_SETTINGS || c.path !== '/app.json') return;
    wordsOn = readOn();
    wordsOn.then(({ on }) => {
      if (on) return;
      latest++;
      clearCaption();
    });
  }));
  // Each line reads its stored text before it shows: a slower read of an earlier line never replaces a later one's words.
  let latest = 0;
  /** @param {() => Promise<string> | string} words @param {Promise<string[]>} [before] */
  const show = async (words, before = Promise.resolve([])) => {
    const mine = ++latest;
    const { on, say } = await wordsOn;
    const text = on ? await words() : '';
    const said = await before;
    if (mine !== latest) return;
    if (on) showCaption(text, say, said);
    else clearCaption();
  };
  // Her reply so far, by her lines as they come (replies).
  const reply = replies(ctx.store);
  offs.push(ctx.agent.on('event', (/** @type {any} */ e) => {
    const before = reply(e);
    if (e.type === 'out.speak' && e.data?.voice) show(async () => String({ ...e.data, ...(await storedTexts(ctx.store, e)) }.text ?? ''), before);
  }));
  // A live Koe's words as the transcript grows, while she speaks: its line is written only once she has finished.
  offs.push(ctx.agent.on('saying', (/** @type {string} */ words) => { show(() => String(words)); }));
  offs.push(ctx.agent.on('state', (/** @type {any} */ s) => {
    if (s.name === 'speaking') clearTimeout(lingering);
    else if (!caption.hidden) letGo();
  }), () => clearTimeout(lingering));
  // The sign above the bar (spec §16.2): her work's words (the state's `work`: Thinking…, Sending…, Waiting N s, Working on …, Kokoro's too) and Stop,
  // which stops all of her and opens nothing (§6.7). It shows while she works, speaks or listens, and while annai's own voice says something, asleep too; never while
  // she waits for the user with no work of hers going on (her question, "Waiting for your OK"; her wait, "Your turn"; with two halves, Kokoro's work shows over Koe's
  // question and "Your turn"), unless a tap has opened her microphone for it, and never asleep or offline with nothing sounding. Its space is always kept
  // (visibility, not display): nothing in the bar moves.
  const signWords = h('span', { class: 'chip', role: 'status' });
  const halves = h('span', { class: 'halves-sign idle' },
    signWords,
    h('button', { class: 'btn', type: 'button', 'aria-label': t`Stop Shiori`, onclick: () => ctx.agent.stop() }, t`Stop`));
  const sign = () => {
    const s = ctx.agent.state;
    signWords.textContent = s.work ?? '';
    signWords.hidden = !s.work;
    halves.classList.toggle('idle', !(s.work || SIGNED.has(s.over ?? s.name) || ctx.voice?.speaker.outLoud));
  };
  sign();
  offs.push(ctx.agent.on('state', sign), ctx.voice?.speaker.onSpeaking(sign));
  // On home, while she isn't asleep or offline or annai's voice speaks, the whole dock shows and says which conversation it is in (shiori.css: body.home.dock-busy).
  const inConvo = h('a', { class: 'in-convo', href: '#/trips' });
  let naming = 0;
  /** The open conversation's name, as trip.json says it (the record's mirror of it comes a moment later, so the two could disagree); the record says whether it is there. */
  const nameConvo = async () => {
    const mine = ++naming;
    const id = ctx.agent.target;
    const rec = id ? await ctx.store.tx(['scopes'], 'readonly', (/** @type {any} */ x) => x.getScope(id)).catch(() => null) : null;
    const title = rec ? (await ctx.ws.readJSON(rec.id, '/trip.json').catch(() => null))?.title : null;
    if (mine !== naming) return;
    inConvo.hidden = !rec;
    if (!rec) return;
    inConvo.href = talkHref(rec.id);
    inConvo.textContent = t`In ${scopeTitle(typeof title === 'string' ? { ...rec, title } : rec)} ›`;
  };
  nameConvo();
  offs.push(ctx.agent.on('state', () => { nameConvo(); }));
  // Named, or renamed, while the turn goes on and the state stays: the first line, Shiori's patch, Details.
  offs.push(ctx.ws?.onChange?.((/** @type {{ scope: string, path: string }} */ c) => { if (c.path === '/trip.json' && c.scope === ctx.agent.target) nameConvo(); }));
  // Plugins' status chips and dock actions (spec §16.4), drawn again whenever they change (refreshSlots).
  const pluginChips = h('span', { class: 'plugin-chips' });
  const pluginActions = h('span', { class: 'plugin-actions' });
  // The states line. It is centred, so a chip that comes later moves the others, and just after annai starts it isn't known yet whether Live stands in it: its chips
  // show all at once when Koe's way is known, or its first read has failed; till then the line holds its height (shiori.css).
  const states = h('div', { class: 'voice-row' }, chip?.el, live?.el, halves, pluginChips);
  if (chip && ctx.agent.live && !ctx.agent.way) {
    states.classList.add('unsettled');
    ctx.agent.ready.then(() => states.classList.remove('unsettled'));
  }
  // The buttons used most sit above; the states line, used less, at the very bottom, which is harder to reach.
  const el = h('nav', { class: 'dock', 'aria-label': t`Shiori` },
    inConvo,
    sheet,
    composer.status,
    photoLine,
    caption, // under the text panel, right above Shiori: its tail points at her
    h('div', { class: 'dock-row' },
      h('label', { class: 'ib', for: 'dock-camera', 'aria-label': t`Camera`, title: t`Camera` }, cameraIcon()), camera,
      talk,
      h('span', { class: 'dock-end' },
        typeButton,
        pluginActions)),
    states);
  const refreshSlots = () => {
    cleanUp('dock');
    pluginChips.replaceChildren(...slotEntries(ctx, 'ui:status-chip').map((e) => {
      const c = h('span', { class: 'chip plugin-chip' });
      mount(ctx, e, c, (ui) => e.item.render(c, ui), { group: 'dock', what: /* en */ `status chip ${e.item.id}` });
      return c;
    }));
    pluginActions.replaceChildren(...slotEntries(ctx, 'ui:dock-action').map((e) => h('button', {
      class: 'ib plugin-action', type: 'button', 'aria-label': String(e.item.label), title: String(e.item.label),
      onclick: () => runAction(ctx, e),
    }, h('span', { class: 'ib-icon', 'aria-hidden': 'true', text: String(e.item.icon) }))));
  };
  refreshSlots();
  /** The Driving screen's big dock, voice or not (spec §16.2). */
  let large = false;
  /** @param {{ on: boolean }} m */
  const layout = (m) => {
    el.classList.toggle('voice', m.on || large);
    if (!m.on) hideCaption();
  };
  offs.push(ctx.voice?.onChange(layout));
  if (ctx.voice) layout(ctx.voice.mode);
  // What was typed and not sent, by a start or in the dock this one replaces (shell.js remakeDock), is back in the box, which stays closed: the bar shows only where it did
  // (the user, 2026-11-29: "only be visible in a trip"), nobody counts as typing, and a tap on Type has the words. They hide the suggestions, as words in the box do.
  input.value = unsent.get();
  composer.typing(Boolean(input.value));
  return {
    el, avatar, refreshSlots, openTyping,
    /** Files in the box as chips (Ask Shiori about this), with what to suggest under them. @param {import('./composer.js').Attachment[]} items @param {{ suggestions?: string[] }} [o] */
    attach: (items, o) => composer.attach(items, o),
    dispose: () => {
      for (const off of offs.splice(0)) off?.();
      composer.dispose();
      composing = false;
      offTap?.();
      ctx.agent.typing?.(false);
    },
    /** @param {boolean} on */
    setLarge(on) {
      large = on;
      layout(ctx.voice?.mode ?? { on: false });
    },
  };
}

/**
 * The dock's avatar: a plugin's, when one replaces it and makes one that works (spec §16.4: avatar art), else annai's own.
 * What a call of it throws, or a promise one returns rejects with, meets the one rule (Registry threw); a call that works ends its plugin's run of
 * failures (Registry settled). A plugin switched off loses its avatar with the rest of it: the shell makes the dock again, with annai's own.
 * Exported for the test of what its calls count (ui-slots.test.js).
 * @param {any} ctx
 */
export function dockAvatar(ctx) {
  const c = component(ctx, 'avatar');
  const a = c && made(ctx, c, 'avatar', () => c.item.create({ size: 'dock' }), (/** @type {any} */ a) =>
    a?.el instanceof Node && typeof a.setState === 'function' && typeof a.setLevel === 'function' ? null : /* en */ 'its avatar create() must return el, setState and setLevel');
  if (!a) return createAvatar({ size: 'dock' });
  const call = (/** @type {string} */ name) => (/** @type {any[]} */ ...args) => {
    try {
      if (typeof a[name] === 'function') ctx.registry?.settled(c.pluginId, `avatar ${name}`, a[name](...args)); // a Map write, cheap at setLevel's rate
    } catch (e) {
      ctx.registry?.threw(c.pluginId, `avatar ${name}`, e);
    }
  };
  return { el: a.el, setState: call('setState'), setLevel: call('setLevel'), glance: call('glance'), blink: call('blink') };
}
