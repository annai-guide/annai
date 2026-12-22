import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sentences, LONG } from '../../src/core/voice/sentences.js';

test('sentences come out as soon as they are complete, while the text streams in (spec §10.1)', () => {
  const s = new Sentences('en');
  const all = 'Bixby Bridge is two miles ahead. When it opened in 1932, it was tall! Want a stop?';
  assert.deepEqual(s.take('Bixby Bridge is two mi'), []);
  assert.deepEqual(s.take('Bixby Bridge is two miles ahead. When it op'), ['Bixby Bridge is two miles ahead.']);
  assert.deepEqual(s.take(all), ['When it opened in 1932, it was tall!']);
  assert.deepEqual(s.take(all), []);
  assert.deepEqual(s.take(all, true), ['Want a stop?']);
  assert.deepEqual(s.take(all, true), []);
});

test('numbers stay inside their sentence; other scripts work', () => {
  assert.deepEqual(new Sentences('en').take('It is 2.5 miles to the café. Then 12 more.', true), ['It is 2.5 miles to the café.', 'Then 12 more.']);
  assert.deepEqual(new Sentences('ja').take('橋はもうすぐです。写真を撮りますか？', true), ['橋はもうすぐです。', '写真を撮りますか？']);
});

test('a long run with no end in sight is spoken up to its last comma, so speaking starts sooner', () => {
  const long = `The road follows the cliffs past the lighthouse, ${'the cannery and the pier, '.repeat(8)}and on`;
  assert.ok(long.length > LONG);
  const s = new Sentences('en');
  const [first, ...more] = s.take(long);
  assert.deepEqual(more, []);
  assert.ok(first.endsWith(','));
  assert.ok(first.length <= LONG + 1);
  assert.deepEqual(s.take(`${long} to Carmel.`, true), [`${long.slice(first.length).trim()} to Carmel.`]);
});

test('blank text gives nothing; a locale the platform does not know falls back', () => {
  assert.deepEqual(new Sentences('en').take('   ', true), []);
  assert.deepEqual(new Sentences('not a locale!').take('Hi. There.', true), ['Hi.', 'There.']);
});

test('text arriving in small pieces is said as it would be whole: a number after "Hwy." and its like starts no sentence (claude-rest)', () => {
  for (const [locale, text, sentences] of /** @type {[string, string, string[]][]} */ ([
    ['en', 'Turn left on Hwy. 1 and go south. The bridge is next.', ['Turn left on Hwy. 1 and go south.', 'The bridge is next.']],
    ['en', 'The aquarium is approx. 5 km from here. It closes at six.', ['The aquarium is approx. 5 km from here.', 'It closes at six.']],
    ['en', 'It opens at 9 a.m. 3 days a week. Parking is free.', ['It opens at 9 a.m. 3 days a week.', 'Parking is free.']],
    ['en', 'The codes are: 1. 2. 3. 40. That is all.', ['The codes are: 1.', '2.', '3.', '40.', 'That is all.']],
    ['en', 'The gate closes early. We are at km 5', ['The gate closes early.', 'We are at km 5']],
    ['en', 'Have a good day. 🎉 Enjoy the coast. 🌊', ['Have a good day.', '🎉 Enjoy the coast.', '🌊']],
    ['ja', 'ビクスビー橋は霧の前がきれいです。9時に着きましょう。駐車場は北側にあります！', ['ビクスビー橋は霧の前がきれいです。', '9時に着きましょう。', '駐車場は北側にあります！']],
    ['zh', '比克斯比桥在雾来之前最好看。9点到吧。停车场在北边！要去吗？', ['比克斯比桥在雾来之前最好看。', '9点到吧。', '停车场在北边！', '要去吗？']],
  ])) {
    for (const size of [1, ...Array.from({ length: 28 }, (_, i) => i + 3)]) {
      const s = new Sentences(locale);
      const said = [];
      for (let at = size; at < text.length; at += size) said.push(...s.take(text.slice(0, at)));
      said.push(...s.take(text, true));
      assert.deepEqual(said, sentences, `${text} in pieces of ${size}`);
    }
  }
});

test('the cut of a long run counts from where the text not yet said begins, numbers after it and all (claude-rest)', () => {
  for (const text of [`The road follows the cliffs past the lighthouse, ${'the cannery and the pier, '.repeat(8)}and then exit 2. 5`, `1. ${'300, '.repeat(60)}400`]) {
    const s = new Sentences('en');
    const first = s.take(text);
    assert.equal(first.length, 1, text);
    assert.ok(first[0].endsWith(',') && first[0].length <= LONG + 1, first[0]);
    assert.equal([...first, ...s.take(text, true)].join(' ').replaceAll(' ', ''), text.replaceAll(' ', ''));
  }
});

test('a long run after a sentence already handed out is cut where the run begins: nothing is said twice and no word is lost (claude-rest)', () => {
  const text = `Sure thing. The road follows the cliffs past the lighthouse, ${'the cannery and the pier, '.repeat(8)}and on`;
  const s = new Sentences('en');
  const [first, second, ...more] = s.take(text);
  assert.deepEqual(more, []);
  assert.equal(first, 'Sure thing.');
  assert.ok(second.startsWith('The road') && second.endsWith(','), second);
  assert.equal([first, second, ...s.take(text, true)].join(' ').replaceAll(' ', ''), text.replaceAll(' ', ''));
});
