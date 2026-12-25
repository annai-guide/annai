import { modelOf, modelNames, providerOf, abilityOf, KOE_CLASSIC, KOE_REALTIME, SPEECH_DEFAULTS } from '../llm/config.js';
import { t } from '../l10n.js';
import { list, sentences, languageName } from '../intl.js';

/**
 * Where your voice goes (spec §11.7): for each speech-in entry, where what you say is sent; for
 * each speech-out entry, where her words go. Phone dictation and the browser voice are the
 * browser's own: it sends them itself, so annai's trace can't show those requests.
 * @typedef {import('../llm/config.js').ModelConfig} ModelConfig
 * @typedef {import('./platform.js').SystemVoice} SystemVoice
 * @typedef {import('../languages.js').LanguageSettings} LanguageSettings
 * @typedef {{ id: string, name: string, where: string }} Where
 */

/** The stand-in entries' names in the screens' words, for Settings → Models and Voice. @type {Record<string, string>} */
export const STAND_IN_NAMES = { 'send-audio': t`Send audio to the model`, dictation: t`Phone dictation`, 'browser-voice': t`Browser voice` };

/** @param {string} url */
function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** Whether a model is there to call: it, and its provider. @param {ModelConfig} cfg @param {string} modelId */
const callable = (cfg, modelId) => Boolean(cfg.models[modelId] && cfg.providers[cfg.models[modelId].provider]);

/** Where a callable model is called, in words: its provider's name, and the host of its ability's address. @param {ModelConfig} cfg @param {string} modelId */
function placeOf(cfg, modelId) {
  const rec = cfg.models[modelId];
  const provider = providerOf(cfg.providers[rec.provider]);
  const host = hostOf(provider.abilities[rec.ability]?.baseUrl ?? provider.baseUrl);
  return host && host !== provider.name ? t`${provider.name} (${host})` : provider.name;
}

/** The entry's name for a heading: a stand-in's, else the model's, after its provider's name as every screen has it. @param {ModelConfig} cfg @param {string} id @param {(name: string) => string} names */
const nameOf = (cfg, id, names) => STAND_IN_NAMES[id] ?? (cfg.models[id] ? names(modelOf(cfg.models[id]).name) : id);

/**
 * The providers of Koe · Live's models, by name: while a live session listens, what you say goes there as sound, not to a speech-in entry.
 * @param {ModelConfig} cfg @returns {string[]}
 */
export const liveProviders = (cfg) => [...new Set((cfg.roles?.[KOE_REALTIME]?.models ?? []).filter((id) => abilityOf(cfg, id)?.kind === 'realtime')
  .map((id) => providerOf(cfg.providers[cfg.models[id].provider]).name))];

/**
 * Where what you say goes, for each speech-in entry in order. "Send audio to the model" goes to
 * the models that hear you (the main, Koe · Chat and quick-decision roles') that take audio.
 * @param {ModelConfig} cfg @param {{ dictation: boolean }} o  dictation: this browser has it
 * @returns {Where[]}
 */
export function whereHeard(cfg, { dictation }) {
  const names = modelNames(cfg);
  return (cfg.roles?.['speech-in']?.models ?? SPEECH_DEFAULTS['speech-in']).map((id) => {
    const name = nameOf(cfg, id, names);
    if (id === 'send-audio') {
      const hearers = ['main', KOE_CLASSIC, 'decide'].flatMap((r) => cfg.roles?.[r]?.models ?? []).filter((m) => callable(cfg, m) && modelOf(cfg.models[m]).input.includes('audio'));
      const places = [...new Set(hearers.map((m) => placeOf(cfg, m)))];
      return { id, name, where: places.length ? t`As sound, to the model that hears it: ${list(places, 'or')}.` : t`Only to a model that takes audio, and none of the models that hear you takes audio now: nothing goes this way.` };
    }
    if (id === 'dictation') {
      return { id, name, where: dictation ? t`The browser's own dictation hears it. An iPhone recognizes many languages on the phone itself and sends the others to Apple; Chrome uses Google's speech service. annai can't see which, and the Trace can't show it.` : t`This browser has no dictation: it is skipped.` };
    }
    return { id, name, where: callable(cfg, id) ? t`As sound, to ${placeOf(cfg, id)}, to be written down.` : t`This model is gone: it is skipped.` };
  });
}

/**
 * Where the browser's voices take her words: annai picks one by the sentence's language (speechLocale), so a sentence for each voice, with the languages
 * it speaks; those on this phone share one. @param {LanguageSettings} languages @param {(locale: string) => SystemVoice | null} voiceOf
 */
function browserSays({ spoken, answer }, voiceOf) {
  /** 'here': the voices on this phone; '': the browser's own pick. @type {Map<string, { languages: string[], voices: Set<string> }>} */
  const by = new Map();
  for (const l of answer ? [answer] : spoken) {
    const voice = voiceOf(l.locale);
    const key = voice?.local ? 'here' : voice?.id ?? '';
    const those = by.get(key) ?? { languages: [], voices: new Set() };
    those.languages.push(languageName(l.id));
    those.voices.add(voice?.name ?? '');
    by.set(key, those);
  }
  return sentences(...[...by].map(([key, those]) => {
    const [names, voices] = [list(those.languages), list([...those.voices], 'plain')];
    return key === 'here' ? t`In ${names}, spoken on this phone (${voices}): her words stay on it.`
      : key ? t`In ${names}, her words go to the online service behind ${voices}.`
        : t`In ${names}, the browser picks the voice: annai can't tell whether it speaks on this phone or online.`;
  }));
}

/**
 * Where what she says goes, for each speech-out entry in order. @param {ModelConfig} cfg
 * @param {{ browser: boolean, languages: LanguageSettings, voiceOf: (locale: string) => SystemVoice | null }} o  browser: this browser has a voice of its own;
 *   languages: what they speak, and she answers in; voiceOf: the voice it speaks a language with (browserVoiceFor)
 * @returns {Where[]}
 */
export function whereSaid(cfg, { browser, languages, voiceOf }) {
  const names = modelNames(cfg);
  return (cfg.roles?.['speech-out']?.models ?? SPEECH_DEFAULTS['speech-out']).map((id) => {
    const name = nameOf(cfg, id, names);
    if (id === 'browser-voice') {
      if (!browser) return { id, name, where: t`This browser has no voice of its own: it is skipped.` };
      return { id, name, where: browserSays(languages, voiceOf) };
    }
    return { id, name, where: callable(cfg, id) ? t`Her words go to ${placeOf(cfg, id)}, which sends back the sound.` : t`This voice is gone: it is skipped.` };
  });
}

/**
 * The browser voice she speaks with: the one chosen in Settings → Voice; else one on this phone for
 * the language, so her words stay on it; else the browser's default for the language, or its first
 * voice in it; else the browser's default. annai then asks for that voice by name, so what Settings →
 * Voice says is what speaks. null: the browser lists no voices (yet).
 * @param {SystemVoice[]} voices @param {{ chosen?: string, lang?: string }} o @returns {SystemVoice | null}
 */
export function browserVoiceFor(voices, { chosen, lang }) {
  const picked = chosen ? voices.find((v) => v.id === chosen) : undefined;
  if (picked) return picked;
  const want = String(lang ?? '').toLowerCase().replace('_', '-');
  const base = want.split('-')[0];
  const of = (/** @type {SystemVoice} */ v) => String(v.lang).toLowerCase().replace('_', '-');
  const same = (/** @type {SystemVoice} */ v) => of(v).split('-')[0] === base;
  return voices.find((v) => v.local && of(v) === want)
    ?? voices.find((v) => v.local && same(v))
    ?? voices.find((v) => v.default && same(v))
    ?? voices.find(same)
    ?? voices.find((v) => v.default)
    ?? null;
}
