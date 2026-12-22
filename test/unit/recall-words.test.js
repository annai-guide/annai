// recall finds what was said by its words (spec §7.2): any order, near forms, Japanese and Chinese; the best five; true words when nothing is found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { selfTools } from '../../src/core/agent/self-tools.js';

/**
 * A made-up talk: each row is an exchange, its lines "user: …" (typed), "said: …" (heard), "her: …" or "tool: …" (a file she read), and the
 * question recall is called for at its end (null: none).
 * @param {string[][]} rows @param {string | null} [question]
 */
async function talk(rows, question = 'What did I say about that?') {
  const store = createMemoryStore();
  const ws = new Workspace(store);
  await ensureBaseScopes(ws);
  const trip = await createTrip(ws, { title: 'Made up' });
  let n = 0;
  const add = async (/** @type {string} */ type, /** @type {any} */ data, /** @type {[string, string][]} */ texts = []) => (await record(store, trip, { type, actor: 'x', data, texts })).seq;
  /** @type {number[]} */
  const seqs = [];
  for (const lines of question === null ? rows : [...rows, [`said: ${question}`]]) {
    const wake = `w-${++n}`;
    await add('wake', { id: wake, reasons: [{ kind: 'user', text: 'typed' }] });
    for (const l of lines) {
      const [, who, text] = /** @type {RegExpExecArray} */ (/^(\w+): ([^]*)$/.exec(l));
      if (who === 'user') seqs.push(await add('msg.user', { wake }, [['text', text]]));
      else if (who === 'said') seqs.push(await add('heard', { id: `s-${n}`, wake, ms: 900, source: 'live', text }));
      else if (who === 'aside') seqs.push(await add('heard', { id: `s-${n}`, wake, ms: 900, source: 'live', dismissed: true, text }));
      else if (who === 'her') seqs.push(await add('out.speak', { id: `o-${n}`, wake }, [['text', text]]));
      else {
        await add('tool.call', { id: `c-${n}`, name: 'read', wake, input: { path: `/trip/notes/${n}.md` } });
        seqs.push(await add('tool.result', { id: `c-${n}`, name: 'read', wake, ok: true }, [['content', text]]));
      }
    }
  }
  const tool = /** @type {any} */ (selfTools(/** @type {any} */ ({ store, scope: trip })).find((x) => x.name === 'recall'));
  /** @param {any} input @param {string} [half] @returns {Promise<string>} */
  const recall = (input, half) => tool.run(typeof input === 'string' ? { query: input } : input, { wake: 'w-now', half });
  return { recall, seqs, add };
}
/** The exchanges of an answer, without the line above them. @param {string} out */
const places = (out) => out.split('\n\n').filter((p) => p.startsWith('#'));
/** The rows, padded with talk that holds none of the words asked for. @param {number} n */
const chatter = (n) => Array.from({ length: n }, (_, i) => [`user: Is stop ${i} on today's plan?`, `her: Yes, at ${i} past noon.`]);

// The two misses on real Gemini (2026-12-22), as made-up lines.
const FERRY = ["said: Of the two ferries home, the seven o'clock one is cheaper than the nine o'clock one.", 'her: Got it.'];
const LODGE = [
  ['said: I booked the lodge under my aunt\'s maiden name, which is Marlowe.', 'her: Noted.'],
  ['user: When do we check in today?', 'her: You check in at the lodge at five thirty.'],
  ['user: Is anything planned before nine?', 'her: Yes, breakfast at the lodge at eight.'],
  ["user: What's first tomorrow?", 'her: Breakfast at the lodge.'],
  ['user: Where is breakfast?', 'her: At the lodge.'],
  ['user: Where do we park tonight?', 'her: Behind the lodge.'],
  ['user: What time should we be at the lodge?', 'her: By half past five.'],
];

test('the ferry: words in any order, near forms of them too', async () => {
  const { recall } = await talk([['user: What time is the ferry this morning?', 'her: The ferry leaves at seven.'], FERRY, ...chatter(8)], 'Which of the two ferries home did I say was cheaper?');
  for (const q of ['cheaper ferry', 'ferry cheaper', 'cheap ferries', 'Cheapest ferry?']) assert.match(await recall(q), /#\d+ user said: Of the two ferries home, the seven o'clock one is cheaper/, q);
});

test('the lodge: with more places than five, what the user told comes before the rest, and the answer says there are more', async () => {
  const { recall } = await talk([...LODGE, ...chatter(3)], 'What name did I say the lodge is booked under?');
  const out = await recall('lodge');
  assert.match(out, /maiden name, which is Marlowe/);
  assert.equal(places(out).length, 5);
  assert.match(out, /^The best 5 of 7 places: add a word to find others\.\n\n#/);
  assert.deepEqual(places(out).map((p) => /user(?: said)?: (.*)/.exec(p)?.[1].slice(0, 20)), ['I booked the lodge un', "What's first tomorrow", 'Where is breakfast?', 'Where do we park ton', 'What time should we '].map((s) => s.slice(0, 20)), 'in the order they were said; between equals, the later ones');
});

test('five places are all there are: no line above them', async () => {
  const { recall } = await talk([...LODGE.slice(0, 2), ...LODGE.slice(3, 6)]);
  const out = await recall('lodge');
  assert.equal(places(out).length, 5);
  assert.ok(out.startsWith('#'), out);
});

test('what the user asked counts no more than what she said: a dozen later questions with the word leave the one line that told it', async () => {
  const asks = Array.from({ length: 12 }, (_, i) => [`user: Is the lodge near stop ${i}?`, 'her: Not far.']);
  const { recall } = await talk([LODGE[0], ...asks]);
  assert.match(await recall('lodge'), /which is Marlowe/);
  const ja = await talk([['said: ロッジは叔母の旧姓のマーロウで予約したよ。'], ...Array.from({ length: 12 }, (_, i) => [`said: ロッジは${i}番の駅から近い？`, 'her: はい。'])]);
  assert.match(await ja.recall('ロッジ'), /旧姓のマーロウ/);
  const ar = await talk([['said: حجزت النزل باسم مارلو.'], ...Array.from({ length: 12 }, (_, i) => [`said: هل النزل قريب من ${i}؟`, 'her: نعم.'])]);
  assert.match(await ar.recall('نزل'), /باسم مارلو/);
});

test('the rarer word of the talk decides, not how many places hold the other', async () => {
  const boats = Array.from({ length: 12 }, (_, i) => [`user: Is boat ${i} big?`, 'her: It is a boat for ten.']);
  const { recall } = await talk([...boats.slice(0, 2), ['her: The harbour office is by the kiosk.'], ...boats.slice(2)]);
  const out = await recall('boat kiosk');
  assert.match(out, /harbour office is by the kiosk/);
});

test('another form of a word is found from either side, and a longer word that only begins the same is not', async () => {
  const { recall } = await talk([['her: The key is with the car.'], ['her: We booked two hikes; the restaurants open late.'], ...Array.from({ length: 9 }, (_, i) => [`her: Carmel has ${i} beaches.`])]);
  for (const q of ['car', 'cars', 'keys']) assert.match(await recall(q), /^#\d+ Shiori said: The key is with the car\.$/, q);
  for (const q of ['booking', 'hike', 'restaurant']) assert.match(await recall(q), /^#\d+ Shiori said: We booked two hikes/, q);
});

test('a word is a word: one inside another is no match, and nothing is found in a line\'s number', async () => {
  const { recall, seqs } = await talk([['her: Take the scenic route.'], ['her: A carpet shop.']]);
  assert.match(await recall('cenic'), /^Nothing found for "cenic"/);
  assert.match(await recall(String(seqs[0])), /^Nothing found/);
});

test('accents, case and full-width letters are no difference, in either direction', async () => {
  const { recall } = await talk([['said: Dinner is at Café Ōtsuka.'], ['user: The code is ＱＸ７７.'], ...chatter(6)]);
  assert.match(await recall('CAFE otsuka'), /Café Ōtsuka/);
  assert.match(await recall('qx77'), /ＱＸ７７/);
  assert.match(await recall('ｃａｆé'), /Café Ōtsuka/);
});

test('Japanese: words found inside a line with no spaces, in any order, a word\'s other endings, half-width kana', async () => {
  const { recall } = await talk([
    ['user: 今日のフェリーは何時？', 'her: フェリーは朝7時です。'],
    ['said: 帰りのフェリーは7時の方が9時より安かったよ。', 'her: わかりました。'],
    ['said: ロッジは叔母の旧姓のマーロウで予約したよ。', 'her: はい。'],
    ['said: 妹はごまが食べられないんだ。', 'her: 覚えておきます。'],
    ['user: ボートは黄色いやつを借りる。', 'her: 了解です。'],
    ['said: 部屋は302号室で、かぎは箱の中。', 'her: はい。'],
    ...Array.from({ length: 6 }, (_, i) => [`user: 明日の予定${i}は？`, 'her: 朝食、それから散歩です。']),
  ], '帰りのフェリーはどっちが安いって言った？');
  for (const q of ['フェリー 安い', '安いフェリー', 'ﾌｪﾘｰ 安い']) assert.match(places(await recall(q)).join('\n'), /9時より安かったよ/, q);
  assert.match(await recall('ロッジの名前'), /旧姓のマーロウ/);
  assert.match(await recall('妹 食べ物'), /ごまが食べられない/);
  assert.match(await recall('ﾎﾞｰﾄ'), /黄色いやつ/);
  // One word alone: another ending of it, one in kana, one beside a digit; かき (an oyster) is not かぎ (a key).
  for (const [q, line] of [['安い', '9時より安かったよ'], ['ごま', 'ごまが食べられない'], ['号室', '302号室']]) {
    const out = await recall(q);
    assert.ok(out.startsWith('#') && places(out).length === 1 && out.includes(line), `${q}: ${out}`);
  }
  assert.match(await recall('かき'), /^Nothing found/);
  assert.match(await recall('船の時間'), /^Nothing found/, 'の is no word to look for');
});

test('Chinese: words found inside a line with no spaces, in any order', async () => {
  const { recall } = await talk([
    ['user: 今天的渡轮几点开？', 'her: 渡轮早上七点开。'],
    ['said: 回程的两班渡轮，七点那班比九点那班便宜。', 'her: 好的。'],
    ['said: 小木屋是用我姑姑的姓马洛订的。', 'her: 记住了。'],
    ...Array.from({ length: 6 }, (_, i) => [`user: 明天第${i}站是哪里？`, 'her: 是海边。']),
  ], '我说过哪班渡轮更便宜？');
  for (const q of ['便宜 渡轮', '便宜的渡轮', '渡轮便宜']) assert.match(await recall(q), /七点那班比九点那班便宜/, q);
  assert.match(await recall('小木屋 名字'), /姓马洛订的/);
});

test('other scripts: a word with something joined to its front or its end is found (Hebrew, Korean, Russian)', async () => {
  const { recall } = await talk([['said: המלון שלנו ליד הנמל.'], ['said: 페리는 일곱 시가 더 싸요.'], ['said: Паром в семь дешевле.'], ...chatter(6)]);
  assert.match(await recall('מלון'), /המלון שלנו/);
  assert.match(await recall('페리'), /페리는 일곱/);
  assert.match(await recall('паромы'), /Паром в семь/);
});

test('the question she answers is not looked through, nor what came after it: with nothing earlier, the answer says so', async () => {
  const { recall, add } = await talk([...chatter(3)], 'Which of the two ferries home did I say was cheaper?');
  await add('out.speak', { id: 'o-now', wake: 'w-now', text: 'Let me look for the ferry.' });
  assert.match(await recall('cheaper ferry'), /^Nothing found for "cheaper ferry"/);
});

test('a line nobody answered is not the question: what was said before it is still found', async () => {
  const { recall } = await talk([['her: The ferry leaves at seven.'], ['aside: pass the water']], null);
  assert.match(await recall('water'), /heard, Koe didn't answer: pass the water/);
});

test('nothing found: it may have been said in other words, and what to do next, in the words of the half that asked', async () => {
  const { recall } = await talk(chatter(3));
  assert.equal(await recall('sauna towels', 'koe'), 'Nothing found for "sauna towels": it may have been said in other words. Try another word, or ask Kokoro, before you say it was never said.');
  assert.equal(await recall('sauna towels', 'kokoro'), 'Nothing found for "sauna towels": it may have been said in other words. Try another word, or a range of events (from, to), before you say it was never said.');
  assert.equal(await recall('sauna towels', 'one'), await recall('sauna towels'));
  assert.match(await recall('?!'), /^Nothing found for "\?!"/);
});

test('some words found and others not: the answer names those no line has', async () => {
  const { recall } = await talk([['her: The ferry leaves at seven.'], ...chatter(3)]);
  assert.match(await recall('cheaper ferry price'), /^No line has "cheaper", "price"; it may have been said in other words\.\n\n#\d+ Shiori said: The ferry leaves at seven\.$/);
});

test('a range beside a query changes nothing: small models make one up', async () => {
  const { recall } = await talk([...chatter(12), FERRY, ...chatter(2)]);
  assert.match(await recall({ query: 'cheaper ferry', from: 1, to: 10 }), /one is cheaper than/);
  assert.equal(await recall({ query: 'cheaper ferry', from: 1, to: 10 }), await recall('cheaper ferry'));
});

test('a range alone gives every line in it, and start reads on in a long answer', async () => {
  const { recall, seqs } = await talk([...LODGE, ['her: '.concat('A long word about the lodge. '.repeat(900))]]);
  assert.equal(await recall({ from: seqs[1], to: seqs[2] }), `#${seqs[1]} Shiori said: Noted.\n\n#${seqs[2]} user: When do we check in today?`);
  const first = await recall('lodge');
  const at = Number(/recall again with start: (\d+)$/.exec(first)?.[1]);
  assert.equal(at, 20_000);
  const next = await recall({ query: 'lodge', start: at });
  assert.match(next, /about the lodge\. ?$/);
  assert.ok(first.length + next.length > 24_000 && !next.includes('Marlowe'), 'the rest, not the start again');
});

test('an exchange is found by what a tool was asked and by what it gave', async () => {
  const { recall } = await talk([['tool: Quiet hours start at ten; the sauna is free.'], ...chatter(6)]);
  assert.match(await recall('sauna'), /#\d+ read \{"path":"\/trip\/notes\/1\.md"\}\n#\d+ → Quiet hours start at ten; the sauna is free\./);
  assert.match(await recall('notes 1'), /Quiet hours/);
});
