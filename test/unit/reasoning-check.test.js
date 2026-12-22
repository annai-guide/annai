import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runCheck, checks, notes, reread, bindingControls, scan, BINDING_BETA } from '../../scripts/reasoning/run.mjs';
import { standIns } from '../../scripts/reasoning/stand-ins.mjs';
import { Keys } from '../../scripts/realtime/keys.mjs';
import { bodyText } from '../fakes/body.js';

// The real check of keep-reasoning (docs/testing/reasoning-check.md), run here against the stand-ins only: no network, no key.

test('the reasoning check against the stand-ins: both providers pass every check, and the summary holds no key and no request body; the run leaves no timer behind', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'reasoning-check-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = pathToFileURL(`${dir}/`);
  const s = standIns();
  const key = new Keys([{ line: null, key: 'sk-stand-in-secret-0123' }]);
  /** @type {string[]} */
  const printed = [];
  const sleep = async () => {};
  const timers = () => process.getActiveResourcesInfo().filter((x) => x === 'Timeout').length;
  const before = timers();
  /** @type {any[]} */
  const bodies = [];
  /** @type {boolean[]} */
  const gzipped = [];
  const fetch = async (/** @type {string} */ url, /** @type {any} */ init) => {
    gzipped.push(init.headers['content-encoding'] === 'gzip' && typeof init.body !== 'string');
    bodies.push(JSON.parse(bodyText(init)));
    return s.fetch(url, init);
  };
  const r = await runCheck({ providers: [{ provider: 'anthropic', key: () => key.key, fetch, sleep }, { provider: 'openrouter', key: () => key.key, fetch, sleep }], out, keys: [key], log: (x) => printed.push(x) });
  // Kokoro's main role runs at high in this run (adaptive thinking may skip thinking on easy steps at medium).
  const kokoroAsks = bodies.filter((b) => /sonnet/.test(b.model));
  assert.ok(kokoroAsks.length && kokoroAsks.every((b) => (b.output_config?.effort ?? b.reasoning?.effort) === 'high'));
  assert.ok(timers() <= before, 'the 240 s timer of the run is cleared once the turn is answered');
  assert.equal(r.pass, true, r.text);
  assert.ok(gzipped.length && gzipped.every(Boolean), 'each request goes on to the provider gzipped, as annai sent it');
  // Each provider refused exactly one request: the negative control's, with an earlier message changed.
  assert.equal(s.refused().length, 2);
  assert.deepEqual(r.results.map((x) => x.provider), ['anthropic', 'openrouter']);
  for (const x of r.results) assert.ok(x.checks.every((c) => !c.problems.length), JSON.stringify(x.checks.filter((c) => c.problems.length)));
  const summary = await readFile(new URL('summary.json', out), 'utf8');
  const text = await readFile(new URL('summary.txt', out), 'utf8');
  for (const written of [summary, text, printed.join('\n')]) {
    assert.ok(!written.includes('sk-stand-in-secret-0123'), 'no key');
    assert.ok(!/"messages"|"signature"|reasoning_details|Seaview Inn/.test(written), 'no request or reply body');
  }
  const rows = JSON.parse(summary).rows;
  // Kokoro's turn of four steps sends back one more each step.
  const kokoro = rows.filter((/** @type {any} */ x) => x.provider === 'anthropic' && x.half === 'Kokoro');
  assert.deepEqual(kokoro.slice(0, 4).map((/** @type {any} */ x) => x.natives?.sent ?? 0), [0, 1, 2, 3]);
  // The run sees which replies kept a native, and the next step sends one more for each.
  assert.deepEqual(kokoro.slice(0, 4).map((/** @type {any} */ x) => x.kept), [true, true, true, true]);
  assert.match(text, /Thinking kept per turn/);
  // The control and the Claude-to-Claude turn are in the table, apart from the conversation.
  assert.ok(rows.some((/** @type {any} */ x) => x.phase === 'control' && x.altered && x.outcomes.join() === 'reasoning,ok'));
  assert.ok(rows.some((/** @type {any} */ x) => x.phase === 'cross' && x.stubbed && x.answeredBy === 'Claude Opus 5.5'));
  // Every OpenRouter row names the provider that served it; Anthropic's replies carried input_transformations.
  assert.ok(rows.filter((/** @type {any} */ x) => x.provider === 'openrouter').every((/** @type {any} */ x) => x.upstream === 'Anthropic'));
  assert.ok(rows.filter((/** @type {any} */ x) => x.provider === 'anthropic').every((/** @type {any} */ x) => Array.isArray(x.transformations)));
  assert.match(text, /Upstream provider per turn: .*Anthropic/);
  assert.doesNotMatch(text, /inconclusive|only the cache checks failed/);
  assert.match(text, /input_transformations came with \d+ of \d+ steps, always empty/);
  assert.match(text, /block_binding .* was sent on (\d+) of \1 steps/);
  assert.equal((await reread(out)).pass, true, 'report reads it again');
});

/** A row as the check records it; a fixture's defaults are a good run. @param {any} [over] */
const row = (over = {}) => ({ provider: 'anthropic', half: 'Kokoro', wake: 'w-1', step: 1, model: 'claude-sonnet-5-5', answeredBy: 'Claude Sonnet 5.5', first: 'Claude Sonnet 5.5', outcomes: ['ok'], bytes: 1, thinkingBytes: 0, natives: null, cacheRead: 0, cacheWrite: 100, cost: 0, signed: true, statuses: [200], phase: 'main', ...over });
/** A good run on one provider: a turn of three steps and the next turn's first step, then the control and the Claude-to-Claude turn. @param {string} [provider] */
function good(provider = 'anthropic') {
  const p = { provider };
  return [
    row({ ...p, step: 1, cacheRead: 0, cacheWrite: 100, kept: true }),
    row({ ...p, step: 2, natives: { sent: 1, changed: false }, cacheRead: 100, cacheWrite: 20, kept: true }),
    row({ ...p, step: 3, natives: { sent: 2, changed: false }, cacheRead: 120, cacheWrite: 20 }),
    row({ ...p, wake: 'w-2', step: 1, cacheRead: 100, cacheWrite: 30 }),
    row({ ...p, wake: 'w-3', step: 1, phase: 'control' }),
    row({ ...p, wake: 'w-3', step: 2, phase: 'control', altered: true, outcomes: ['reasoning', 'ok'], statuses: [400, 200], natives: null, benched: false }),
    row({ ...p, wake: 'w-4', step: 1, phase: 'cross' }),
    row({ ...p, wake: 'w-4', step: 2, phase: 'cross', stubbed: true, model: 'claude-opus-5-5', answeredBy: 'Claude Opus 5.5', outcomes: ['overloaded', 'overloaded', 'overloaded', 'ok'], statuses: [529, 529, 529, 200], natives: { sent: 1, changed: false } }),
  ];
}
/** The problems of each check, by the check's first words. @param {any[]} rows */
const problems = (rows) => Object.fromEntries(checks(rows).map((c) => [c.name.slice(0, 24), c.problems]));

test('a good run passes every check', () => {
  for (const provider of ['anthropic', 'openrouter']) assert.ok(checks(good(provider)).every((c) => !c.problems.length), provider);
});

test('no natives, no pass: a run in which Claude never thought, or no thinking went back, fails even when every other check holds', () => {
  const vacuous = good().map((r) => (r.phase === 'main' ? { ...r, signed: false, natives: null } : r));
  const found = checks(vacuous);
  assert.equal(found[0].problems.length, 1);
  assert.match(found[0].problems[0], /no request on a step 2 or later sent a native/);
  // Koe's thinking going back is not enough: Kokoro's own must (the last review: a PASS with only Haiku's natives).
  const koeOnly = [...good(), row({ half: 'Koe', wake: 'w-9', step: 1, model: 'claude-haiku-5-5', kept: true }), row({ half: 'Koe', wake: 'w-9', step: 2, model: 'claude-haiku-5-5', natives: { sent: 1, changed: false } })]
    .map((r) => (r.half === 'Kokoro' && r.phase === 'main' ? { ...r, signed: false, kept: false, natives: null } : r));
  assert.match(checks(koeOnly)[0].problems.join(), /no Kokoro request on a step 2 or later sent a native \(Koe's did\)/);
  assert.match(notes(koeOnly).join('\n'), /Kokoro never thought before another step: inconclusive for Kokoro, rerun/);
  // The same run read as the reviewer's: only the system prompt's entry was ever read.
  const system = [1, 2, 3].map((step) => row({ step, signed: false, cacheRead: 9000, cacheWrite: 10 }));
  assert.ok(checks(system).some((c) => c.problems.length && /reads at least/.test(c.name)), 'a read of 9000 is not what 9010 cached');
});

test('the cache checks hold a step to what the one before it read and wrote, and a half\'s next turn to its last turn\'s first step', () => {
  const find = (/** @type {any[]} */ rows) => checks(rows).find((c) => /reads at least/.test(c.name))?.problems ?? [];
  const low = good().map((r) => (r.phase === 'main' && r.step === 3 && r.wake === 'w-1' ? { ...r, cacheRead: 119 } : r));
  assert.equal(find(low).length, 1);
  assert.match(find(low)[0], /step 3: read 119, but step 2 had read 100 and written 20/);
  const next = good().map((r) => (r.wake === 'w-2' ? { ...r, cacheRead: 99 } : r));
  assert.match(find(next)[0], /next turn's first request read 99, but the turn before had read 0 and written 100/);
  // A read of any size above zero is no longer enough.
  const small = good().map((r) => (r.wake === 'w-1' && r.step === 2 ? { ...r, cacheRead: 5 } : r));
  assert.ok(find(small).length >= 1);
});

test('a gzipped request the provider refused fails the check: annai sends it again as it is and is answered, so only its status shows it', () => {
  for (const status of [400, 415]) {
    const refused = good().map((r, i) => (i ? r : { ...r, statuses: [status, 200] }));
    assert.deepEqual(checks(refused).flatMap((c) => c.problems), [`anthropic Kokoro turn w-1 step 1: a ${status}`]);
  }
});

test("Anthropic's input_transformations are only reported: with an error set on a mismatch, a dropped block would be a 400 the check already fails on", () => {
  const dropped = good().map((r, i) => (i === 2 ? { ...r, transformations: ['thinking_dropped:prefix_binding_mismatch'] } : r));
  assert.ok(checks(dropped).every((c) => !c.problems.length), 'no check reads them');
  assert.equal(checks(good()).some((c) => /input_transformations/.test(c.name)), false);
  assert.match(notes(dropped).join('\n'), /input_transformations came with 1 of \d+ steps: thinking_dropped:prefix_binding_mismatch/);
  assert.match(notes(good().map((r) => ({ ...r, transformations: null }))).join('\n'), /input_transformations never appeared in a stream/);
});

test('the cache checks need growth: a run that caches only the system prompt (the marks on tool messages ignored) fails, and the report names the likely cause', () => {
  // Every request reads the system entry and writes nothing past it: 3000 is 3000 + 0, so the old inequality holds.
  const only = good('openrouter').map((r) => (r.phase !== 'main' ? r : { ...r, cacheRead: r.step === 1 && r.wake === 'w-1' ? 0 : 3000, cacheWrite: r.step === 1 && r.wake === 'w-1' ? 3000 : 0 }));
  const failing = checks(only).filter((c) => c.problems.length);
  assert.equal(failing.length, 1);
  assert.match(failing[0].name, /writes its new part/);
  assert.match(failing[0].problems.join('\n'), /step 2: wrote nothing new to the cache \(read 3000\)/);
  // A step 1 already cached whole (a rerun within the hour, 2026-10-30) writes nothing, and step 2 reads no more than it did: no fault.
  const warm = good('openrouter').map((r) => (r.phase === 'main' && r.wake === 'w-1' && r.step === 1 ? { ...r, cacheRead: r.cacheRead + r.cacheWrite, cacheWrite: 0 } : r));
  assert.ok(checks(warm).every((c) => !c.problems.length), JSON.stringify(checks(warm).filter((c) => c.problems.length)));
  const said = notes(only).join('\n');
  assert.match(said, /only the cache checks failed.*marks on the tool messages.*end mark on the request's own now block/);
  // A provider that fails something else too gets no such line, nor does a good run.
  assert.doesNotMatch(notes(only.map((r) => ({ ...r, outcomes: ['reasoning', 'ok'] }))).join('\n'), /only the cache checks failed/);
  assert.doesNotMatch(notes(good('openrouter')).join('\n'), /only the cache checks failed/);
});

test("a reply that was signed but kept no native (cut at max_tokens, an unread delta, [REDACTED]) doesn't make the next step fail; check 1 counts kept replies", () => {
  const cut = good().map((r) => (r.phase === 'main' && r.wake === 'w-1' ? { ...r, signed: true, kept: false, natives: null } : r));
  const first = checks(cut).find((c) => /sends it back/.test(c.name));
  assert.deepEqual(first?.problems, []);
  // It isn't a fault, but the report says which replies' thinking couldn't go back; a good run has no such line.
  assert.match(notes(cut).join('\n'), /\d+ signed repl(y|ies) kept no native, so their thinking could not go back: anthropic Kokoro turn .* step 1/);
  assert.doesNotMatch(notes(good()).join('\n'), /kept no native/);
  // A reply that did keep one, and a next step that sent none, still fails.
  const lost = good().map((r) => (r.phase === 'main' && r.wake === 'w-1' && r.step === 2 ? { ...r, natives: { sent: 0, changed: false } } : r));
  assert.match(checks(lost).find((c) => /sends it back/.test(c.name))?.problems.join() ?? '', /1 earlier reply with thinking, 0 sent back/);
});

test('when no reply thought before another step, the report says the run is inconclusive and to rerun; a run that did has no such line', () => {
  const none = good().map((r) => ({ ...r, kept: false, signed: false, natives: null }));
  assert.match(notes(none).join('\n'), /no reply thought before another step: inconclusive, rerun/);
  assert.doesNotMatch(notes(good()).join('\n'), /inconclusive/);
});

test('the negative control on Anthropic must be refused, asked again once on the same model, and answered, with nothing resting; on OpenRouter it is only reported', () => {
  const control = (/** @type {any} */ over, provider = 'anthropic') => good(provider).map((r) => (r.altered ? { ...r, ...over } : r));
  const find = (/** @type {any[]} */ rows) => checks(rows).find((c) => /negative control/.test(c.name))?.problems ?? [];
  assert.deepEqual(find(good()), []);
  assert.equal(find(control({ outcomes: ['ok'], statuses: [200] })).length, 2, 'answered with no refusal: the binding is not enforced');
  assert.match(find(control({ benched: true })).join(), /left resting/);
  assert.match(find(control({ answeredBy: 'Claude Opus 5.5' })).join(), /not the model asked/);
  assert.match(find(good().filter((r) => !r.altered)).join(), /no request carried thinking/);
  assert.equal(checks(control({ outcomes: ['ok'], statuses: [200] }, 'openrouter')).some((c) => c.problems.length), false);
  assert.match(notes(control({ outcomes: ['ok'], statuses: [200] }, 'openrouter')).join('\n'), /OpenRouter answered it \(200\)/);
  assert.match(notes(good('openrouter')).join('\n'), /OpenRouter refused the changed message/);
});

test('Claude to Claude: the stubbed step must be answered by the next Claude and the rest of the turn accepted; thinking stopped by differing tools is reported, not failed', () => {
  const cross = (/** @type {(r: any) => any} */ f, provider = 'anthropic') => good(provider).map((r) => (r.phase === 'cross' ? f(r) : r));
  const find = (/** @type {any[]} */ rows) => checks(rows).find((c) => /Claude to Claude/.test(c.name))?.problems ?? [];
  assert.deepEqual(find(good()), []);
  assert.match(find(cross((r) => (r.stubbed ? { ...r, model: 'claude-sonnet-5-5', outcomes: ['ok'] } : r))).join(), /not answered by the next Claude/);
  assert.match(find(cross((r) => (r.stubbed ? { ...r, outcomes: ['overloaded', 'reasoning', 'ok'] } : r))).join(), /refused for its reasoning/);
  assert.match(find(cross((r) => (r.stubbed ? { ...r, statuses: [529, 400, 200] } : r))).join(), /a 400/);
  assert.match(find(good().filter((r) => !r.stubbed)).join(), /none was made to fail/);
  const stopped = cross((r) => (r.stubbed ? { ...r, natives: { sent: 0, changed: true } } : r));
  assert.deepEqual(find(stopped), []);
  assert.match(notes(stopped).join('\n'), /thinking stopped because something before it differed between the two models/);
});

test("the check's fetch wrapper asks Anthropic for the binding controls: the beta merged into any other, block_binding only on adaptive thinking (or none set), between_tools left alone", () => {
  const set = (/** @type {any} */ thinking, headers = {}) => { const body = thinking === undefined ? {} : { thinking }; return { body, ...bindingControls(headers, body) }; };
  const unset = set(undefined, { 'x-api-key': 'k' });
  assert.deepEqual(unset.body.thinking, { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'error' } });
  assert.equal(unset.bound, true);
  assert.equal(unset.headers['anthropic-beta'], BINDING_BETA);
  assert.equal(unset.headers['x-api-key'], 'k');
  const adaptive = set({ type: 'adaptive', display: 'omitted' }, { 'Anthropic-Beta': 'files-api-2025-04-14' });
  assert.deepEqual(adaptive.body.thinking, { type: 'adaptive', display: 'omitted', block_binding: { prefix_mismatch_behavior: 'error' } });
  assert.equal(adaptive.headers['Anthropic-Beta'], `files-api-2025-04-14,${BINDING_BETA}`);
  const between = set({ type: 'between_tools' });
  assert.deepEqual(between.body.thinking, { type: 'between_tools' });
  assert.equal(between.bound, false);
  assert.equal(between.headers['anthropic-beta'], BINDING_BETA, 'the header alone is harmless');
});

test("scan reads OpenRouter's provider and Anthropic's input_transformations from a stream, in plain words", () => {
  const stream = (/** @type {any[]} */ events) => events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('');
  assert.deepEqual(scan(stream([{ provider: 'Anthropic', choices: [] }, { provider: 'Amazon Bedrock', choices: [] }])), { upstream: 'Anthropic', transformations: null });
  assert.deepEqual(scan(stream([{ type: 'message_start', message: { input_transformations: [] } }])), { upstream: null, transformations: [] });
  assert.deepEqual(scan(stream([{ type: 'message_start', message: { input_transformations: [{ type: 'thinking_dropped', reason: 'prefix_binding_mismatch', message_index: 1 }] } }])).transformations, ['thinking_dropped:prefix_binding_mismatch']);
  assert.deepEqual(scan(stream([{ input_transformations: [{ type: 'a b\n"c"', reason: 'x'.repeat(100) }] }])).transformations?.map((x) => x.length <= 125 && !/[\n"]/.test(x)), [true]);
  assert.deepEqual(scan('not an event'), { upstream: null, transformations: null });
});
