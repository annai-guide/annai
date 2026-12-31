import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANGUAGES, nativeName, languageSettings, languagesText, screensText, distancesText, distancesOf, modelLanguages, speechLocale, dictationLocale, listedFor, strayLanguage, languageOf, englishAroundName, tagOf, NO_LANGUAGE } from '../../src/core/languages.js';

/** The sentence that ends the section for every setting, worded by its own condition (answers-natural, 2026-11-14). */
const NATIVE = " When you answer in a language other than English, say things the way a native speaker of that language would, and say what annai's English words mean instead of translating them word for word (a plan item marked fixed is one that can't be moved).";

/** The sentence that says what "the language they used" is before they have written or said anything (a first message annai wakes her for), worded by its own condition. @param {string} first the language */
const USED = (first) => `Answer in the language they used; before they have written or said anything in this conversation, answer in ${first}.`;

// Languages you speak (phase 2): the list, the setting read from the app settings, and the words models are told.

test('a language the browser has no name of its own for (Chromium\'s ICU and Cantonese) gets annai\'s: 粵語, never "Cantonese · Cantonese"', () => {
  const real = Intl.DisplayNames;
  const of = (/** @type {string} */ id) => /** @type {import('../../src/core/languages.js').Language} */ (LANGUAGES.find((l) => l.id === id));
  try {
    for (const lacking of [(/** @type {string} */ code) => (code === 'yue' ? 'Cantonese' : undefined), (/** @type {string} */ code) => code]) {
      // As Chromium answers: the English name, or the code back, for yue; the rest as the browser has them.
      /** @type {any} */ (Intl).DisplayNames = (class extends real { of(/** @type {string} */ code) { return code === 'yue' ? lacking(code) : super.of(code); } });
      assert.equal(nativeName(of('yue')), '粵語');
      assert.equal(nativeName(of('ja')), '日本語', 'one the browser has stays the browser\'s');
      assert.equal(nativeName(of('fil')), 'Filipino', 'and one whose own name is its English one stays so');
    }
  } finally {
    /** @type {any} */ (Intl).DisplayNames = real;
  }
});

test('every language has a name and the codes each model takes, and the browser knows its name for itself; ids are unique', () => {
  const ids = new Set(LANGUAGES.map((l) => l.id));
  assert.equal(ids.size, LANGUAGES.length);
  for (const l of LANGUAGES) {
    assert.ok(l.name && l.locale && l.iso && (l.live || l.id === 'yue'), l.id);
    assert.match(l.locale, /^[a-z]{2,3}(-[A-Za-z0-9]+)+$/, l.id);
  }
  assert.deepEqual(['ja', 'zh', 'zh-Hant', 'es'].map((id) => nativeName(/** @type {any} */ (LANGUAGES.find((l) => l.id === id)))), ['日本語', '简体中文', '繁體中文', 'español']);
  assert.equal(LANGUAGES.length, 42, 'the list has 42 languages');
  assert.equal(LANGUAGES.find((l) => l.id === 'yue')?.live, null, "Gemini Live's zh-Hant is not Cantonese: Cantonese has no Live code (review item 12)");
  const zh = LANGUAGES.find((l) => l.id === 'zh');
  assert.deepEqual([zh?.name, zh?.iso, zh?.live, zh?.google, zh?.locale], ['Chinese (Simplified)', 'zh', 'zh-Hans', 'cmn-Hans-CN', 'zh-CN']);
  const hant = LANGUAGES.find((l) => l.id === 'zh-Hant');
  assert.deepEqual([hant?.name, hant?.iso, hant?.live, hant?.google, hant?.locale], ['Chinese (Traditional)', 'zh', 'zh-Hant', 'cmn-Hant-TW', 'zh-TW'], 'its own row, Taiwan\'s codes (review F4)');
});

test('Chinese (Traditional) is its own row: the default on a Traditional phone, its dictation zh-TW, its line Traditional; an old saved "zh" stays Simplified (review F4)', () => {
  for (const tag of ['zh-TW', 'zh-HK', 'zh-MO', 'zh-Hant-TW']) {
    const s = languageSettings({}, tag);
    assert.deepEqual([s.spoken[0].id, s.spoken[0].name, s.spoken[0].locale, dictationLocale(s)], ['zh-Hant', 'Chinese (Traditional)', tag, tag], tag);
  }
  for (const tag of ['zh-CN', 'zh-SG', 'zh', 'zh-Hans-HK']) assert.equal(languageSettings({}, tag).spoken[0].id, 'zh', tag);
  const old = languageSettings({ languages: { spoken: ['zh', 'en'], answer: 'zh' } }, 'zh-TW');
  assert.deepEqual([old.spoken[0].id, old.spoken[0].name, dictationLocale(old), old.answer?.id], ['zh', 'Chinese (Simplified)', 'zh-CN', 'zh'], 'a list saved before keeps working, as Simplified');
  const listed = languageSettings({ languages: { spoken: ['zh-Hant', 'en'] } }, 'en-US');
  assert.equal(dictationLocale(listed), 'zh-TW');
  assert.equal(speechLocale(listed, '我們去吃飯吧'), 'zh-TW', 'Han is the listed Traditional Chinese for the browser voice');
  assert.deepEqual(modelLanguages(listed).spoken.map((l) => [l.iso, l.live, l.google]), [['zh', 'zh-Hant', 'cmn-Hant-TW'], ['en', 'en', 'en-US']]);
  assert.equal(tagOf('骨架', listed), 'zh-Hant');
  assert.equal(listedFor('Chinese', listed.spoken)?.id, 'zh-Hant');
  const both = languageSettings({ languages: { spoken: ['zh', 'zh-Hant', 'en'] } }, 'en-US');
  assert.equal(speechLocale(both, '我們去吃飯吧'), 'zh-TW', 'a Traditional sentence, both listed: the Traditional voice (the check of 18f87b78)');
  assert.equal(speechLocale(both, '我们去吃饭吧'), 'zh-CN');
  assert.equal(speechLocale(listed, '我们去吃饭吧'), 'zh-CN', 'a Simplified sentence with only Traditional listed: a Simplified voice');
  assert.equal(speechLocale(languageSettings({ languages: { spoken: ['zh', 'en'] } }, 'en-US'), '我們去吃飯吧'), 'zh-TW');
  assert.equal(speechLocale(both, '好的'), 'zh-CN', 'characters that tell nothing: the first listed');
  for (const tag of ['zh-yue', 'zh-yue-HK']) {
    const s = languageSettings({}, tag);
    assert.deepEqual([s.spoken[0].id, s.spoken[0].locale], ['yue', tag.replace('zh-yue', 'yue')], `${tag} is Cantonese, as the screens take it`);
  }
  assert.equal(languagesText(listed), `The user speaks Chinese (Traditional) and English; they may switch between these. ${USED('Chinese (Traditional)')} Never switch to another language because of one word you're unsure of; if you can't make out what they said, ask them to say it again.${NATIVE}`);
});

test('with nothing saved the setting is the browser\'s language, answering in the language she is spoken to', () => {
  const s = languageSettings({}, 'ja-JP');
  assert.deepEqual(s.spoken.map((l) => l.id), ['ja']);
  assert.equal(s.answer, null);
  assert.equal(s.explicit, false);
  assert.equal(languageSettings({}, 'en-GB').spoken[0].locale, 'en-GB', "the browser's own region is kept");
  assert.deepEqual(languageSettings({}, 'nb-NO').spoken.map((l) => [l.id, l.locale]), [['no', 'nb-NO']]);
  assert.deepEqual(languageSettings({}, undefined).spoken.map((l) => l.id), ['en']);
  assert.equal(languageSettings({}, 'not a locale!').spoken[0].id, 'en', 'a tag that is none: English');
});

test('with nothing saved, the browser\'s own tag is the locale, as before this branch: a language annai has no code for keeps its name and tag (review item 3); a line in Latin letters on a phone not written in them is English\'s (detector-next: the voice follows what the line shows)', () => {
  // et, is, eu, ur, lv, lt... were English; zh-Hant-TW dictated as zh-CN.
  for (const [tag, name, line] of [['et-EE', 'Estonian', 'Tere'], ['is', 'Icelandic', 'Tere'], ['eu-ES', 'Basque', 'Tere'], ['ur-PK', 'Urdu', 'آج رات کہاں کھائیں؟'], ['lv', 'Latvian', 'Tere'], ['lt-LT', 'Lithuanian', 'Tere']]) {
    const s = languageSettings({}, tag);
    assert.deepEqual([s.spoken[0].name, s.spoken[0].locale, s.explicit], [name, tag, false], tag);
    assert.equal(dictationLocale(s), tag, `${tag}: dictation in the browser's own language`);
    assert.equal(speechLocale(s, line), tag, `${tag}: and the browser voice`);
    assert.deepEqual(modelLanguages(s), { spoken: [], answer: null }, `${tag}: no protocol is given a hint`);
  }
  assert.equal(speechLocale(languageSettings({}, 'ur-PK'), 'Tere'), 'en-US', 'Latin letters on a phone not written in them (main: ur-PK)');
  const hant = languageSettings({}, 'zh-Hant-TW');
  assert.deepEqual([hant.spoken[0].id, hant.spoken[0].locale, dictationLocale(hant)], ['zh-Hant', 'zh-Hant-TW', 'zh-Hant-TW']);
  assert.equal(languageSettings({}, 'pt_BR').spoken[0].locale, 'pt-BR', 'a tag written with an underscore');
});

test('with nothing chosen the model is told what the phone is set to, not that the user speaks it: a Chinese speaker with an English phone is not told they speak English (review item 3)', () => {
  const one = languagesText(languageSettings({}, 'en-US'));
  assert.equal(one, `The user's phone is set to English, and they may speak other languages. ${USED('English')} Never switch to another language because of one word you're unsure of; if you can't make out what they said, ask them to say it again.${NATIVE}`);
  assert.match(languagesText(languageSettings({}, 'et-EE')), /^The user's phone is set to Estonian, and they may speak other languages\./);
  const fixed = languagesText(languageSettings({ languages: { answer: 'ja' } }, 'en-US'));
  assert.equal(fixed, `The user's phone is set to English. Always answer in Japanese, whatever language they use. Never switch to another language because of one word you're unsure of; if you can't make out what they said, ask them to say it again.${NATIVE}`);
  assert.doesNotMatch(languagesText(languageSettings({ languages: { spoken: ['en'] } }, 'ja')), /phone/, 'chosen: they speak it');
});

test('a saved setting is read in order; unknown ids and repeats are dropped; an empty list is no setting', () => {
  const s = languageSettings({ languages: { spoken: ['zh', 'en', 'xx', 'zh', 'ja'], answer: 'follow' } }, 'en-US');
  assert.deepEqual(s.spoken.map((l) => l.id), ['zh', 'en', 'ja']);
  assert.equal(s.explicit, true);
  assert.equal(s.answer, null);
  const onlyAnswer = languageSettings({ languages: { spoken: [], answer: 'ja' } }, 'fr');
  assert.deepEqual([onlyAnswer.explicit, onlyAnswer.spoken[0].id, onlyAnswer.answer?.id], [false, 'fr', 'ja'], 'a fixed answer language needs no list of its own');
  assert.equal(languageSettings({ languages: { spoken: ['en'], answer: 'ja' } }, 'fr').answer?.id, 'ja');
  assert.equal(languageSettings({ languages: { spoken: ['en'], answer: 'xx' } }, 'fr').answer, null, 'a language not in the list is follow');
  assert.equal(languageSettings({ languages: 'oops' }, 'fr').explicit, false);
});

test('what models are told (the user, 2026-10-23): the languages, that they may switch, never to switch for one word, and to ask again', () => {
  const three = languageSettings({ languages: { spoken: ['en', 'zh', 'ja'] } }, 'en-US');
  assert.equal(languagesText(three),
    `The user speaks English, Chinese (Simplified) and Japanese; they may switch between these. ${USED('English')} Never switch to another language because of one word you're unsure of; if you can't make out what they said, ask them to say it again.${NATIVE}`);
  assert.match(languagesText(languageSettings({ languages: { spoken: ['en', 'ja'] } }, 'en')), /^The user speaks English and Japanese; they may switch between these\. Answer in the language they used; before/);
  const one = languagesText(languageSettings({ languages: { spoken: ['en'] } }, 'en-US'));
  assert.match(one, /^The user speaks English\. Answer in the language they used; before/);
  assert.doesNotMatch(one, /switch between/);
  const fixed = languagesText(languageSettings({ languages: { spoken: ['en', 'ja'], answer: 'ja' } }, 'en'));
  assert.equal(fixed, `The user speaks English and Japanese. Always answer in Japanese, whatever language they use. Never switch to another language because of one word you're unsure of; if you can't make out what they said, ask them to say it again.${NATIVE}`);
});

// Fix round 2 (the re-review's finding 1): "the language they used" names none before their first line, and the first message annai wakes her for (the files
// moved into "Waiting with Shiori", a share into a new conversation) has none. The section says what to answer in then, by its own condition, so no wake
// needs a clause of its own (the real run: with only the clause, a Japanese user got English from Sonnet and Gemini). The model is told no words to say.
test('before the user has written or said anything she answers in the first language listed, or the phone\'s with nothing chosen; a fixed answer language needs no such sentence', () => {
  assert.equal(languagesText(languageSettings({ languages: { spoken: ['ja', 'en'] } }, 'en-US')).includes(USED('Japanese')), true, 'the first listed, not the phone\'s');
  assert.equal(languagesText(languageSettings({ languages: { spoken: ['en', 'ja'] } }, 'ja-JP')).includes(USED('English')), true);
  assert.equal(languagesText(languageSettings({}, 'ja-JP')).includes(USED('Japanese')), true, 'nothing chosen: the phone\'s, which the screens use too');
  assert.equal(languagesText(languageSettings({}, 'en-US')).includes(USED('English')), true, 'an English phone stays English');
  for (const app of [{ languages: { answer: 'ja' } }, { languages: { spoken: ['en', 'ja'], answer: 'ja' } }]) {
    assert.doesNotMatch(languagesText(languageSettings(app, 'en-US')), /before they have written/, 'always one language: nothing to add');
  }
  assert.doesNotMatch(languagesText(languageSettings({}, 'ja-JP')), /["“「]/, 'no words quoted for her to say');
});

// The user, 2026-11-14: "the japanese words seems bit 不自然 feels like english translated to japanese not native japanese". The real
// run before (answers-natural-r1) had annai's own English carried over word for word (a booking's "fixed" as 「時間固定」) and written
// connectives in chat. One sentence, always there and the same for every setting: its own words say when it applies, so no setting can
// leave a Japanese speaker without it (an English phone, nothing chosen, the user writing Japanese) and none branches on the language.
test('the section always ends with one sentence, worded by its own condition: say things as a native speaker would, and say what annai\'s English means', () => {
  for (const [what, app, locale] of /** @type {const} */ ([
    ['Japanese', { languages: { spoken: ['ja'] } }, 'ja-JP'],
    ['Chinese (Simplified)', { languages: { spoken: ['zh'] } }, 'zh-CN'],
    ['Chinese (Traditional)', { languages: { spoken: ['zh-Hant'] } }, 'zh-TW'],
    ['a Japanese phone, nothing chosen', {}, 'ja-JP'],
    ['English and Japanese, following the user', { languages: { spoken: ['en', 'ja'] } }, 'en-US'],
    ['always in Japanese, to a user who speaks English', { languages: { spoken: ['en', 'ja'], answer: 'ja' } }, 'en-US'],
    ['an English phone, always in Japanese', { languages: { answer: 'ja' } }, 'en-US'],
    ['English', { languages: { spoken: ['en'] } }, 'en-US'],
    ['an English phone, nothing chosen (a Japanese speaker may be typing)', {}, 'en-GB'],
    ['always in English, to a user who speaks Japanese', { languages: { spoken: ['ja', 'en'], answer: 'en' } }, 'ja-JP'],
    ['an app setting that is no setting', { languages: 'oops' }, 'en-US'],
  ])) {
    const text = languagesText(languageSettings(app, locale));
    assert.ok(text.endsWith(NATIVE), `${what}: ${text}`);
    assert.equal(text.split('native speaker').length, 2, `${what}: once`);
  }
  // Her personality sets the tone: the sentence sets no register of its own.
  assert.doesNotMatch(NATIVE, /friend|casual|polite|formal/);
});

test('what a model protocol is given is plain data: the codes of each language, in order, and the fixed answer language', () => {
  const m = modelLanguages(languageSettings({ languages: { spoken: ['en', 'zh', 'ja'], answer: 'ja' } }, 'en'));
  assert.deepEqual(m.spoken.map((l) => [l.iso, l.live, l.google]), [['en', 'en', 'en-US'], ['zh', 'zh-Hans', 'cmn-Hans-CN'], ['ja', 'ja', 'ja-JP']]);
  assert.equal(m.answer?.id, 'ja');
  assert.deepEqual(JSON.parse(JSON.stringify(m)), m, 'nothing but data: it crosses into a plugin');
  assert.equal(modelLanguages(languageSettings({}, 'en')).answer, null);
  // Until the user picks, the browser's language is only told in words: a hint that forces a Whisper-style model to English would
  // garble a Japanese speaker whose browser is in English, so no protocol is given one.
  assert.deepEqual(modelLanguages(languageSettings({}, 'en-US')), { spoken: [], answer: null });
  assert.equal(modelLanguages(languageSettings({ languages: { answer: 'ja' } }, 'en-US')).answer?.id, 'ja');
});

test('the browser voice: the answer language if fixed; else the language of the sentence among those listed; else the first', () => {
  const three = languageSettings({ languages: { spoken: ['en', 'zh', 'ja'] } }, 'en-US');
  assert.equal(speechLocale(three, 'Where should we eat?'), 'en-US');
  assert.equal(speechLocale(three, 'ラーメンを食べましょう'), 'ja-JP');
  assert.equal(speechLocale(three, '我们去吃饭吧'), 'zh-CN');
  assert.equal(speechLocale(languageSettings({ languages: { spoken: ['en', 'ja', 'zh'] } }, 'en'), '我们去吃饭吧'), 'zh-CN', 'Han alone is Chinese when Chinese is listed, even behind Japanese');
  assert.equal(speechLocale(languageSettings({ languages: { spoken: ['en', 'ja'] } }, 'en'), '大丈夫'), 'ja-JP', 'and Japanese when only that is');
  assert.equal(speechLocale(three, '한국어'), 'en-US', 'a language not listed: the first listed');
  assert.equal(speechLocale(languageSettings({ languages: { spoken: ['en', 'ja'], answer: 'ja' } }, 'en'), 'Hello'), 'ja-JP');
  assert.equal(speechLocale(three, ''), 'en-US');
  assert.equal(speechLocale(three), 'en-US');
});

test('phone dictation takes one tag, the first language listed, whatever Shiori answers in (review item 1: the answer language is for her voice, not for your ears)', () => {
  const fixed = languageSettings({ languages: { spoken: ['en', 'zh', 'ja'], answer: 'ja' } }, 'en-US');
  assert.equal(dictationLocale(fixed), 'en-US', 'you speak English first; she answers in Japanese');
  assert.equal(speechLocale(fixed, 'Hello'), 'ja-JP', 'her browser voice follows the answer language');
  assert.equal(dictationLocale(languageSettings({ languages: { spoken: ['ja', 'en'] } }, 'en-US')), 'ja-JP');
  assert.equal(dictationLocale(languageSettings({}, 'en-GB')), 'en-GB');
});

test('a very short transcript in a language that is not listed is stray: named, never a language change (the user, 2026-10-23)', () => {
  const en = languageSettings({ languages: { spoken: ['en', 'zh', 'ja'] } }, 'en-US');
  // The words Gemini Live wrote for short English replies on 2026-10-22.
  assert.equal(strayLanguage('¿Qué?', en), 'Spanish');
  assert.equal(strayLanguage('chưa', en), 'Vietnamese');
  assert.equal(strayLanguage('Aha.', en), '', 'English-looking: nothing to say');
  assert.equal(strayLanguage('parco', en), '', "a word no list can place isn't called foreign");
  assert.equal(strayLanguage('Yes.', en), '');
  // Words English shares with another language place nothing (the first real run: "No." was called Spanish).
  for (const said of ['No.', 'No', 'What?', 'All right.', 'Sure.', 'Okay.', 'Mm.']) assert.equal(strayLanguage(said, en), '', said);
  assert.equal(strayLanguage('はい', en), '', 'listed');
  assert.equal(strayLanguage('你好', en), '', 'listed');
  assert.equal(strayLanguage('안녕', en), 'Korean');
  assert.equal(strayLanguage('gracias señor', en), 'Spanish');
  assert.equal(strayLanguage('merci beaucoup', languageSettings({ languages: { spoken: ['en'] } }, 'en')), 'French');
  assert.equal(strayLanguage('Où est la gare, s’il vous plaît', en), '', 'a sentence is the user going on in another language, if they do: not a stray word');
  assert.equal(strayLanguage('¿Qué?', languageSettings({ languages: { spoken: ['en', 'es'] } }, 'en')), '', 'listed');
  assert.equal(strayLanguage('', en), '');
});

test('the stray flag does not call short English or a name foreign: one word of another language\'s list is not enough (review item 4)', () => {
  const en = languageSettings({ languages: { spoken: ['en', 'zh', 'ja'] } }, 'en-US');
  // Each was flagged by one hit in a small word list ("um" Portuguese, "as" Portuguese, "da" Portuguese...).
  for (const said of ['Um.', 'As well.', 'As usual.', 'Da.', 'O.', 'Son.', 'Al.', 'Van.', 'Op.', 'Die.', 'Den.', 'Dove.', 'Per se.', 'Des Moines.', 'Le Monde.', 'Hola.', 'Bonjour.', 'Gracias.', 'Merci.']) {
    assert.equal(strayLanguage(said, en), '', said);
  }
  // Two words of one language, or a mark only that language has, still place it.
  assert.equal(strayLanguage('¡Hola!', en), 'Spanish');
  assert.equal(strayLanguage('Não.', en), 'Portuguese');
  assert.equal(strayLanguage('Muchas gracias', en), '', 'one word of the list and no mark: not enough');
  assert.equal(strayLanguage('Hola gracias', en), 'Spanish');
  // Romanian "Bună" has an ă, which is not Vietnamese.
  assert.equal(strayLanguage('Bună', en), '');
});

test('kanji alone is Japanese when Japanese is listed and Chinese is not, and Chinese when Chinese is listed (review item 4)', () => {
  const ja = languageSettings({ languages: { spoken: ['en', 'ja'] } }, 'en');
  for (const said of ['了解', '大丈夫', '本当?', '無理', '々', '頑張って']) assert.equal(strayLanguage(said, ja), '', said);
  const zh = languageSettings({ languages: { spoken: ['en', 'zh'] } }, 'en');
  assert.equal(strayLanguage('大丈夫', zh), '');
  assert.equal(strayLanguage('はい', zh), 'Japanese', 'kana is Japanese, and only Japanese');
  // Han alone with neither listed is Chinese (there is no way to tell).
  assert.equal(strayLanguage('了解', languageSettings({ languages: { spoken: ['en'] } }, 'en')), 'Chinese');
  assert.deepEqual([listedFor('Chinese', ja.spoken)?.id, listedFor('Chinese', zh.spoken)?.id, listedFor('Japanese', zh.spoken)], ['ja', 'zh', null]);
});

test('CJK text is counted by character, not as one word: a sentence is not a short transcript, two characters are (review item 4)', () => {
  const en = languageSettings({ languages: { spoken: ['en'] } }, 'en');
  assert.equal(strayLanguage('안녕', en), 'Korean');
  assert.equal(strayLanguage('안녕하세요!', en), 'Korean', 'Korean writes its words apart: a run of Hangul is one word');
  assert.equal(strayLanguage('좋은 아침이에요', en), 'Korean');
  assert.equal(strayLanguage('지금 어디 있어요', en), '', 'three words');
  assert.equal(strayLanguage('오늘 저녁 어디서 먹을까요', en), '', 'a sentence');
  assert.equal(strayLanguage('ありがとうございます', en), '');
  assert.equal(strayLanguage('はい', en), 'Japanese');
  assert.equal(strayLanguage('我们今晚去哪里吃饭', en), '', 'nine characters: a sentence');
  assert.equal(strayLanguage('好', en), 'Chinese');
});

test('Vietnamese is placed by its own marks, including â, ê, ô and đ where no listed language uses them (review item 4, Step S6)', () => {
  const en = languageSettings({ languages: { spoken: ['en', 'zh', 'ja'] } }, 'en-US');
  assert.equal(strayLanguage('không', en), 'Vietnamese');
  assert.equal(strayLanguage('đúng', en), 'Vietnamese');
  assert.equal(strayLanguage('được', en), 'Vietnamese');
  assert.equal(strayLanguage('chưa', en), 'Vietnamese');
  // French and Portuguese use â, ê and ô: with either listed, those three marks alone say nothing.
  for (const spoken of [['en', 'fr'], ['en', 'pt']]) assert.equal(strayLanguage('không', languageSettings({ languages: { spoken } }, 'en')), '', spoken.join());
  assert.equal(strayLanguage('chưa', languageSettings({ languages: { spoken: ['en', 'fr'] } }, 'en')), 'Vietnamese', 'ư is Vietnamese only');
  assert.equal(strayLanguage('không', languageSettings({ languages: { spoken: ['en', 'vi'] } }, 'en')), '', 'listed');
});

test('languageOf names the language of a text by its script or its commonest words (moved from compaction; its word lists lost the words other languages share)', () => {
  assert.equal(languageOf('今日の夕食はどこにしますか'), 'Japanese');
  assert.equal(languageOf('我们今晚去哪里吃饭'), 'Chinese');
  assert.equal(languageOf('Is the Café Пушкин open on Sundays?'), 'English');
  assert.equal(languageOf('hmm'), '');
});

// A model goes by the letters it sees, so a line it reads says it is English where annai is sure; a wrong mark is worse than none.
test('englishAroundName: an English sentence with a name in Han or katakana inside it, and no other line', () => {
  /** @type {[string, boolean][]} */
  const rows = [
    // The sentence, with the name inside it: an ASCII mark after a name keeps it inside.
    ['What is 白山市 known for?', true],
    ['How do I get to 清水寺 from here?', true],
    ['Is 一蘭 open now?', true],
    ['Where is 天安门?', true],
    ['Is ドン・キホーテ open now?', true],
    ['where is 清水寺?', true],
    ['How much does the 高山 bus cost?', true],
    ['Is 東京都現代美術館 open?', true], // more characters than letters
    // It ends in them: the request may be in those letters, whatever spaces and full-width marks follow.
    ['where is 清水寺', false],
    ['where is 清水寺？ ', false],
    ['Please wait to be seated 中文意思', false],
    ['Where is 清水寺 https://example.com/map', false], // an address is no one's words
    // It starts in them.
    ['翻译一下: Where is the station?', false],
    // Hiragana, Hangul or a small word of Chinese's may be a sentence.
    ['Is すき家 open near the station?', false],
    ['Is 광장시장 open tonight?', false],
    ['How do I say 你好吗 to him?', false],
    // Not two small words of English, beside the words names hold.
    ['What time does 兼六園 close?', false],
    ['Museum of the 清水寺 and gardens?', false],
    ['The Museum of Modern Art 几点关门?', false],
    ['¿Dónde está 清水寺, por favor?', false],
    ['Czy to jest 清水寺? Jak to daleko?', false], // one of English's words, twice
    ['Was kostet 清水寺? Was kann man dort sehen?', false],
    // Lines a review found marked wrongly (2026-12-31).
    ['Los Angeles 到 Las Vegas 开车多久', false],
    ['Translate 你好吗', false],
    ['Translate: 本日は休業とさせていただきます', false],
    ['Musée des Arts et Métiers 门票', false],
    ['Big Sur 今天开门吗？', false],
    ['Nepentheは何時まで？', false],
    // One kind of letters.
    ['Tell me about the town we are in.', false],
    ['少々お待ちください', false],
    ['白山市？', false],
  ];
  assert.deepEqual(rows.map(([line]) => [line, englishAroundName(line)]), rows);
});

// Localization L3: a line's language as a BCP 47 tag, for `lang` (the font and the screen reader's voice follow it).

test('tagOf: kana is ja, Han alone the listed Chinese (else ja when only ja is listed; with both listed, the screens\' language when it is one of them, else the first listed: detector-next, as Han that says neither is either\'s), Hangul ko, Latin and the unsure nothing', () => {
  const only = (/** @type {string[]} */ ids, /** @type {string} */ locale = 'en-US', /** @type {any} */ app = { languages: { spoken: ids } }) => languageSettings(ids.length ? app : {}, locale);
  const en = only(['en']);
  assert.equal(tagOf('直角三角形の骨組みです。', en), 'ja');
  assert.equal(tagOf('ありがとう', en), 'ja');
  assert.equal(tagOf('カレー', en), 'ja');
  assert.equal(tagOf('直角三角形的骨架，这是我们说的。', en), 'zh-Hans', 'Han alone is Chinese when neither is listed');
  assert.equal(tagOf('直角三角形的骨架', only(['en', 'zh'])), 'zh-Hans');
  assert.equal(tagOf('直角三角形的骨架', only(['yue'])), 'yue-Hant');
  assert.equal(tagOf('骨格', only(['en', 'ja'])), 'ja', 'Han alone is Japanese when only Japanese is listed');
  assert.equal(tagOf('骨格', only(['ja', 'zh'])), 'ja', 'and the first listed when both are, under screens that are neither (before detector-next: zh-Hans)');
  assert.equal(tagOf('骨格', only(['zh', 'ja'])), 'zh-Hans');
  assert.equal(tagOf('骨格', only(['ja', 'zh']), false, 'zh-Hans'), 'zh-Hans', 'with both listed, the screens\' language when it is one of them (fix round 1: only languages-placed pinned it; without it, ja)');
  assert.equal(tagOf('骨格', only(['zh', 'ja']), false, 'ja'), 'ja', 'and Japanese screens, with Chinese listed first');
  assert.equal(tagOf('骨架', languageSettings({}, 'zh-TW')), 'zh-Hant', "a Traditional Chinese phone's Chinese is Traditional");
  assert.equal(tagOf('骨架', languageSettings({}, 'zh-Hant-HK')), 'zh-Hant');
  assert.equal(tagOf('骨架', languageSettings({}, 'ja-JP')), 'ja', 'with nothing chosen, the phone is what is listed');
  assert.equal(tagOf('안녕하세요', en), 'ko');
  assert.equal(tagOf('สวัสดีครับ', en), 'th');
  assert.equal(tagOf('Привіт, як справи', only(['en', 'uk'])), 'uk');
  assert.equal(tagOf('Привет', en), 'ru');
  assert.equal(tagOf('Where is the station, please?', en), '', 'Latin text is not guessed: a wrong tag would give it the wrong voice');
  assert.equal(tagOf('Gracias, ¿dónde está?', en), '');
  assert.equal(tagOf('', en), '');
  assert.equal(tagOf('42 · 7:30', en), '');
  assert.equal(tagOf('Kyoto 京都 station', en), '', 'a place name in an English line is no Chinese');
});

test('tagOf: under Traditional Chinese screens, Han that does not tell its script is Traditional (l10n-zh-Hant)', () => {
  const only = (/** @type {string[]} */ ids) => languageSettings({ languages: { spoken: ids } }, 'en-US');
  assert.equal(tagOf('骨架', only(['en', 'zh']), false, 'zh-Hant'), 'zh-Hant', "the listed Chinese is the list's (zh-CN), the screens' is Traditional");
  assert.equal(tagOf('骨架', only(['en']), false, 'zh-Hant'), 'zh-Hant', 'and with no Chinese listed');
  assert.equal(tagOf('骨架', only(['en', 'zh']), false, 'en'), 'zh-Hans', 'other screens are as before');
  assert.equal(tagOf('这是我们说的', only(['en', 'zh']), false, 'zh-Hant'), 'zh-Hans', 'Simplified characters still say Simplified');
  assert.equal(tagOf('骨格', only(['en', 'ja']), false, 'zh-Hant'), 'ja', 'and Japanese, alone in the list, is still Japanese');
  assert.equal(tagOf('直角三角形的骨架', only(['yue']), false, 'zh-Hant'), 'yue-Hant');
});

test('tagOf: a phone locale that names its script is that script, whatever its region: zh-Hans-HK is Simplified (Step)', () => {
  assert.equal(tagOf('骨架', languageSettings({}, 'zh-Hans-HK'), false, 'zh-Hans'), 'zh-Hans');
  assert.equal(tagOf('骨架', languageSettings({}, 'zh-Hans-TW'), false, 'zh-Hans'), 'zh-Hans');
  assert.equal(tagOf('骨架', languageSettings({}, 'zh-HK'), false, 'zh-Hans'), 'zh-Hant', 'a region alone still says Traditional');
  assert.equal(tagOf('骨架', languageSettings({}, 'zh-MO'), false, 'en'), 'zh-Hant');
  assert.equal(tagOf('骨架', languageSettings({}, 'zh-SG'), false, 'en'), 'zh-Hans');
  assert.equal(tagOf('骨架', languageSettings({}, 'yue-CN'), false, 'zh-Hans'), 'yue-Hans', 'a Simplified Cantonese phone writes Simplified (Step on ae4c81db)');
  assert.equal(tagOf('骨架', languageSettings({}, 'yue-Hans'), false, 'en'), 'yue-Hans');
  assert.equal(tagOf('骨架', languageSettings({}, 'yue-HK'), false, 'en'), 'yue-Hant');
});

test('tagOf: Shiori\'s own lines take the answer language only where the text agrees with it', () => {
  const answers = (/** @type {string} */ id, /** @type {string[]} */ spoken = ['en', 'zh', 'ja']) => languageSettings({ languages: { spoken, answer: id } }, 'en-US');
  assert.equal(tagOf('骨架', answers('ja'), true), 'ja', 'Han alone, with Japanese fixed, is Japanese though Chinese is listed too');
  assert.equal(tagOf('骨架', answers('zh'), true), 'zh-Hans');
  assert.equal(tagOf('ありがとう', answers('ja'), true), 'ja');
  assert.equal(tagOf('ありがとう', answers('follow'), true), 'ja');
  assert.equal(tagOf('Kiyomizu-dera opens at 6.', answers('en'), true), 'en', 'Latin text, with a Latin answer language, is in it');
  assert.equal(tagOf('Hola', answers('es'), true), 'es');
  assert.equal(tagOf('Hello', languageSettings({ languages: { spoken: ['en', 'no'], answer: 'no' } }, 'en-US'), true), 'nb');
  assert.equal(tagOf('Kiyomizu-dera opens at 6.', answers('ja'), true), '', 'a Latin line is not Japanese because she answers in Japanese');
  assert.equal(tagOf('Hello', answers('follow'), true), '', 'following the user, her line is whatever it looks like');
  assert.equal(tagOf('Hello', answers('en'), false), '', 'the answer language is only hers');
  assert.equal(tagOf('ありがとう', answers('en'), true), 'ja', 'a Japanese line is Japanese though she answers in English');
  assert.equal(tagOf('这是我们说的', answers('en'), true), 'zh-Hans');
  assert.equal(tagOf('https://example.com/kiyomizu', answers('en'), true), '', 'an address has no language');
  assert.equal(tagOf('42 · 7:30', answers('en'), true), '');
  assert.equal(tagOf('清水寺 https://example.com/kiyomizu', answers('ja', ['en', 'ja']), true), 'ja', 'the address is not counted');
});

test('tagOf: a line that is mostly Chinese, Japanese or Korean is, whatever Latin words it has; one with a loan word is not', () => {
  const en = languageSettings({}, 'en-US');
  assert.equal(tagOf('TeamLab Planets は豊洲にあります。', en), 'ja');
  assert.equal(tagOf('Shibuya Sky のチケットは 2,000円です', en), 'ja');
  assert.equal(tagOf('iPhone 15 Pro 多少钱？', en), 'zh-Hans');
  assert.equal(tagOf('Meet at 渋谷駅 at noon', en), '');
  assert.equal(tagOf('Kyoto 京都 station', en), '');
  assert.equal(tagOf('Take the 駅 train', en), '');
});

test('tagOf: Simplified or Traditional Chinese is told by the characters, the phone and the list only settling a tie', () => {
  const only = (/** @type {string[]} */ ids, /** @type {string} */ locale = 'en-US') => languageSettings({ languages: { spoken: ids } }, locale);
  assert.equal(tagOf('我們明天去故宮吧', only(['en', 'zh'])), 'zh-Hant');
  assert.equal(tagOf('我们明天去故宫吧', only(['en', 'zh'])), 'zh-Hans');
  assert.equal(tagOf('我們明天去故宮吧', languageSettings({}, 'zh-CN')), 'zh-Hant', 'a Simplified phone, a Traditional line');
  assert.equal(tagOf('我们明天去故宫吧', languageSettings({}, 'zh-TW')), 'zh-Hans', 'a Traditional phone, a Simplified line');
  assert.equal(tagOf('故宮', languageSettings({}, 'zh-TW')), 'zh-Hant', 'no telling characters: the phone decides');
  assert.equal(tagOf('故宮', only(['en', 'zh'])), 'zh-Hans');
  assert.equal(tagOf('我们明天去故宫吧', only(['yue', 'zh'])), 'zh-Hans', 'Simplified is Mandarin, though Cantonese is listed first');
  assert.equal(tagOf('我們明天去故宮吧', only(['yue', 'zh'])), 'yue-Hant');
  assert.equal(tagOf('这是我们说的', only(['en', 'ja'])), 'zh-Hans', 'characters Japanese does not use are Chinese though only Japanese is listed');
  assert.equal(tagOf('中国', only(['en', 'ja'])), 'ja', 'characters Japanese shares are not');
  assert.equal(tagOf('我們明天去故宮吧', { ...only(['en']), answer: /** @type {any} */ (languageSettings({ languages: { spoken: ['zh'] } }, 'en-US').spoken[0]) }, true), 'zh-Hant', 'Shiori answering in Chinese: the line\'s own characters');
});

// Localization L4: under screens that are not in Latin letters, a line in another script never takes the screens' language.

test('tagOf under Japanese or Chinese screens: a Latin line is the one listed Latin-script language, else the one its words name, else no language', () => {
  const listed = (/** @type {string[]} */ ids, /** @type {string | undefined} */ answer = undefined) => languageSettings({ languages: { spoken: ids, ...(answer ? { answer } : {}) } }, 'ja-JP');
  for (const ui of ['ja', 'zh-Hans', 'ko']) {
    assert.equal(tagOf('Where is the station, please?', listed(['en', 'ja']), false, ui), 'en', `exactly one Latin language is listed (${ui} screens)`);
    assert.equal(tagOf('Kiyomizu-dera opens at 6.', listed(['ja', 'en']), false, ui), 'en');
    assert.equal(tagOf('Où est la gare, merci beaucoup', listed(['en', 'fr', 'ja']), false, ui), 'fr', 'two are listed: the words say which');
    assert.equal(tagOf('Kiyomizu-dera', listed(['en', 'fr', 'ja']), false, ui), NO_LANGUAGE, 'and with nothing to go on, no language, not the screens\'');
    assert.equal(tagOf('Where is the station, please?', listed(['ja']), false, ui), 'en', 'none listed: the words say English');
    assert.equal(tagOf('Hmm', listed(['ja']), false, ui), NO_LANGUAGE);
  }
  assert.equal(tagOf('Where is the station, please?', listed(['en', 'ja']), false, 'en'), '', 'English screens: Latin text still inherits');
  assert.equal(tagOf('Where is the station, please?', listed(['en', 'ja'])), '', 'and so by default');
});

test('tagOf under Japanese screens: lines in a script annai has no table row for are no language, and the rest are told as before', () => {
  const s = languageSettings({ languages: { spoken: ['en', 'bn', 'ja'] } }, 'ja-JP');
  assert.equal(tagOf('আমি কিয়োটো যাচ্ছি', s, false, 'ja'), NO_LANGUAGE);
  assert.equal(tagOf('আমি কিয়োটো যাচ্ছি', s, false, 'en'), '', 'under English screens it inherits, as every unsure line does');
  assert.equal(tagOf('42 · 7:30', s, false, 'ja'), '', 'figures have no language to be wrong about');
  assert.equal(tagOf('', s, false, 'ja'), '');
  assert.equal(tagOf('直角三角形の骨組みです。', s, false, 'ja'), 'ja');
  assert.equal(tagOf('这是我们说的', s, false, 'ja'), 'zh-Hans', 'Chinese under Japanese screens is Chinese');
  assert.equal(tagOf('안녕하세요', s, false, 'zh-Hans'), 'ko');
});

test('tagOf: Shiori\'s line in a script annai has no table row for (Bengali, Tamil) is her answer language, by the script; an English line is not', () => {
  const answers = (/** @type {string} */ id) => languageSettings({ languages: { spoken: ['en', id], answer: id } }, 'en-US');
  for (const id of ['bn', 'ta']) {
    assert.equal(tagOf('Kiyomizu-dera opens at 6.', answers(id), true), '', `an English line is not ${id}`);
    assert.equal(tagOf('Kiyomizu-dera opens at 6.', answers(id), true, 'ja'), 'en', `under Japanese screens it is the one Latin language listed (${id})`);
  }
  assert.equal(tagOf('Hola', answers('es'), true, 'ja'), 'es', 'a Latin answer language still tells a Latin line');
  for (const ui of ['en', 'ja']) {
    assert.equal(tagOf('আমি কিয়োটো যাচ্ছি', answers('bn'), true, ui), 'bn', `her Bengali line is Bengali (${ui} screens)`);
    assert.equal(tagOf('நான் கியோட்டோ போகிறேன்', answers('ta'), true, ui), 'ta');
    assert.equal(tagOf('আমি Kyoto যাচ্ছি', answers('bn'), true, ui), 'bn', 'mostly Bengali');
  }
  assert.equal(tagOf('நான் கியோட்டோ போகிறேன்', answers('bn'), true, 'en'), '', 'Tamil is not the Bengali she answers in');
  assert.equal(tagOf('আমি যাচ্ছি', answers('bn'), false, 'ja'), NO_LANGUAGE, 'the answer language is only hers');
});

test('the screens\' names Shiori is told (localization L6): one stable line under screens not in English, none in English', () => {
  const names = 'Settings (設定), Models (モデル)';
  const ja = screensText('ja', names);
  assert.equal(ja, "annai's screens are in Japanese. When you name a screen, a setting or a button, use the name it shows: Settings (設定), Models (モデル). This doesn't change the language you answer in.");
  assert.equal(screensText('ja', names), ja, 'the same words every time, so the cached prefix holds');
  assert.match(screensText('zh-Hans', '设置'), /^annai's screens are in Simplified Chinese\./);
  for (const tag of ['en', 'en-US', 'en-GB', 'en-XA']) assert.equal(screensText(tag, names), '', tag);
  assert.equal(screensText('ja', ''), '', 'no names, no line');
});

test('a Distances choice is told to Shiori; Automatic says nothing (localization L6)', () => {
  assert.equal(distancesText({}), '');
  assert.equal(distancesText({ languages: { distances: null } }), '');
  assert.equal(distancesText({ languages: { distances: 'mi' } }), "Give distances in miles, as annai's screens show them, whatever their profile says.");
  assert.equal(distancesText({ languages: { distances: 'km' } }), "Give distances in kilometres, as annai's screens show them, whatever their profile says.");
  for (const odd of ['parsecs', 'toString', 'constructor', '__proto__', 7, null]) assert.equal(distancesText({ languages: { distances: odd } }), '', String(odd));
  assert.equal(distancesText({ languages: 'mi' }), '');
  assert.deepEqual([distancesOf({ languages: { distances: 'km' } }), distancesOf({ languages: { distances: 'toString' } }), distancesOf({})], ['km', null, null]);
});
