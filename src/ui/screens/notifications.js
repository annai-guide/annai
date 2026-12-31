import { h, crumb, t, plural, field, messageOf, whenGone } from '../dom.js';
import { MOVED_MS } from '../notices.js';
import { platform } from '../platform.js';

/** @param {string} title @param {...any} children */
const section = (title, ...children) => h('section', { class: 'panel', 'aria-label': title }, h('h2', { class: 'section', text: title }), ...children);

/** Where to allow notifications, for this phone (spec §17 rule 3). @param {'ios' | 'android' | 'desktop'} where */
export function deniedHelp(where) {
  if (where === 'ios') return t`Notifications are turned off for annai on this iPhone. Turn them on in Settings → Notifications → annai, then come back here.`;
  if (where === 'android') return t`Notifications are blocked for annai. Touch and hold annai's icon, then App info → Notifications, and allow them; then come back here.`;
  return t`Notifications are blocked for this site. Allow them in the browser's site settings (the icon beside the address), then come back here.`;
}

/**
 * Which buttons the screen shows (spec §17 rule 3): on and well, off and a test; on but the phone took
 * notifications away, or they aren't allowed, Turn on notifications again (it asks, and subscribes
 * again) and off; off, turn on.
 * @param {{ on: boolean, supported: string, permission: string, problem: { needsYou: boolean } | null }} st
 * @returns {('on' | 'off' | 'test')[]}
 */
export function buttonsFor(st) {
  if (st.supported !== 'yes') return [];
  if (!st.on) return ['on'];
  if (st.problem?.needsYou || st.permission !== 'granted') return ['on', 'off'];
  return ['off', 'test'];
}

/** @param {{ on: boolean, waiting: number }} st */
const statusText = (st) => (st.on ? plural(st.waiting, 'On · # reminder waiting at the relay.', 'On · # reminders waiting at the relay.')
  : t`Off: reminders show only while annai is open, and none reaches you while it is closed.`);

/**
 * Settings → Notifications (spec §11.6, §11.7): reminders for a closed annai through the push relay,
 * with plain words on what the relay learns.
 * @param {any} ctx
 */
export async function renderNotifications(ctx) {
  const push = ctx.push;
  let st = await push.status();
  const where = platform();
  const status = h('p', { class: 'sub', role: 'status' });
  const alert = h('p', { class: 'error', role: 'alert', hidden: true });
  const denied = h('p', { class: 'sub', hidden: true, text: deniedHelp(where) });
  /** @param {string} text none: the line goes @param {string} [words] the language of its words, where they aren't the screens' */
  const say = (text, words) => {
    alert.textContent = text;
    alert.hidden = !text;
    if (words) alert.setAttribute('lang', words);
    else alert.removeAttribute('lang');
  };
  const address = h('input', { id: 'push-relay', type: 'url', inputmode: 'url', autocomplete: 'off', spellcheck: 'false', value: st.relay });
  const save = h('button', {
    class: 'btn', type: 'button',
    onclick: async () => {
      save.disabled = true;
      const typed = address.value;
      try {
        await push.setRelay(typed);
      } catch (e) {
        return end(save, messageOf(e));
      }
      ctx.notices.toast(t`Saved`);
      await end(save, '', typed);
    },
  }, t`Save address`);
  /** A tap begins its work: its button waits, what the last one failed of goes, and the line says what happens. @param {any} button @param {string} doing */
  const begin = (button, doing) => {
    button.disabled = true;
    say('');
    status.textContent = doing;
  };
  /**
   * Its work is over, however it ended: the button takes taps again and the screen says how things stand, then what the tap failed of. Said before that
   * draw, a change the tap itself made (the permission, the kept problem) would take its words. One that went through takes an earlier failure's words
   * with it, and Relay address shows the address as kept, unless they have typed in the field since or have the caret in it.
   * @param {any} button @param {string} [failed] @param {string} [typed] what Relay address held for a tap that went through
   */
  const end = async (button, failed = '', typed) => {
    button.disabled = false;
    if (!failed) told = ''; // the lines are told anew, inside the draw that holds what is read where it is
    await draw();
    if (failed) say(failed);
    if (address.value === typed && document.activeElement !== address) address.value = st.relay;
  };
  const on = h('button', {
    class: 'btn pri', type: 'button',
    onclick: () => {
      // First thing in the tap, before anything is awaited: iOS asks only during a user activation.
      const asking = push.source.ask();
      begin(on, t`Asking…`);
      const refused = async () => {
        await end(on, deniedHelp(where));
        denied.hidden = true; // said once
      };
      asking.then(async (/** @type {string} */ p) => {
        if (p !== 'granted') return refused();
        status.textContent = t`Turning them on…`;
        const typed = address.value;
        try {
          await push.turnOn(typed);
        } catch (e) {
          return end(on, messageOf(e));
        }
        ctx.notices.toast(t`Notifications are on. A first one comes now.`);
        return end(on, '', typed);
      }, refused);
    },
  }, t`Turn on notifications`);
  const off = h('button', {
    class: 'btn', type: 'button',
    onclick: async () => {
      off.disabled = true;
      const typed = address.value;
      try {
        await push.turnOff();
      } catch (e) {
        return end(off, messageOf(e));
      }
      ctx.notices.toast(t`Notifications are off.`);
      await end(off, '', typed);
    },
  }, t`Turn off`);
  const trial = h('button', {
    class: 'btn', type: 'button',
    onclick: async () => {
      begin(trial, t`Sending what waits first, then the test…`);
      try {
        await push.test();
      } catch (e) {
        return end(trial, messageOf(e));
      }
      ctx.notices.toast(t`A test notification comes in about 15 seconds. Lock the phone to see it arrive.`);
      await end(trial);
    },
  }, t`Send a test notification`);
  const buttons = /** @type {const} */ ([['on', on], ['off', off], ['test', trial]]);
  const acts = h('div', { class: 'acts' }, on, off, trial);
  const relay = section(t`Relay`, field(t`Relay address`, address), h('div', { class: 'acts' }, save),
    h('p', { class: 'sub', text: t`Reminders go through annai's relay, ${/* en */ 'push.annai.guide'}, unless you run your own: its code is in annai's source, under ${/* en */ 'relay/'}.` }));
  /** The problem and the permission the lines last told of. */
  let told = '';
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let settle;
  /**
   * The screen says how things stand (st), in place: only the lines and which buttons show change, never an element the traveller has a finger, the caret or
   * a tap's work in. While a button above is at work the lines are its own, until it ends. What a tap failed of stays until the problem or the permission
   * changes, or a later tap goes through (end).
   */
  const show = () => {
    if (buttons.some(([, b]) => b.disabled)) return;
    const hold = status.getBoundingClientRect().top < 0 || relay.contains(document.activeElement);
    const was = relay.getBoundingClientRect().top;
    const text = statusText(st);
    if (status.textContent !== text) status.textContent = text; // the same words again would be read out again
    // A problem kept before its words were made at display is shown as it was kept, in English.
    const now = `${st.permission} ${st.problem?.message ?? ''}`;
    if (now !== told || alert.hidden) {
      told = now;
      say(st.problem?.message ?? '', st.problem?.lang);
      denied.hidden = st.supported !== 'yes' || st.permission !== 'denied';
    }
    const shown = buttonsFor(st);
    let moved = false;
    for (const [name, b] of buttons) {
      if (b.hidden !== shown.includes(name)) continue;
      b.hidden = !b.hidden;
      moved = true;
    }
    // What is read or typed below stays where it is: no engine anchors the page (base.css). A button that came under a finger ignores taps a moment (.over).
    const by = relay.getBoundingClientRect().top - was;
    if (hold && by) scrollBy(0, by);
    if (!acts.isConnected || (!moved && !by)) return;
    acts.classList.add('over');
    clearTimeout(settle);
    settle = setTimeout(() => acts.classList.remove('over'), MOVED_MS);
  };
  const draw = async () => {
    st = await push.status().catch(() => st); // where the state can't be read, as it was
    show();
  };
  const help = st.supported === 'install' ? t`On iPhone, notifications work only in the Home Screen app. In Safari, tap Share, then Add to Home Screen, and open annai from your Home Screen.`
    : st.supported === 'no' ? t`This browser can't show annai's notifications. On iPhone they need iOS 16.4 or later, in the Home Screen app.` : null;
  show();
  // Driving Focus has a list of allowed people and no list of allowed apps (Apple's "Use the Driving Focus on your iPhone",
  // support.apple.com/108384, read 2026-11-17), so with a navigation app in front annai's reminders come silenced (the user's pick
  // 2026-11-17). Not "no app gets through": with Apple Intelligence an Intelligent Breakthrough & Silencing switch can let important
  // ones through (nav-notify-next's final review). A fact only: whether Driving Focus turns on by itself is the traveller's choice,
  // and annai doesn't advise on a safety feature (the main session, 2026-11-17).
  const driving = where === 'ios' && st.supported === 'yes'
    ? h('p', { class: 'sub', text: t`While Driving Focus is on, iOS silences annai's reminders (it has no list of allowed apps): they come with no sound or banner until it ends.` })
    : null;
  const screen = h('div', { class: 'screen' },
    h('p', { class: 'crumbs' }, crumb('#/settings', t`Settings`)),
    h('h1', { class: 'title', text: t`Notifications` }),
    h('p', { class: 'sub', text: t`Shiori's reminders for a time, and the itinerary's "coming up" and "leave soon", reach you as notifications while annai is closed. Tapping one opens annai, and Shiori catches up.` }),
    status, alert, denied, help && h('p', { text: help }),
    st.supported === 'yes' ? acts : null,
    driving,
    relay,
    section(t`What the relay learns`, h('ul', { class: 'where' },
      h('li', { text: t`annai encrypts every reminder on this phone, and makes each the same size: the relay can't read it, or tell a long one from a short one.` }),
      h('li', { text: t`It learns this phone's push address (at Apple, Google or Mozilla, whose service delivers it), when each reminder is due, and how many are waiting. Like any server, it sees the internet address the phone connects from.` }),
      h('li', { text: t`Reminders about places (arriving, leaving, nearby) never go to the relay. The itinerary's "leave soon" reminder does go to the relay, with its time: that is worked out from where you were when annai last looked, so it tells roughly how far away you were to someone who also knew your itinerary. The relay doesn't know your itinerary.` }),
      h('li', { text: t`Each reminder is deleted at the relay once it is sent, at the latest an hour after its time, or when you cancel it, turn notifications off, or remove its trip.` }),
      h('li', { text: t`With annai open on screen, annai says a reminder itself, and the relay's copy is called off. If you lock the phone or switch to another app before it has, the reminder comes as a notification at once.` }))),
    h('p', { class: 'sub', text: t`Every request to the relay is in Trace, under System · This device.` }));
  // Nothing tells that notifications were allowed in the phone's settings, as the screen asks ("then come back here"): it draws as annai comes to the front.
  const front = () => { if (document.visibilityState === 'visible') draw(); };
  document.addEventListener('visibilitychange', front);
  const unheard = push.onChange(draw);
  whenGone(screen, () => {
    unheard();
    document.removeEventListener('visibilitychange', front);
  });
  return screen;
}
