import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText, HTML_MAX } from '../../src/core/html-text.js';
import { cpuMs } from './cpu.js';

test('readable text from a page: no scripts, styles or comments; the main part; blocks on their own lines; links kept', () => {
  const html = `<!doctype html><html><head><title>Nepenthe &amp; Café</title><style>p{}</style><script>alert(1)</script></head>
<body><nav>Home | Menu</nav><main><h1>Dinner</h1><!-- hidden --><p>Open&nbsp;daily till <b>10&#160;pm</b>.</p>
<ul><li>Ambrosia burger</li><li>Tide&#x2019;s soup</li></ul><p>See <a href="/menu">the menu</a> or <a href="https://x.test/map">map</a>.</p></main>
<footer>© 2026</footer></body></html>`;
  const r = htmlToText(html, 'https://www.nepenthe.com/');
  assert.equal(r.title, 'Nepenthe & Café');
  assert.equal(r.text, 'Dinner\n\nOpen daily till 10 pm.\n\n- Ambrosia burger\n- Tide’s soup\n\nSee the menu (https://www.nepenthe.com/menu) or map (https://x.test/map).');
});

test('a page without main or article keeps its body', () => {
  assert.equal(htmlToText('<body><div>One</div><div>Two</div></body>').text, 'One\n\nTwo');
});

test("a table's cells are apart, and what a page says to its reader is left out: a doctype, Word's marks, the invisible fillers", () => {
  assert.equal(htmlToText('<table><tr><th>Check-in</th><td>15:00</td></tr><tr><td>PIN</td><td><b>4471</b></td></tr></table>').text, 'Check-in 15:00\n\nPIN 4471');
  assert.equal(htmlToText('<!DOCTYPE html><?xml version="1.0"?><p><![if !supportLists]>· <![endif]>Papers &lt; 3 < 4</p>').text, '· Papers < 3 < 4');
  assert.equal(htmlToText('Reservierungs&shy;best&auml;tigung&zwnj; &zwnj;').text, 'Reservierungsbestätigung');
});

test('whole: every part of the body, to the end of the text; otherwise the first article alone', () => {
  const page = '<head><title>t</title></head><body><nav>Menu</nav><article>One</article><article>Two</article></body><p>After</p>';
  assert.equal(htmlToText(page).text, 'One');
  assert.equal(htmlToText(page, undefined, { whole: true }).text, 'Menu\n\nOne\n\nTwo\n\nAfter');
});

test('a hostile or huge page is read in linear time: unclosed links, scripts and comments, many tags', () => {
  const started = cpuMs();
  const nasty = [
    '<a href="x">'.repeat(100_000),
    '<script>'.repeat(50_000),
    '<!--'.repeat(50_000),
    `<a${' x'.repeat(200_000)}`,
    `<title>${'<'.repeat(100_000)}`,
    `<main><p>Kept</p></main>${'<p>'.repeat(200_000)}`,
  ];
  for (const html of nasty) htmlToText(html, 'https://x.test/');
  assert.ok(cpuMs() - started < 1500, `took ${Math.round(cpuMs() - started)} ms of CPU`);
  assert.equal(htmlToText('<p>a</p><script>never closed <p>b</p>').text, 'a');
  assert.equal(htmlToText('<p>One</p><!-- never closed <p>Two</p>').text, 'One');
});

test("links' addresses add no more than HTML_MAX characters to a page; the links after that keep their words", () => {
  const at = 'https://x.test/'.padEnd(4000, 'a');
  const words = htmlToText('<p><a href="?b">Map</a></p>'.repeat(1000), at).text.split('\n\n');
  const full = `Map (${at}?b)`;
  const most = Math.floor(HTML_MAX / (at.length + 2));
  assert.deepEqual([words.length, words.slice(0, most).every((w) => w === full), words.slice(most).every((w) => w === 'Map')], [1000, true, true]);
});

test("addresses: false leaves out the address after a link's words, and only that", () => {
  const page = '<p>See <a href="https://x.test/menu">the menu</a> or <a href="https://x.test/map">https://x.test/map</a></p>';
  assert.equal(htmlToText(page, undefined, { addresses: false }).text, 'See the menu or https://x.test/map');
});
