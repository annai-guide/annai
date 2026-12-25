// recall finds what was said by its words (spec §7.2): any order, other forms, codes, Japanese and Chinese; the best places first; true words when nothing is found.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../fakes/store-memory.js';
import { Workspace } from '../../src/core/workspace.js';
import { ensureBaseScopes, createTrip } from '../../src/core/scopes.js';
import { record } from '../../src/core/agent/log.js';
import { selfTools } from '../../src/core/agent/self-tools.js';

/**
 * A made-up talk: each row is a wake and its lines, "user: …" (typed), "said: …" (heard), "aside: …" (heard, unanswered), "her: …", "card: …" (a card she
 * showed: its title, or the whole card as JSON) or "tool: …" (a file she read); "annai: …" first makes the wake annai's own. The question recall is called for comes at the end (null: none).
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
    const own = lines[0].startsWith('annai: ') ? lines[0].slice(7) : '';
    await add('wake', { id: wake, reasons: [own ? { kind: 'trigger', text: own } : { kind: 'user', text: 'typed' }] });
    for (const l of own ? lines.slice(1) : lines) {
      const [, who, text] = /** @type {RegExpExecArray} */ (/^(\w+): ([^]*)$/.exec(l));
      if (who === 'user') seqs.push(await add('msg.user', { wake }, [['text', text]]));
      else if (who === 'said') seqs.push(await add('heard', { id: `s-${n}`, wake, ms: 900, source: 'live', text }));
      else if (who === 'aside') seqs.push(await add('heard', { id: `s-${n}`, wake, ms: 900, source: 'live', dismissed: true, text }));
      else if (who === 'her') seqs.push(await add('out.speak', { id: `o-${n}`, wake }, [['text', text]]));
      else if (who === 'card') seqs.push(await add('out.show', { id: `o-${n}`, wake, card: text.startsWith('{') ? JSON.parse(text) : { title: text } }));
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
/** The places of an answer, without the line above them. @param {string} out */
const places = (out) => out.split('\n\n').filter((p) => p.startsWith('#'));
/** Turns that say nothing, between rows a test tells apart: the turn before a found one comes with it, and the two after. */
const NOTHING = ['user: Are we there yet?', 'her: Nearly.'];
/** @param {string[][]} rows */
const apart = (rows) => rows.flatMap((r) => [NOTHING, r, NOTHING, NOTHING]);
/** The first words found in each place: its first line that isn't one of NOTHING's. @param {string} out */
const heads = (out) => places(out).map((p) => p.split('\n').map((l) => l.replace(/^#\d+ (user said|user|Shiori said): /, '')).find((l) => !NOTHING.some((x) => x.endsWith(`: ${l}`))));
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

test('the ferry: words in any order, other forms of them too', async () => {
  const { recall } = await talk([['user: What time is the ferry this morning?', 'her: The ferry leaves at seven.'], FERRY, ...chatter(8)], 'Which of the two ferries home did I say was cheaper?');
  for (const q of ['cheaper ferry', 'ferry cheaper', 'cheap ferries', 'Cheapest ferry?']) assert.match(await recall(q), /#\d+ user said: Of the two ferries home, the seven o'clock one is cheaper/, q);
});

test('the lodge: what the user told comes first, whatever was said about it later', async () => {
  const { recall } = await talk(apart(LODGE), 'What name did I say the lodge is booked under?');
  const out = await recall('lodge');
  assert.match(places(out)[0], /maiden name, which is Marlowe/);
  assert.equal(places(out).length, 7);
});

test('the best come first: more of the words, then what the user told, and between equals the later', async () => {
  const { recall } = await talk(apart([
    ['said: The lodge is booked under Marlowe.'],
    ['user: Is the lodge booked?', 'her: Yes.'],
    ['said: We drive to the lodge at five.'],
    ['user: Where is the lodge?', 'her: By the river.'],
  ]));
  assert.deepEqual(heads(await recall('lodge booked')), ['The lodge is booked under Marlowe.', 'We drive to the lodge at five.', 'Is the lodge booked?', 'Where is the lodge?']);
});

test('the best are on the first page even when a longer place was said before them', async () => {
  const { recall } = await talk([['said: Look up the ferry pages.', ...Array.from({ length: 16 }, () => `tool: ${'ferry timetable '.repeat(100)}`)], ['said: The ferry at seven is the cheaper one.']]);
  assert.match(await recall('cheaper ferry'), /^#\d+ user said: Look up the ferry pages\.\n#\d+ user said: The ferry at seven is the cheaper one\.\n\n/, 'of the turn before it, what was said, not what she read');
});

test('no limit on places: a fact told once is found under any number of later lines with its word, and a long answer says there is more', async () => {
  const asks = (/** @type {number} */ n) => Array.from({ length: n }, (_, i) => [`user: is the lodge near stop ${i}`, 'her: Not far.']);
  const { recall } = await talk([['said: I booked the lodge under the name Marlowe.'], ...asks(40)]);
  const out = await recall('lodge');
  assert.equal(out.match(/lodge/g)?.length, 41, 'each line that has it, once');
  assert.match(out, /Marlowe/);
  const long = await talk([['said: I booked the lodge under the name Marlowe.'], ...asks(600)]);
  assert.match(await long.recall('lodge'), /recall again with start: 20000$/);
});

test('what the user asked counts no more than what she said: a dozen later questions with the word leave the one line that told it', async () => {
  const asks = Array.from({ length: 12 }, (_, i) => [`user: Is the lodge near stop ${i}?`, 'her: Not far.']);
  const { recall } = await talk([LODGE[0], ...asks]);
  assert.match(places(await recall('lodge'))[0], /which is Marlowe/);
  const ja = await talk([['said: ロッジは叔母の旧姓のマーロウで予約したよ。'], ...Array.from({ length: 12 }, (_, i) => [`said: ロッジは${i}番の駅から近い？`, 'her: はい。'])]);
  assert.match(places(await ja.recall('ロッジ'))[0], /旧姓のマーロウ/);
  const ar = await talk([['said: حجزت النزل باسم مارلو.'], ...Array.from({ length: 12 }, (_, i) => [`said: هل النزل قريب من ${i}؟`, 'her: نعم.'])]);
  assert.match(places(await ar.recall('نزل'))[0], /باسم مارلو/);
});

test('a typed line that told counts too, and a line nobody answered does not', async () => {
  const asks = Array.from({ length: 12 }, (_, i) => [`user: Is the lodge near stop ${i}?`, 'her: Not far.']);
  const typed = await talk([['user: I booked the lodge under the name Marlowe.', 'her: Noted.'], ...asks]);
  assert.match(places(await typed.recall('lodge'))[0], /Marlowe/);
  const aside = await talk(apart([['said: The lodge is booked as Marlowe.'], ['user: And the lodge?', 'aside: the lodge again']]));
  assert.match(places(await aside.recall('lodge'))[0], /Marlowe/);
});

test('a question with photos tells nothing either', async () => {
  const { recall, add } = await talk([['said: I booked the lodge under the name Marlowe.']], null);
  for (let i = 0; i < 12; i++) await add('msg.user', { images: [{ path: `/trip/files/${i}.jpg`, hash: 'x' }] }, [['text', 'Is this the lodge?']]);
  await add('msg.user', {}, [['text', 'What name is it under?']]);
  assert.match(places(await recall('lodge'))[0], /Marlowe/);
});

test('every word finds itself, a long one and a code too', async () => {
  const said = 'At sunset on Tuesday we fly UA1234, booking 73918264; my glasses and a message are in the blue bag.';
  const { recall } = await talk([[`said: ${said}`]]);
  for (const q of ['sunset', 'Tuesday', 'UA1234', '73918264', 'glasses', 'message', 'blue']) assert.match(await recall(q), /^#\d+ user said: At sunset/, q);
});

test('a word finds its other forms, from where a word begins', async () => {
  const { recall } = await talk(apart([['said: The key is with the car.'], ['said: We booked two hikes; the restaurants open late.'], ['said: Carmel has a place for dinner.'], ['said: Start at the scenic route.'], ['said: Both stations are checking bags and cabs.']]));
  for (const q of ['car', 'cars', 'key', 'keys']) assert.deepEqual(heads(await recall(q)), ['The key is with the car.'], q);
  for (const q of ['booking', 'hike', 'restaurant']) assert.deepEqual(heads(await recall(q)), ['We booked two hikes; the restaurants open late.'], q);
  for (const q of ['station', 'check', 'cab']) assert.deepEqual(heads(await recall(q)), ['Both stations are checking bags and cabs.'], q);
  // A word of three letters is whole or with an s; a longer one needs four of its letters; neither is found inside another.
  for (const q of ['art', 'inn', 'plane', 'cenic']) assert.match(await recall(q), /^Nothing found/, q);
});

test('a single Latin letter is no word: an apostrophe leaves no s to match', async () => {
  const { recall } = await talk([['said: We borrow our neighbor\'s kayak.'], ...chatter(3)]);
  const out = await recall("neighbor's kayak");
  assert.match(out, /^#\d+ user said: We borrow our neighbor's kayak\.\n/);
  assert.doesNotMatch(out, /stop 2 on today's plan/);
  assert.match(await recall("sister's allergy"), /^Nothing found/);
});

test('a query of single letters and nothing else is looked for: B&B, U.S., a.m.', async () => {
  const { recall } = await talk(apart([['said: We are staying at a B&B on Oak Street.'], ['said: The U.S. holiday is Monday; we leave at 7 a.m. sharp.'], ...chatter(3)]));
  for (const [q, line] of /** @type {const} */ ([['B&B', /B&B on Oak Street/], ['U.S.', /holiday is Monday/], ['a.m.', /leave at 7 a\.m\./]])) assert.match(places(await recall(q))[0] ?? '', line, q);
});

test('a word is found by its words, not in a line\'s number', async () => {
  const { recall, seqs } = await talk([['said: Take the scenic route.']]);
  assert.match(await recall(String(seqs[0])), /^Nothing found/);
});

test('accents, case and full-width letters are no difference, in either direction', async () => {
  const { recall } = await talk(apart([['said: Dinner is at Café Ōtsuka.'], ['user: The code is ＱＸ７７.'], ...chatter(6)]));
  assert.match(await recall('CAFE otsuka'), /Café Ōtsuka/);
  assert.match(await recall('qx77'), /ＱＸ７７/);
  assert.match(await recall('ｃａｆé'), /Café Ōtsuka/);
});

test('Japanese: words found inside a line with no spaces, in any order, a word\'s other endings, half-width kana', async () => {
  const { recall } = await talk(apart([
    ['user: 今日のフェリーは何時？', 'her: フェリーは朝7時です。'],
    ['said: 帰りのフェリーは7時の方が9時より安かったよ。', 'her: わかりました。'],
    ['said: ロッジは叔母の旧姓のマーロウで予約したよ。', 'her: はい。'],
    ['said: 妹はごまが食べられないんだ。', 'her: 覚えておきます。'],
    ['user: ボートは黄色いやつを借りる。', 'her: 了解です。'],
    ['said: 部屋は302号室で、かぎは箱の中。', 'her: はい。'],
    ...Array.from({ length: 6 }, (_, i) => [`user: 明日の予定${i}は？`, 'her: 朝食、それから散歩です。']),
  ]), '帰りのフェリーはどっちが安いって言った？');
  for (const q of ['フェリー 安い', '安いフェリー', 'ﾌｪﾘｰ 安い']) assert.match(places(await recall(q))[0], /9時より安かったよ/, q);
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
  const { recall } = await talk(apart([
    ['user: 今天的渡轮几点开？', 'her: 渡轮早上七点开。'],
    ['said: 回程的两班渡轮，七点那班比九点那班便宜。', 'her: 好的。'],
    ['said: 小木屋是用我姑姑的姓马洛订的。', 'her: 记住了。'],
    ...Array.from({ length: 6 }, (_, i) => [`user: 明天第${i}站是哪里？`, 'her: 是海边。']),
  ]), '我说过哪班渡轮更便宜？');
  for (const q of ['便宜 渡轮', '便宜的渡轮', '渡轮便宜']) assert.match(places(await recall(q))[0], /七点那班比九点那班便宜/, q);
  assert.equal(places(await recall('便宜')).length, 1);
  assert.match(await recall('便宜'), /七点那班比九点那班便宜/);
  assert.match(await recall('小木屋 名字'), /姓马洛订的/);
});

test('other scripts: a word with something joined to its front or its end is found (Hebrew, Korean, Russian)', async () => {
  const { recall } = await talk(apart([['said: המלון שלנו ליד הנמל.'], ['said: 페리는 일곱 시가 더 싸요.'], ['said: Паром в семь дешевле.'], ...chatter(6)]));
  assert.match(await recall('מלון'), /המלון שלנו/);
  assert.match(await recall('페리'), /페리는 일곱/);
  assert.match(await recall('паромы'), /Паром в семь/);
});

test('a found place comes with what was said in the turn before it and the two after: a yes with its offer, an offer with what came of it', async () => {
  const rows = [['user: One.', 'her: First.'], ['user: Two.', 'her: Shall I book the ferry at three?'], ['said: yes', 'her: One moment.'], ['said: Look, a seal.', 'her: That boat is full; I took the five o\'clock one.'], ['user: Five.', 'her: Fifth.'], ['user: Six.']];
  const { recall } = await talk(rows);
  assert.deepEqual((await recall('ferry')).split('\n').map((l) => l.replace(/^#\d+ /, '')), ['user: One.', 'Shiori said: First.', 'user: Two.', 'Shiori said: Shall I book the ferry at three?', 'user said: yes', 'Shiori said: One moment.',
    'user said: Look, a seal.', "Shiori said: That boat is full; I took the five o'clock one."]);
  // Searched by what came of it, the turn it answers is there too.
  assert.match(await recall('moment'), /^#\d+ user: Two\.\n#\d+ Shiori said: Shall I book the ferry at three\?\n#\d+ user said: yes\n#\d+ Shiori said: One moment\.\n/);
});

test('of the turns beside a found place, only what was said; and no line twice', async () => {
  const { recall } = await talk([['user: Look up the sauna.', 'tool: Open until ten; towels are at the desk.', 'her: Open until ten.'], ['said: And the ferry?', 'tool: Leaves at three.', 'her: At three.']]);
  assert.match(await recall('ferry'), /^#\d+ user: Look up the sauna\.\n#\d+ Shiori said: Open until ten\.\n#\d+ user said: And the ferry\?\n#\d+ read [^\n]+\n#\d+ → Leaves at three\.\n#\d+ Shiori said: At three\.$/);
  // Both found, three each: the later one first with what was said beside it, then what is left of the other.
  const both = await recall('ferry at three sauna');
  assert.match(both, /Shiori said: At three\.\n\n#\d+ read [^\n]+\n#\d+ → Open until ten; towels are at the desk\.$/);
  for (const l of ['Look up the sauna', 'And the ferry', 'At three']) assert.equal(both.split(l).length, 2, l);
});

test("annai's own turns don't count among the two after: a yes said two reminders later is there", async () => {
  const { recall } = await talk([['user: Two.', 'her: Shall I book the ferry at three?'], ['annai: Time to leave.', 'her: Time.'], ['annai: The lighthouse.', 'her: On your left.'], ['said: yes', 'her: Booked.'], ...chatter(3)]);
  assert.match(await recall('ferry'), /^#\d+ user: Two\.\n#\d+ Shiori said: Shall I book the ferry at three\?\n#\d+ Shiori said: On your left\.\n#\d+ user said: yes\n#\d+ Shiori said: Booked\.\n#\d+ user: Is stop 0 on today's plan\?\n#\d+ Shiori said: Yes, at 0 past noon\.$/);
  assert.match(await recall('lighthouse'), /^#\d+ user: Two\.\n#\d+ Shiori said: Shall I book the ferry at three\?\n#\d+ Shiori said: Time\.\n#\d+ \[annai\] The lighthouse\.\n#\d+ Shiori said: On your left\.\n#\d+ user said: yes\n/, 'one found by itself: what stood right before it, and their turn before that');
});

test("a yes to an offer in a turn of annai's own: searched by what came of it, the offer is there", async () => {
  const { recall } = await talk([['user: One.', 'her: First.'], ['annai: Train in 20 minutes.', 'her: Your train goes soon; shall I call a taxi?'], ['said: yes', 'her: It comes to the north door.'], ...chatter(3)]);
  assert.match(await recall('north door'), /^#\d+ user: One\.\n#\d+ Shiori said: First\.\n#\d+ Shiori said: Your train goes soon; shall I call a taxi\?\n#\d+ user said: yes\n#\d+ Shiori said: It comes to the north door\.\n/);
});

test('a place is a line of the user\'s and what follows it: Kokoro\'s answer is found by the question\'s words', async () => {
  const { recall, add } = await talk([['said: What about parking near the aquarium', 'her: Let me check.']], null);
  await add('wake', { id: 'w-k', reasons: [{ kind: 'cue', text: 'Koe answered the user' }] });
  await add('out.speak', { id: 'o-k', wake: 'w-k', text: 'The Cannery Row Garage, $15 flat.' });
  await add('msg.user', {}, [['text', 'What was that again?']]);
  assert.match(await recall('aquarium parking'), /Cannery Row Garage, \$15 flat/);
});

test('woken by annai: what the user last said, and all since, is still found', async () => {
  const { recall } = await talk([['said: Remind me to call; the late check-in code is 4471.', 'her: Sure.'], ['annai: Time to call the lodge.', 'her: Here is your reminder.']], null);
  assert.match(await recall('check-in code'), /code is 4471/);
  assert.match(await recall('lodge'), /^Nothing found/, 'the wake\'s own turn is the one she is in');
});

test('the question she answers is not looked through, nor what came after it: with nothing earlier, the answer says so', async () => {
  const { recall, add } = await talk([...chatter(3)], 'Which of the two ferries home did I say was cheaper?');
  await add('out.speak', { id: 'o-now', wake: 'w-now', text: 'Let me look for the ferry.' });
  assert.match(await recall('cheaper ferry'), /^Nothing found for "cheaper ferry"/);
  // A reminder that fires while she works, and a line nobody answered, start no turn of their own.
  await add('wake', { id: 'w-m', meanwhile: true, reasons: [{ kind: 'trigger', text: 'Time to leave.' }] });
  assert.match(await recall('cheaper ferry'), /^Nothing found/);
  await add('heard', { id: 's-a', ms: 900, source: 'live', dismissed: true, text: 'pass the water' });
  assert.match(await recall('cheaper ferry'), /^Nothing found/);
});

test('a line nobody answered is found like any other', async () => {
  const { recall } = await talk([['her: The ferry leaves at seven.'], ['aside: pass the water']]);
  assert.match(await recall('water'), /heard, Koe didn't answer: pass the water/);
});

test('nothing found: it may have been said in other words, and what to do next, in the words of the half that asked', async () => {
  const { recall } = await talk(chatter(3));
  assert.equal(await recall('sauna towels', 'koe'), 'Nothing found for "sauna towels": it may have been said in other words. Try another word, or ask Kokoro, before you say it was never said.');
  assert.equal(await recall('sauna towels', 'kokoro'), 'Nothing found for "sauna towels": it may have been said in other words. Try another word, or from and to with no words, before you say it was never said.');
  assert.equal(await recall('sauna towels', 'one'), await recall('sauna towels'));
  assert.match(await recall('?!'), /^Nothing found for "\?!"/);
});

test('some words found and others not: the answer names those no line has, one or more', async () => {
  const { recall } = await talk([['her: The ferry leaves at seven.'], ...chatter(3)]);
  assert.match(await recall('cheaper ferry price'), /^No line has "cheaper", "price"; it may have been said in other words\.\n\n#\d+ Shiori said: The ferry leaves at seven\.\n/);
  assert.match(await recall('ferry price'), /^No line has "price"; it may have been said in other words\.\n\n#/);
});

test('a range beside a query changes nothing, however late it starts: small models make one up', async () => {
  const { recall } = await talk([...chatter(12), FERRY, ...chatter(2)]);
  const out = await recall('cheaper ferry');
  assert.match(out, /one is cheaper than/);
  assert.equal(await recall({ query: 'cheaper ferry', from: 1, to: 10 }), out);
  assert.equal(await recall({ query: 'cheaper ferry', from: 1000 }), out);
});

test('a range alone gives every line in it, the turn she is in too, and start reads on in a long answer', async () => {
  const { recall, seqs } = await talk([...LODGE, ['user: Tell me about it.', 'her: '.concat('A long word about the lodge. '.repeat(900))]]);
  assert.equal(await recall({ from: seqs[1], to: seqs[2] }), `#${seqs[1]} Shiori said: Noted.\n\n#${seqs[2]} user: When do we check in today?`);
  assert.match(await recall({ from: seqs[seqs.length - 1] }), /user said: What did I say about that\?$/);
  assert.equal(await recall({ from: 100_000 }), 'Nothing there.');
  const first = await recall('lodge');
  const at = Number(/recall again with start: (\d+)$/.exec(first)?.[1]);
  assert.equal(at, 20_000);
  const whole = first.slice(0, at) + (await recall({ query: 'lodge', start: at }));
  assert.equal(whole.match(/Marlowe/g)?.length, 1, 'the rest, not the start again');
  assert.equal(whole.match(/^#\d+ /gm)?.length, 16, 'every line of the eight turns');
});

test('a place is found by what a tool was asked and by what it gave', async () => {
  const { recall } = await talk([['tool: Quiet hours start at ten; the sauna is free.'], ...chatter(6)]);
  assert.match(await recall('sauna'), /#\d+ read \{"path":"\/trip\/notes\/1\.md"\}\n#\d+ → Quiet hours start at ten; the sauna is free\./);
  assert.match(await recall('notes 1'), /Quiet hours/);
});

test('a wake that only carries her turn on opens no place: Koe asking Kokoro, Kokoro alone, a tap, a restart', async () => {
  for (const kinds of [['user', 'note'], ['note'], ['halves'], ['choice'], ['user'], ['heard'], ['restart'], ['cue']]) {
    const { recall, add } = await talk([['said: What about parking near the aquarium', 'her: Let me check.']], null);
    await add('wake', { id: 'w-k', reasons: kinds.map((kind) => ({ kind, text: '' })) });
    // Only a found place is given with what her tools gave: an answer in a place of its own would lose this line.
    await add('tool.result', { id: 'c-k', name: 'read', wake: 'w-k', ok: true }, [['content', 'Cannery Row Garage, $15 flat']]);
    await add('out.speak', { id: 'o-k', wake: 'w-k', text: 'Found one.' });
    await add('msg.user', {}, [['text', 'What was that again?']]);
    assert.match(await recall('aquarium parking'), /→ Cannery Row Garage, \$15 flat/, kinds.join());
  }
});

test('a long word is cut by three letters, not to its first four', async () => {
  const { recall } = await talk(apart([['said: The state park closes at six.'], ['said: The station is by the bridge.']]));
  assert.deepEqual(heads(await recall('stations')), ['The station is by the bridge.']);
});

test('a number is a word: it is not found inside a longer one', async () => {
  const { recall } = await talk([['said: Our room is 1204.']]);
  assert.match(await recall('204'), /^Nothing found/);
  assert.match(await recall('1204'), /Our room is 1204/);
});

test('one more for each word the user told, not one for the place', async () => {
  const { recall } = await talk(apart([['said: The ferry tickets are at the kiosk.'], ['user: How much?', 'her: The ferry tickets have a set price.']]));
  assert.deepEqual(heads(await recall('ferry tickets price')), ['The ferry tickets are at the kiosk.', 'How much?']);
});

test('a question mark in the middle of a line makes it no question: what follows it is told', async () => {
  const { recall } = await talk(apart([['said: Is it far? I booked the lodge under the name Marlowe.'], ['user: Is the lodge near the station?', 'her: Yes.']]));
  assert.match(heads(await recall('lodge'))[0] ?? '', /Is it far\? I booked/);
});

test("a yes to an offer in a turn of annai's own is not shown as the answer to the offer before it", async () => {
  const { recall } = await talk([['user: Two.', 'her: Shall I book the ferry at three?'], ['annai: The lighthouse.', 'her: Shall we stop there?'], ['said: yes', 'her: Next left, then.'], ...chatter(3)]);
  assert.match(await recall('ferry'), /ferry at three\?\n#\d+ Shiori said: Shall we stop there\?\n#\d+ user said: yes\n/);
});

test("what came of it in a turn of annai's own is behind the offer", async () => {
  const { recall } = await talk([['user: Two.', 'her: Shall I book the ferry at three?'], ['said: yes', 'her: They open at nine.'], ['annai: It is nine.', 'her: That boat was full; I took the five o\'clock one.'], ['said: Thanks!', 'her: Sure.'], ...chatter(3)]);
  assert.match(await recall('ferry'), /user said: yes\n#\d+ Shiori said: They open at nine\.\n#\d+ Shiori said: That boat was full; I took the five o'clock one\.\n#\d+ user said: Thanks!/);
});

test("of annai's own turns beside a place, only the one right before it and before each of their two is shown", async () => {
  const own = (/** @type {string} */ x) => [`annai: ${x}.`, `her: ${x}.`];
  const { recall } = await talk([['user: One.', 'her: First.'], own('Ant'), own('Bee'), ['user: Two.', 'her: Shall I book the ferry at three?'], own('Cow'), own('Doe'), ['said: yes', 'her: Booked.'], own('Eel'), own('Fox'),
    ['said: Look.', 'her: A seal.'], own('Gnu'), ['user: Nine.', 'her: Ninth.']]);
  assert.deepEqual((await recall('ferry')).split('\n').map((l) => l.replace(/^#\d+ /, '')), ['user: One.', 'Shiori said: First.', 'Shiori said: Bee.', 'user: Two.', 'Shiori said: Shall I book the ferry at three?',
    'Shiori said: Doe.', 'user said: yes', 'Shiori said: Booked.', 'Shiori said: Fox.', 'user said: Look.', 'Shiori said: A seal.']);
});

test('searched by what came of it, the offer is there though a reminder stands between it and their yes', async () => {
  const { recall } = await talk([['user: Two.', 'her: Shall I book the ferry at three?'], ['annai: Time to leave.', 'her: Time.'], ['said: yes', 'her: That boat was full; I took the five o\'clock one.'], ...chatter(3)]);
  assert.match(await recall('full'), /ferry at three\?\n#\d+ Shiori said: Time\.\n#\d+ user said: yes\n/);
});

test("a turn of annai's own between their next two counts as neither", async () => {
  // What was said beside her and not answered makes it no turn of theirs.
  const { recall } = await talk([['user: Two.', 'her: Shall I book the ferry at three?'], ['said: yes', 'her: One moment.'], ['annai: Time to leave.', 'aside: pass the water', 'her: Time.'], ['said: Look, a seal.', 'her: It was full; I took five.'], ...chatter(3)]);
  assert.match(await recall('ferry'), /It was full; I took five\./);
});

test('beside a found place: a card she showed is given; a line set aside and what her tools gave are not', async () => {
  const { recall } = await talk([['user: Go on.', 'tool: Gate code five.', 'aside: pass the salt', 'her: Right.'], ['user: And the ferry?'], ['said: Thanks.', 'card: Timetable, sailing at five', 'tool: Towels at the desk.', 'aside: pass the water']]);
  const out = await recall('ferry');
  assert.match(out, /Shiori showed: Timetable, sailing at five/);
  assert.doesNotMatch(out, /salt|water|Gate|Towels|read \{/);
});

test('every found place among the best comes with its turns, not only the first', async () => {
  const { recall } = await talk([['user: Two.', 'her: Shall I book the ferry at three?'], ['said: yes', 'her: Booked.'], ...[1, 2, 3].flatMap(() => [...chatter(3), ['said: The ferry home was lovely.']])]);
  assert.match(await recall('ferry'), /Shall I book the ferry at three\?\n#\d+ user said: yes\n#\d+ Shiori said: Booked\./);
});

test('only the best twenty places come with the turns beside them: the best by score, not the latest', async () => {
  const asks = Array.from({ length: 29 }, (_, i) => [`user: Is the lodge near stop ${i}?`, 'her: Yes.']);
  const { recall } = await talk(apart([['said: The lodge is booked.', 'her: Noted.'], ...asks]));
  const all = places(await recall('lodge booked'));
  assert.equal(all.length, 30);
  assert.match(all[0], /The lodge is booked\./);
  assert.deepEqual(all.map((p) => /Are we there yet/.test(p)), all.map((_, n) => n < 20));
});

// A card's place, buttons and booking were on it, though its title and text say none of them (of 165 cards in kept test talks 111 have a place, 41 buttons).
const PARKING = 'card: {"title":"Tonight","text":"Closest public parking.","place":{"name":"Cannery Row Garage","address":"601 Foam St, Monterey, CA 93940","lat":36.6149,"lng":-121.8995}}';

test("a card's place is found by its name and its address, which stand in no title or text, and is shown with them", async () => {
  const { recall } = await talk([['user: Where do we park?', PARKING], ...chatter(3), ['user: And the pier?', 'card: {"place":{"name":"Old Fisherman\'s Wharf"}}']]);
  for (const q of ['cannery row garage', 'foam st', '93940']) assert.match(await recall(q), /Shiori showed: Tonight — Closest public parking\. — Cannery Row Garage — 601 Foam St, Monterey, CA 93940\n/, q);
  assert.match(await recall('wharf'), /Shiori showed: Old Fisherman's Wharf$/m);
});

test("the line of a card of annai's own holds no word or number of ours: no field's name is found on it, no number in its coordinates", async () => {
  const { recall } = await talk([['user: Where do we park?', PARKING], ...chatter(3)]);
  for (const q of ['name', 'address', 'place', '36', '121', '8995']) assert.match(await recall(q), /^Nothing found/, q);
});

test("a card's place in Japanese or Chinese is found by its name and its address", async () => {
  const { recall } = await talk([['user: Where next?', 'card: {"title":"明日の昼","place":{"name":"二条城","address":"京都市中京区二条通堀川西入"}}'], ...chatter(3), ['user: And after?', 'card: {"title":"午后","place":{"name":"西湖断桥","address":"杭州市西湖区北山路"}}']]);
  for (const q of ['二条城', '中京区']) assert.match(await recall(q), /Shiori showed: 明日の昼 — 二条城 — 京都市中京区二条通堀川西入$/m, q);
  for (const q of ['断桥', '北山路']) assert.match(await recall(q), /Shiori showed: 午后 — 西湖断桥 — 杭州市西湖区北山路$/m, q);
});

test('a card with only a booking or a photo is not an empty line: it is written as its path, and found by it', async () => {
  const { recall } = await talk([['user: Add it.', 'card: {"booking":"/trip/bookings/whale-tour.json"}'], ...chatter(3), ['user: That one.', 'card: {"image":"/trip/photos/otter.webp"}']]);
  assert.match(await recall('whale'), /Shiori showed: \/trip\/bookings\/whale-tour\.json\n/);
  assert.match(await recall('otter'), /Shiori showed: \/trip\/photos\/otter\.webp$/m);
});

test("a card's buttons are found by their words, which stand in no title or text, and are shown with them: a link with its address, the choices", async () => {
  const { recall } = await talk([['user: How do we get in?', 'card: {"title":"Monterey Bay Aquarium","links":[{"label":"Buy tickets","url":"https://example.org/tickets"}]}'], ...chatter(3),
    ['user: Lunch?', 'card: {"title":"Near the pier","text":"Which one?","choice":["Sardine Factory","Old House"]}']]);
  assert.match(await recall('tickets'), /Shiori showed: Monterey Bay Aquarium — Buy tickets — https:\/\/example\.org\/tickets\n/);
  assert.match(await recall('sardine'), /Shiori showed: Near the pier — Which one\? — Sardine Factory — Old House$/m);
});

test('a card stored with no list where its buttons go, or an empty one in it, is written with what it has', async () => {
  const { recall } = await talk([['user: And tonight?', 'card: {"title":"The lighthouse","links":{"label":"Hours"},"choice":null}', 'card: {"title":"The lighthouse at dusk","links":[null]}'], ...chatter(3)]);
  assert.match(await recall('lighthouse'), /Shiori showed: The lighthouse\n.*Shiori showed: The lighthouse at dusk\n/);
});

test("a plugin's card with no words of these is written as what it holds, whole", async () => {
  const { recall } = await talk([['user: The weather?', `card: ${JSON.stringify({ type: 'weather', days: ['sunny '.repeat(80), 'thunder'] })}`], ...chatter(3)]);
  assert.match(await recall('thunder'), /Shiori showed: \{"type":"weather".*"thunder"\]\}/);
});

test('a long card is written whole: what stands past the length another reader cuts it at is found', async () => {
  const { recall } = await talk([['user: Tell me.', `card: {"title":"Notes","text":"${'Bring layers. '.repeat(30)}The gate code is 4471."}`], ...chatter(3)]);
  assert.match(await recall('gate code'), /The gate code is 4471\./);
});

test('a card of links alone is written whole too: a second button far along is found', async () => {
  const links = [{ label: 'Menu', url: `https://example.org/${'a'.repeat(300)}` }, { label: 'Tasting hours', url: 'https://example.org/h' }];
  const { recall } = await talk([['user: Send me those.', `card: ${JSON.stringify({ links })}`], ...chatter(3)]);
  assert.match(await recall('tasting hours'), / — Tasting hours — https:\/\/example\.org\/h\n/);
});

test('recall finds what annai said or showed itself: a piece of the drive, a reminder', async () => {
  const { recall, add } = await talk([['user: Off we go.', 'her: Have a good drive.']], null);
  const said = await add('reminder', { watch: 'plan:kestrel:near', aloud: true }, [['text', 'Coming up is Kestrel Bridge, the long white arch over the gorge.']]);
  const showed = await add('reminder', { watch: 'w-1' }, [['text', 'Tea at the pier at 15:30.']]);
  await add('wake', { id: 'w-9', reasons: [{ kind: 'user', text: 'typed' }] });
  await add('msg.user', { wake: 'w-9' }, [['text', 'What was the bridge called?']]);
  const out = await recall('bridge');
  assert.match(out, new RegExp(`^#${said} annai said: Coming up is Kestrel Bridge, the long white arch over the gorge\\.$`, 'm'));
  assert.match(out, new RegExp(`^#${showed} annai showed: Tea at the pier at 15:30\\.$`, 'm'));
});

test("recall calls Kokoro's answer on a card Shiori's, as the screen does, and gives it with a turn beside the one found, as her other words", async () => {
  const { recall, add } = await talk([['user: Does the ferry run late?', 'her: Let me check.']], null);
  const said = await add('reminder', { watch: '', answer: true, aloud: true }, [['text', 'It runs until ten.']]);
  const showed = await add('reminder', { watch: '', answer: true }, [['text', 'The last one back leaves at half past nine.']]);
  await add('wake', { id: 'w-9', reasons: [{ kind: 'user', text: 'typed' }] });
  await add('msg.user', { wake: 'w-9' }, [['text', 'Where is the pier?']]);
  await add('wake', { id: 'w-10', reasons: [{ kind: 'user', text: 'typed' }] });
  await add('msg.user', { wake: 'w-10' }, [['text', 'And now?']]); // the turn she is in: a search leaves it out
  const out = await recall('pier');
  assert.match(out, new RegExp(`^#${said} Shiori said: It runs until ten\\.$`, 'm'));
  assert.match(out, new RegExp(`^#${showed} Shiori showed: The last one back leaves at half past nine\\.$`, 'm'));
});
