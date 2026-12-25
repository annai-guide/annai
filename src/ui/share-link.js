import { h, t, field, messageOf } from './dom.js';
import { relTime, size, sentences } from './format.js';
import { ask } from './ask.js';
import { leaveSignal } from './import-state.js';
import { explainStorageFull } from './storage-full.js';
import { tracedFetch } from '../core/agent/net.js';
import { SYS } from '../core/scopes.js';
import { linkOf, linkAddress, hasToken, saveToken, sendLink, takeBack, TOKEN_PAGE } from '../core/share-link.js';

/** @typedef {import('../core/share-link.js').Link} Link @typedef {import('../core/share-link.js').Way} Way @typedef {import('../core/share-link.js').Choices} Choices */

/**
 * A trip's link, in its Export panel (spec §12.2): Get a link; then Send, Copy, Update and Take it back; and the token they need, asked for when one is.
 * Leaving the screen stops what runs. A failure says so on the status line, and the same button tries again.
 * @param {any} ctx
 * @param {{ scope: string, title: string, make: () => Promise<{ blob: Blob, notes: string, less: string, choices: Choices }>, hold: (on: boolean) => void }} o
 *   make: builds the Share the boxes ask for; notes: what to say of it; less: what to do when it is too large; choices: those boxes. hold: while
 *   something runs, the boxes can't change, since the link gets what they said
 */
export function linkPart(ctx, { scope, title, make, hold }) {
  /** @type {Link | null} */
  let link = null;
  /** What waits for a token. @type {(() => unknown) | null} */
  let then = null;
  let busy = false;
  const status = h('p', { class: 'sub', role: 'status' });
  const about = h('p', { class: 'sub' });
  const typed = h('input', { id: 'link-token', type: 'password', autocomplete: 'off' });
  const forget = h('button', {
    class: 'btn', type: 'button',
    onclick: () => run(async () => {
      await saveToken(ctx.store);
      form.hidden = true;
      status.textContent = t`The token is forgotten. Delete it on GitHub too, so nobody can use it.`;
    }),
  }, t`Forget the token`);
  const form = h('form', {
    class: 'panel', hidden: true, 'aria-label': t`GitHub token`,
    onsubmit: (/** @type {Event} */ e) => {
      e.preventDefault();
      run(async () => {
        await saveToken(ctx.store, typed.value);
        typed.value = '';
        form.hidden = true;
        status.textContent = then ? '' : t`Saved.`;
      }).then((ok) => (ok ? then?.() : null));
    },
  },
  h('p', {}, t`annai needs a token to keep files on your GitHub account. GitHub's page comes filled in: sign in, tap Generate token, copy the token and paste it here.`, ' ',
    h('a', { href: TOKEN_PAGE, target: '_blank', rel: 'noopener noreferrer' }, t`Make a token on GitHub`)),
  field(t`GitHub token`, typed),
  h('p', { class: 'sub', text: t`The token stays on this device; it is never in a backup. It can make, change and delete gists on your account.` }),
  h('div', { class: 'acts' }, h('button', { class: 'btn pri', type: 'submit' }, t`Save`), forget));
  /** Opens the form; what then does goes on once a token is saved. @param {(() => unknown) | null} next */
  const askToken = async (next) => {
    then = next;
    forget.hidden = !(await hasToken(ctx.store));
    form.hidden = false;
  };

  const get = h('button', { class: 'btn pri', type: 'button', onclick: () => send() });
  const share = h('button', {
    class: 'btn pri', type: 'button',
    onclick: () => navigator.share({ title, url: address() }).catch((/** @type {any} */ e) => (e?.name === 'AbortError' ? null : copy())),
  }, t`Send link`);
  const shown = h('textarea', { rows: 3, readonly: true, hidden: true, 'aria-label': t`Link` });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address());
      ctx.notices.toast(t`Copied`);
    } catch {
      shown.value = address();
      shown.hidden = false;
      shown.select();
      ctx.notices.toast(t`Copying didn't work here: it is selected, so copy it yourself.`);
    }
  };
  const copied = h('button', { class: 'btn', type: 'button', onclick: copy }, t`Copy link`);
  const back = h('button', {
    class: 'btn danger', type: 'button',
    onclick: async () => {
      const body = t`annai deletes its file on GitHub, and the link stops working within about 5 minutes. Whoever opened it before keeps their copy.`;
      if (await ask({ title: t`Take the link back?`, body, yes: t`Take it back` })) end();
    },
  }, t`Take it back`);
  const change = h('button', { class: 'btn ghost', type: 'button', onclick: () => (form.hidden ? askToken(null) : (form.hidden = true)) }, t`GitHub token`);
  const address = () => linkAddress(/** @type {Link} */ (link));

  const draw = async () => {
    const has = Boolean(link?.at);
    about.textContent = has ? t`It has a link, updated ${relTime(Number(link?.at))}. An update keeps the same link; on GitHub, someone who has it can still find the earlier versions.`
      : t`What you send is encrypted and kept as a secret gist on your GitHub account, whose name shows in the link. Anyone who has the link can open it, bookings and their codes included, and can find your GitHub email address unless you keep it private on GitHub (Settings → Emails).`;
    get.textContent = has ? t`Update the link` : t`Get a link`;
    get.classList.toggle('pri', !has);
    share.hidden = !has || !('share' in navigator);
    copied.hidden = back.hidden = !has;
    shown.hidden = true;
    for (const b of [get, back, change, forget]) b.disabled = busy;
    change.hidden = !(await hasToken(ctx.store).catch(() => false));
  };

  /** Runs one thing at a time, until it is done or the traveller leaves. @param {(way: Way) => Promise<unknown>} work @param {() => unknown} [again] what a new token lets go on @returns {Promise<boolean>} whether it was done */
  const run = async (work, again) => {
    if (busy) return false;
    busy = true;
    hold(true);
    const leaving = leaveSignal();
    await draw();
    try {
      const job = work({ net: tracedFetch(ctx.store, SYS, { tool: /* en */ 'trip link' }), signal: leaving.signal, onSend: (bytes) => { status.textContent = t`Sending ${size(bytes)} to GitHub… Stay on this screen until it's done.`; } });
      // The screen held on while it sends (wake-lock.js): the phone's auto-lock would stop the request, and the next try starts it again.
      await (ctx.awake?.during(job) ?? job);
      return true;
    } catch (e) {
      status.textContent = leaving.signal.aborted ? '' : messageOf(e);
      if (leaving.signal.aborted) return false;
      explainStorageFull(ctx, e);
      if (/** @type {any} */ (e)?.token) await askToken(again ?? then);
      link = await linkOf(ctx.store, scope).catch(() => link); // a new gist may have taken the place of one that was gone
      return false;
    } finally {
      leaving.done();
      busy = false;
      hold(false);
      await draw();
    }
  };

  const send = async () => {
    if (!(await hasToken(ctx.store))) return askToken(send);
    form.hidden = true;
    const sent = await run(async (way) => {
      status.textContent = t`Building…`;
      const { blob, notes, less, choices } = await make();
      const { link: now, fresh, lost, unsaved } = await sendLink(ctx.store, scope, blob, way, { choices }).catch((e) => {
        throw e?.large ? Object.assign(e, { shown: sentences(e.shown, less) }) : e;
      });
      const words = !fresh ? t`Updated. Within about 5 minutes, the link opens this version.`
        : lost ? t`The old link's file was gone from GitHub, so this is a new link: send it again.` : t`The link is ready.`;
      link = now;
      // A link noted long ago is only missing its new date: it needn't be sent or copied again.
      status.textContent = sentences(words, unsaved && fresh ? t`annai couldn't note it on this device, so send or copy it now.` : '', notes);
      if (unsaved) explainStorageFull(ctx, unsaved);
    }, send);
    if (sent) (share.hidden ? copied : share).focus();
  };
  const end = async () => {
    if (!(await hasToken(ctx.store))) return askToken(end);
    await run(async (way) => {
      await takeBack(ctx.store, scope, /** @type {Link} */ (link), way);
      link = null;
      status.textContent = t`The link is taken back.`;
    }, end);
  };

  linkOf(ctx.store, scope).then((l) => { link = l; }).catch(() => {}).then(draw);
  return h('div', { class: 'screen' }, about, h('div', { class: 'acts' }, share, copied, get, back, change), shown, status, form);
}
