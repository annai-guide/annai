import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setWords, t } from '../../src/core/l10n.js';

// The Conversation, voice and Shiori's screens in Japanese (localization L5c), with the drafts that ship, beside what a model reads
// of the same events: that stays English. annai's words in the Conversation are made at display from an event's data; the words
// stored with it (a wake's reason, a reminder's [annai] line) are the model's, and never translated.

setWords('ja', JSON.parse(await readFile(new URL('../../l10n/ja.json', import.meta.url), 'utf8')));
after(() => setWords('en', null));
// Imported once the words are set, as boot.js sets them before main.js loads: words made at a module's top level are Japanese too.
const { wokeText, reminderParts, announced, movedWords, wentWords, sourceOf } = await import('../../src/ui/screens/talk.js');
const { traceSummary } = await import('../../src/ui/screens/trace.js');
const { SYSTEM } = await import('../../src/ui/talk-panel.js');
const { sample } = await import('../../src/ui/speech-check.js');
const { speaksScreens } = await import('../../src/ui/format.js');
const { Transcript } = await import('../../src/core/agent/transcript.js');

/** The text of the transcript's last line once an event is applied. @param {any} e */
function lastLine(e) {
  const tr = new Transcript();
  tr.apply({ seq: 1, ...e }, { texts: {}, images: [] });
  return /** @type {any} */ (tr.messages.at(-1)?.parts[0])?.text;
}

test('a wake is shown from its kind in the screens\' words, each kind once; the model reads its reason as given, in English', () => {
  const reasons = [{ kind: 'file', text: 'The user added files: /files/hotel.pdf.' }];
  assert.equal(wokeText(reasons), '追加されたファイルを確認するため、Shioriが起動しました。');
  assert.equal(lastLine({ type: 'wake', data: { id: 'w-1', reasons } }), '[annai] The user added files: /files/hotel.pdf.');
  // A plugin's by its name; two kinds are two sentences, side by side with no space in Japanese; a kind annai doesn't know, plainly.
  const plugin = { kind: 'plugin', plugin: 'trail', text: 'the trail closes at dusk' };
  assert.equal(wokeText([plugin, plugin, { kind: 'live', text: 'The user turned GPS on.' }], () => 'Trail'),
    'プラグイン「Trail」のため、Shioriが起動しました。GPSがオンになったため、Shioriが起動しました。');
  assert.equal(wokeText([{ kind: 'someday', text: 'Something new.' }]), 'Shioriが起動しました。');
  // What fired and which files come from the wake's data; the model still reads its English reason.
  const fired = { kind: 'trigger', text: 'Your watch w1 (at 15:00) fired: the time came. Its reminder: "お茶の時間"', titles: ['お茶の時間'] };
  assert.equal(wokeText([fired]), 'リマインダーまたは見守り中の項目1件（お茶の時間）のため、Shioriが起動しました。');
  assert.equal(wokeText([{ kind: 'file', text: 'x', files: ['/files/hotel.pdf'] }]), '追加されたファイル1件（hotel.pdf）を確認するため、Shioriが起動しました。');
  assert.equal(lastLine({ type: 'wake', data: { id: 'w-2', reasons: [fired] } }), `[annai] ${fired.text}`);
});

test('a reminder line is made from its data, said aloud or not, a reminder or her answer; the model is told in English', () => {
  const line = (/** @type {any} */ d) => reminderParts({ text: 'Tea.', ...d }, () => ({}), () => ({}), (_, a) => a.text);
  assert.deepEqual(line({}), ['リマインダー：', 'Tea.', '']);
  assert.deepEqual(line({ aloud: true }), ['リマインダー（読み上げ）：', 'Tea.', '']);
  assert.deepEqual(line({ title: "Shiori's answer" }), ['Shioriの答え：', 'Tea.', '']);
  assert.equal(lastLine({ type: 'reminder', data: { watch: 'w', text: 'Leave at 5.', aloud: true } }),
    '[annai] Shown and said aloud by annai itself, since you couldn\'t be reached: "Leave at 5." The user has it; there is nothing more to tell them about it.');
});

test("the announcer's labels are the screens' words, and her words are left as she said them", () => {
  assert.deepEqual(announced('out.ask', '', 'Where should we eat?', ['Ramen', 'Sushi']), ['Shioriの質問：', 'Where should we eat?', '選択肢：Ramen、Sushi。']);
  assert.deepEqual(announced('out.show', 'Trail', 'Pfeiffer Falls'), ['Shiori（Trail）：', 'Pfeiffer Falls', '']);
  assert.deepEqual(announced('out.show', '', '', [], { image: 'x' }), ['Shiori：', '写真', '']);
});

test("Try this model's instructions stay English for the model; the voice sample is in the screens' language when the user speaks it, else English", () => {
  assert.match(SYSTEM, /^You are a helpful travel assistant inside the annai app\./);
  assert.equal(sample(true), 'こんにちは。こんな声でお話しします。');
  assert.equal(sample(false), 'Hello! This is how I sound when I talk to you.');
});

test('words sent as the user\'s are in the screens\' language only when the user speaks it: their Languages, else the phone\'s (the user, 2026-10-24)', () => {
  assert.equal(speaksScreens({ languages: { spoken: ['en', 'ja'] } }), true);
  assert.equal(speaksScreens({ languages: { spoken: ['en'] } }), false);
  assert.equal(speaksScreens({}), /^ja\b/.test(navigator.language));
});

test('wentWords in Japanese: the conversation goes on in the trip, named as a value; the conversation stays', () => {
  assert.equal(wentWords('京都'), 'Shioriがこの会話の続きを「京都」に移しました。');
  assert.equal(wentWords(null), 'Shioriがこの会話の続きを別の会話に移しましたが、その会話はもう削除されています。');
});

test('movedWords in Japanese: whole sentences, the title as a value', () => {
  assert.equal(movedWords({ to: 't', started: true, count: 2 }, 'アンカレッジ'), 'Shioriがファイルをもとに「アンカレッジ」を始めました。');
  assert.equal(movedWords({ to: 't', started: false, count: 1 }, '京都'), 'Shioriがファイル1件を「京都」に移しました。');
  assert.equal(movedWords({ to: 't', started: false, count: 1 }, null), 'Shioriはファイルを別の会話に移しましたが、その会話は削除されています。');
});

// Provider words, step 2: the grounded card names its search in the screens' language, as Google writes it, from what an entry holds
// (Gemini's plugin writes "Google Search"; another plugin may write none), so a conversation from before this version reads the same.
test("a grounded reply's card and its line read aloud name Google Search as Google writes it in each language, an older entry's too; another search as it gave it", async () => {
  try {
    for (const [tag, name, title, aloud] of [['ja', 'Google 検索', 'Google 検索から', 'Google 検索より。'], ['zh-Hans', 'Google 搜索', '来自 Google 搜索', '来自 Google 搜索。'],
      ['zh-Hant', 'Google 搜尋', '來自 Google 搜尋', '來自 Google 搜尋。']]) {
      setWords(tag, JSON.parse(await readFile(new URL(`../../l10n/${tag}.json`, import.meta.url), 'utf8')));
      for (const d of [{ source: 'Google Search' }, { source: '' }, {}]) assert.equal(sourceOf(d), name, `${tag} ${JSON.stringify(d)}`);
      // As the card's title and the line read aloud put it (talk.js, groundedCard and the announcer).
      assert.equal(t`From ${sourceOf({ source: 'Google Search' })}`, title);
      assert.equal(t`From ${sourceOf({ source: 'Google Search' })}.`, aloud);
      assert.equal(sourceOf({ source: 'Brave Search' }), 'Brave Search');
    }
  } finally {
    setWords('ja', JSON.parse(await readFile(new URL('../../l10n/ja.json', import.meta.url), 'utf8')));
  }
});

// The Trace names the source as the card does (one place gives the name, sourceOf), and an entry with none isn't a bare "from".
test("the Trace's row for a grounded reply names Google Search in each language as its card does, an entry with no source too; another as it gave it", async () => {
  try {
    for (const [tag, name] of [['ja', 'Google 検索'], ['zh-Hans', 'Google 搜索'], ['zh-Hant', 'Google 搜尋']]) {
      const ui = JSON.parse(await readFile(new URL(`../../l10n/${tag}.json`, import.meta.url), 'utf8'));
      setWords(tag, ui);
      const from = (/** @type {string} */ who) => ui.o1nqez.replace('{0}', who);
      for (const source of ['Google Search', '', undefined]) {
        assert.equal(traceSummary({ type: 'grounded', data: { source, text: 'Open till 10.', links: [] } }).split(' · ')[0], from(name), `${tag} ${JSON.stringify(source)}`);
      }
      assert.equal(traceSummary({ type: 'grounded', data: { source: 'Brave Search', text: 'Open till 10.', links: [] } }).split(' · ')[0], from('Brave Search'));
    }
  } finally {
    setWords('ja', JSON.parse(await readFile(new URL('../../l10n/ja.json', import.meta.url), 'utf8')));
  }
});
