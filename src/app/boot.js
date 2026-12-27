// The start (localization design, section 3): language and words are set before the app is imported, so words made at a module's
// top level are right. What can't be had leaves English.
import { setWords, dir, chooseTag, t } from '../core/l10n.js';
import { SHIPPED, EXPERIMENTAL } from '../core/l10n-list.js';

// A reminder tapped before main.js is there to hear it (the worker's messages start at DOMContentLoaded) is kept, and given to it.
/** @type {Event[]} */
const tapped = [];
const keep = (/** @type {Event} */ e) => tapped.push(e);
navigator.serviceWorker?.addEventListener('message', keep);
const html = document.documentElement;
let own;
try { own = localStorage.getItem('annai.ui'); } catch { own = null; /* blocked storage: the phone's language, so the screen that says so is read */ }
// The device's choice, else the first of the phone's languages annai has (zh-TW is Traditional, not Simplified).
let { tag, region } = chooseTag(own, navigator.languages ?? [], [...SHIPPED, ...EXPERIMENTAL], SHIPPED);
const pseudo = ['localhost', '127.0.0.1'].includes(location.hostname) ? new URLSearchParams(location.search).get('l10n') : null;
if (pseudo === 'en-XA' || pseudo === 'ar-XB') {
  tag = pseudo;
  region = '';
  setWords(tag, null, (await import('../core/l10n-pseudo.js')).pseudoFor(tag));
} else if (tag !== 'en') {
  try {
    // A request has no end of its own on a link that is up and answers nothing, and a start must not wait for good. 20 s is the limit on the whole file here
    // (not on a silent gap): the largest catalog is about 65 KB packed, so any link over some 26 kbit/s has it in time. The same number as core/answer.js
    // QUIET_MS, written out as this file may import nothing but the words. The request itself goes on: the worker keeps words that come later, for the next start.
    const late = new Promise((r) => { setTimeout(r, 20_000); });
    /* en */ const words = await Promise.race([fetch(`/l10n/${tag}.json`).then((got) => (got.ok ? got.json() : null)), late]);
    if (!words || typeof words !== 'object' || Array.isArray(words)) throw new Error(/* en */ 'not a catalog');
    setWords(tag, words);
  } catch {
    html.dataset.l10nFailed = tag; // main.js says so on a card
    tag = 'en';
    region = '';
  }
}
html.lang = region ? `${tag}-${region}` : tag;
html.dir = dir();
// Shiori's mark while annai opens (index.html) says so in the screens' words.
document.querySelector('.booting')?.setAttribute('alt', t`Opening annai…`);
await import('./main.js');
navigator.serviceWorker?.removeEventListener('message', keep);
for (const e of tapped) navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: /** @type {MessageEvent} */ (e).data }));
