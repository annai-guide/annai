import { t } from '../l10n.js';
import { sentences } from '../intl.js';
import { thrownWords } from '../errors.js';

/**
 * What went wrong with the microphone, in plain words, with steps for this phone (spec §17 rule 3): title and body for the
 * user's card, in the screens' language; plain, the title as a model reads it, in annai's English.
 * @param {unknown} e @param {'ios' | 'android' | 'desktop'} where @returns {{ title: string, body: string, plain: string }}
 */
export function micProblem(e, where) {
  const { name, code } = /** @type {any} */ (e) ?? {}; // code: phone dictation's, the browser's word (a DOMException's is a number)
  if (name === 'NotAllowedError' || name === 'SecurityError' || code === 'not-allowed') {
    const steps = where === 'ios'
      ? t`On iPhone: open Settings → Apps → Safari → Microphone, choose Ask or Allow, then come back and try again.`
      : where === 'android'
        ? t`On Android: tap the icon left of the address (in the installed app: hold the annai icon, then App info → Permissions), allow the microphone, then try again.`
        : t`Allow the microphone for this site in your browser's site settings, then try again.`;
    return { title: t`annai can't use the microphone`, body: sentences(t`It wasn't allowed.`, steps), plain: /* en */ "annai can't use the microphone" };
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return { title: t`No microphone found`, body: t`This device has no microphone annai can use. Connect one, or type to Shiori instead.`, plain: /* en */ 'No microphone found' };
  if (name === 'NotReadableError' || name === 'AbortError') return { title: t`The microphone is busy`, body: t`Another app is using it, such as a call or a voice recorder. Close it, then try again.`, plain: /* en */ 'The microphone is busy' };
  if (typeof code === 'string') {
    // WebKit says service-not-allowed for dictation turned off, for Speech Recognition refused, and for a language it has no recognizer for.
    const refused = where === 'ios'
      ? t`It may be off or not allowed. On iPhone: turn on Enable Dictation in Settings → General → Keyboard, and allow Speech Recognition in Settings → Privacy & Security. Or it can't do your first language here: in annai, put another first in Settings → Languages, or add a transcription model in Settings → Models.`
      : t`Its dictation is turned off or not allowed here. Turn it on in the browser's or device's settings, or add a transcription model in Settings → Models.`;
    const off = code === 'service-not-allowed' ? refused
      : code === 'language-not-supported' ? t`It doesn't know the first language in Settings → Languages. Put another first, or add a transcription model in Settings → Models.` : '';
    if (off) return { title: t`Phone dictation isn't available`, body: off, plain: /* en */ "Phone dictation isn't available" };
    // Some browsers answer network while online, every time (reports on Brave and Edge, not tried): the way out is said.
    const body = code === 'network' ? t`It couldn't reach its speech service. Type to Shiori, or tap her again once you're online. If you are online, add a transcription model in Settings → Models.`
      : t`Another app may be using the microphone. Tap Shiori to try again.`;
    return { title: t`Phone dictation stopped`, body, plain: /* en */ 'Phone dictation stopped' };
  }
  // What the browser or the voice plugin said, a sentence of its own (sentences() ends it), then annai's.
  const said = thrownWords(e);
  return { title: t`The microphone didn't start`, body: sentences(said, t`Try again; if it keeps happening, restart annai.`), plain: /* en */ "The microphone didn't start" };
}
