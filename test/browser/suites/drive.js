import { createMemoryStore } from '../../fakes/store-memory.js';
import { Workspace } from '../../../src/core/workspace.js';
import { createTrip } from '../../../src/core/scopes.js';
import { record } from '../../../src/core/agent/log.js';
import { renderDrive } from '../../../src/ui/screens/drive.js';

/** Shiori as Driving follows her: whether she is opening, and her events, told to whoever listens. */
function fakeAgent() {
  /** @type {Set<(e: any) => void>} */
  const fns = new Set();
  return {
    opening: Promise.resolve(),
    target: null,
    on: (/** @type {string} */ kind, /** @type {(e: any) => void} */ fn) => {
      if (kind !== 'event') return () => {};
      fns.add(fn);
      return () => { fns.delete(fn); };
    },
    emit: (/** @type {any} */ e) => { for (const fn of fns) fn(e); },
    listening: () => fns.size,
    send() {},
  };
}

/** Waits for a condition, or says it never came. @param {() => boolean} ok @param {string} what */
async function until(ok, what) {
  const end = Date.now() + 3000;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`never: ${what}`);
    await new Promise((done) => setTimeout(done, 20));
  }
}

/**
 * Driving's latest card (drive.js), in a real DOM, over the memory store: the order in which it reads the log and hears new cards.
 * @param {any} test @param {any} assert
 */
export default function (test, assert) {
  /**
   * A trip in play with one reminder in its log, and a store whose read of the latest card is held once it has read, until released.
   * @returns {Promise<{ ctx: any, agent: ReturnType<typeof fakeAgent>, store: any, trip: string, read: Promise<void>, release: () => void }>}
   */
  const kit = async () => {
    const store = createMemoryStore();
    const ws = new Workspace(store);
    const trip = await createTrip(ws, { title: 'Big Sur' });
    await record(store, trip, { type: 'reminder', actor: 'system', data: { watch: 'plan:lunch:leave', text: 'Leave soon: Lunch at Nepenthe.' } });
    /** @type {() => void} */
    let reached = () => {};
    /** @type {() => void} */
    let release = () => {};
    const read = new Promise((done) => { reached = () => done(undefined); });
    const gate = new Promise((done) => { release = () => done(undefined); });
    let held = false;
    const slow = {
      ...store,
      tx: (/** @type {any[]} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => {
        const r = store.tx(stores, mode, fn);
        if (held || !stores.includes('events')) return r;
        held = true; // the first read of the log, Driving's of its latest card: it has read when it is held
        return r.then(async (v) => { reached(); await gate; return v; });
      },
    };
    const agent = fakeAgent();
    const live = { play: trip, on: false, gps: 'off', activity: 'unknown', fix: null, onChange: () => () => {}, near: () => null };
    const ctx = { store: slow, ws, agent, live, notices: { card() {}, toast() {} } };
    return { ctx, agent, store, trip, read, release };
  };

  test('a reminder that arrives while Driving reads the latest card is the one it shows (the read had the older one)', async () => {
    const { ctx, agent, store, trip, read, release } = await kit();
    const drawing = renderDrive(ctx);
    await read;
    // Written and told as Shiori's loop does, after Driving's read of the log.
    agent.emit(await record(store, trip, { type: 'reminder', actor: 'system', data: { watch: 'plan:dinner:leave', text: 'Leave now: Dinner at Big Sur Bakery.' } }));
    release();
    const screen = await drawing;
    document.body.append(screen);
    const latest = /** @type {HTMLElement} */ (screen.querySelector('.drive-latest'));
    await until(() => (latest.textContent ?? '').includes('Dinner'), `the newer reminder shown; it shows "${latest.textContent}"`);
    await new Promise((done) => setTimeout(done, 100)); // the older card's drawing, had it gone on, would land by now
    assert.ok(!(latest.textContent ?? '').includes('Lunch'), String(latest.textContent));
    screen.remove();
  });

  test("a long line of Shiori's, still being drawn when a later reminder is shown, does not replace it", async () => {
    const store = createMemoryStore();
    const ws = new Workspace(store);
    const trip = await createTrip(ws, { title: 'Big Sur' });
    // Over the inline limit, so it is stored as a blob: its drawing reads the store once more, which is held here.
    await record(store, trip, { type: 'out.speak', actor: 'shiori', data: { id: 's1', half: 'kokoro' }, texts: [['text', `The long way round. ${'It runs along the cliffs. '.repeat(100)}`]] });
    /** @type {() => void} */
    let reached = () => {};
    /** @type {() => void} */
    let release = () => {};
    const read = new Promise((done) => { reached = () => done(undefined); });
    const gate = new Promise((done) => { release = () => done(undefined); });
    const slow = {
      ...store,
      tx: (/** @type {any[]} */ stores, /** @type {any} */ mode, /** @type {any} */ fn) => {
        const r = store.tx(stores, mode, fn);
        return stores.includes('blobs') ? r.then(async (v) => { reached(); await gate; return v; }) : r;
      },
    };
    const agent = fakeAgent();
    const live = { play: trip, on: false, gps: 'off', activity: 'unknown', fix: null, onChange: () => () => {}, near: () => null };
    const drawing = renderDrive({ store: slow, ws, agent, live, notices: { card() {}, toast() {} } });
    await read;
    agent.emit(await record(store, trip, { type: 'reminder', actor: 'system', data: { watch: 'plan:dinner:leave', text: 'Leave now: Dinner at Big Sur Bakery.' } }));
    await new Promise((done) => setTimeout(done, 100)); // the reminder is drawn meanwhile
    release();
    const screen = await drawing;
    document.body.append(screen);
    const latest = /** @type {HTMLElement} */ (screen.querySelector('.drive-latest'));
    await new Promise((done) => setTimeout(done, 100)); // the long line's drawing, had it gone on, would land by now
    assert.ok((latest.textContent ?? '').includes('Dinner'), String(latest.textContent).slice(0, 80));
    assert.ok(!(latest.textContent ?? '').includes('long way'), String(latest.textContent).slice(0, 80));
    screen.remove();
  });

  test('with nothing new meanwhile, Driving shows the latest card the log has, and then each new one', async () => {
    const { ctx, agent, store, trip, release } = await kit();
    release();
    const screen = await renderDrive(ctx);
    document.body.append(screen);
    const latest = /** @type {HTMLElement} */ (screen.querySelector('.drive-latest'));
    await until(() => (latest.textContent ?? '').includes('Lunch'), 'the read card shown');
    agent.emit(await record(store, trip, { type: 'reminder', actor: 'system', data: { watch: 'plan:dinner:leave', text: 'Leave now: Dinner at Big Sur Bakery.' } }));
    await until(() => (latest.textContent ?? '').includes('Dinner'), 'the new card shown');
    screen.remove();
  });

  test("another conversation's card, and a line that is no card, leave Driving's card as it is", async () => {
    const { ctx, agent, store, trip, release } = await kit();
    release();
    const screen = await renderDrive(ctx);
    document.body.append(screen);
    const latest = /** @type {HTMLElement} */ (screen.querySelector('.drive-latest'));
    await until(() => (latest.textContent ?? '').includes('Lunch'), 'the read card shown');
    const other = await createTrip(ctx.ws, { title: 'Kyoto' });
    // Each log numbers its own: Kyoto's is the longer, so its card's number is past the newest Driving has taken here, and only the conversation tells it apart.
    for (const text of ['Any tea houses near Gion?', 'One with a garden.', 'For two, please.']) await record(store, other, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', text]] });
    const tea = await record(store, other, { type: 'reminder', actor: 'system', data: { watch: 'plan:tea:leave', text: 'Leave soon: Tea in Kyoto.' } });
    const [newest] = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(trip, { reverse: true, limit: 1 }));
    assert.ok(tea.seq > newest.seq, `Kyoto's card is numbered past Big Sur's newest: ${tea.seq}, ${newest.seq}`);
    agent.emit(tea);
    agent.emit(await record(store, trip, { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'Where is the bakery?']] }));
    await new Promise((done) => setTimeout(done, 100));
    assert.ok((latest.textContent ?? '').includes('Lunch'), String(latest.textContent));
    screen.remove();
  });

  /** Kokoro's card, Koe's words, what the user says and what wakes her, as the log keeps them. @param {string} title @param {string} [wake] its turn */
  const cardOf = (title, wake) => ({ type: 'out.show', actor: 'shiori', data: { id: `c-${title}`, half: 'kokoro', ...(wake ? { wake } : {}), card: { title, choice: ['Soba', 'Tempura'] } } });
  const LUNCH = cardOf('Lunch near the pier', 'w-1');
  /** @param {string} text @returns {any} */
  const words = (text) => ({ type: 'out.speak', actor: 'shiori', data: { id: `s-${text}`, half: 'koe', voice: true }, texts: [['text', text]] });
  const theirs = (/** @type {string} */ text, more = {}) => ({ type: 'heard', actor: 'user', data: { id: `h-${text}`, source: 'live', text, ...more } });
  const typed = { type: 'msg.user', actor: 'user', data: {}, texts: [['text', 'The second one.']] };
  const DUE = { type: 'reminder', actor: 'system', data: { watch: 'plan:dinner:leave', text: 'Leave now: Dinner at Big Sur Bakery.' } };
  /** A wake annai started, or (kind) the user's own. @param {Record<string, any>} [more] */
  const wake = (kind = 'trigger', more = {}) => ({ type: 'wake', actor: 'system', data: { id: 'w-2', reasons: [{ kind, text: 'The coast road is closed ahead.' }], ...more } });

  test("with voice on, Kokoro's card stays on Driving with its buttons, and what Koe says about it goes under it; what she says after the user's next line, a reminder or a wake annai started takes their place", async () => {
    const { ctx, agent, store, trip, release } = await kit();
    release();
    const screen = await renderDrive(ctx);
    document.body.append(screen);
    const latest = /** @type {HTMLElement} */ (screen.querySelector('.drive-latest'));
    const has = (/** @type {string} */ x) => (latest.textContent ?? '').includes(x);
    const tell = async (/** @type {any} */ e) => agent.emit(await record(store, trip, e));
    const said = async (/** @type {string} */ text) => { await tell(words(text)); await until(() => has(text), `"${text}" shown`); };
    const up = async () => { await tell(LUNCH); await until(() => has('Lunch near the pier') && latest.children.length === 1, 'the card shown'); };
    await until(() => has('Lunch at Nepenthe'), 'the read card shown');
    await up();
    assert.ok(!has('Nepenthe'), 'in place of the reminder');
    const drawn = latest.firstElementChild;
    await tell(theirs('What time is our hike?')); // a line spoken as the card comes, before she has said a word about it
    await said('Soba or tempura?');
    assert.ok([...latest.querySelectorAll('button')].some((b) => b.textContent === 'Tempura'), `the card's buttons stay: ${latest.textContent}`);
    assert.equal(latest.firstElementChild, drawn, 'the card stays as it was drawn');
    assert.ok(String(latest.textContent).indexOf('Lunch near the pier') < String(latest.textContent).indexOf('Soba or tempura?'), `her words go under the card: ${latest.textContent}`);
    await tell(theirs('la la la', { dismissed: true })); // the radio is no line of theirs
    await tell(wake('note', { half: 'kokoro' })); // no wake of annai's: what Koe's note or the Koe-down wake starts in her
    await tell(wake('trigger', { half: 'koe' })); // Koe's of a trigger may come after the card it brought
    await tell(wake('trigger', { meanwhile: true })); // one that joins a turn starts none
    await said('Both are open.');
    assert.ok(has('Lunch near the pier') && !has('Soba or tempura?') && latest.firstElementChild === drawn, `the card, and only her latest words: ${latest.textContent}`);
    await tell(theirs('The second one.'));
    await new Promise((done) => setTimeout(done, 100));
    assert.ok(has('Lunch near the pier'), 'it stands while she has said nothing since');
    await said('Tempura it is.');
    assert.ok(!has('Lunch near the pier'), String(latest.textContent));
    for (const ends of [typed, wake()]) {
      await up();
      await said('Which one?');
      await tell(ends);
      await said('Done.');
      assert.ok(!has('Lunch near the pier'), `${ends.type} ends the card: ${latest.textContent}`);
    }
    await up();
    await tell(DUE);
    await until(() => has('Dinner'), 'the reminder shown');
    assert.ok(!has('Lunch near the pier'), 'a reminder takes its place');
    await said('Time to go.');
    assert.ok(!has('Lunch near the pier'), `the card does not come back after a reminder: ${latest.textContent}`);
    // Every card of her turn stands, her words under them; a card of a later turn takes their place.
    await tell(cardOf('Soba Midori', 'w-3'));
    await tell(cardOf('Tempura Aoi', 'w-3'));
    await said('Two places.');
    assert.deepEqual([...latest.children].map((c) => ['Soba Midori', 'Tempura Aoi', 'Two places.'].find((x) => c.textContent?.includes(x))), ['Soba Midori', 'Tempura Aoi', 'Two places.']);
    await tell(cardOf('Udon Kazane', 'w-4'));
    await until(() => has('Udon Kazane') && latest.children.length === 1, `a later card alone: ${latest.textContent}`);
    screen.remove();
  });

  test('Driving opened shows what a screen open all along shows: the card with her words under it, until the user spoke once she had said something, a reminder or a wake annai started', async () => {
    const [A, B] = [cardOf('Soba Midori', 'w-3'), cardOf('Tempura Aoi', 'w-3')];
    // cards: what stands as it opens; then: what her next words, told once it is open, go under.
    for (const [log, cards, then] of /** @type {[any[], string[], string[]][]} */ ([
      [[LUNCH, words('Tempura it is.')], ['Lunch near the pier'], ['Lunch near the pier']],
      [[LUNCH, theirs('The second one.'), theirs('la la la', { dismissed: true }), words('Tempura it is.')], ['Lunch near the pier'], ['Lunch near the pier']], // as the card comes
      [[LUNCH, words('Which one?'), theirs('The second one.'), words('Tempura it is.')], [], []],
      [[LUNCH, words('Which one?'), typed, words('Tempura it is.')], [], []],
      [[LUNCH, words('Which one?'), DUE, words('Tempura it is.')], [], []],
      [[LUNCH, wake(), words('Tempura it is.')], [], []],
      [[LUNCH, wake('trigger', { half: 'koe' }), words('Tempura it is.')], ['Lunch near the pier'], ['Lunch near the pier']],
      [[A, B, words('Tempura it is.')], ['Soba Midori', 'Tempura Aoi'], ['Soba Midori', 'Tempura Aoi']],
      [[LUNCH, words('Tempura it is.'), theirs('Thanks.')], ['Lunch near the pier'], []], // nothing of hers since: it stays until she speaks
      [[LUNCH, words('Which one?'), theirs('The second one.')], ['Lunch near the pier'], []],
      [[LUNCH, words('Which one?'), typed], ['Lunch near the pier'], []],
      [[LUNCH, words('Which one?'), wake()], ['Lunch near the pier'], []],
      [[LUNCH, theirs('The second one.')], ['Lunch near the pier'], ['Lunch near the pier']],
    ])) {
      const { ctx, agent, store, trip, release } = await kit();
      release();
      for (const e of log) await record(store, trip, e);
      const screen = await renderDrive(ctx);
      document.body.append(screen);
      const latest = /** @type {HTMLElement} */ (screen.querySelector('.drive-latest'));
      const said = [...log].reverse().find((e) => e.type === 'out.speak')?.texts[0][1];
      await until(() => latest.children.length === cards.length + (said ? 1 : 0), `${cards.length} cards${said ? ' and her words' : ''}; it shows "${latest.textContent}"`);
      assert.deepEqual([...latest.children].map((c) => [...cards, said].find((x) => x && c.textContent?.includes(x))), [...cards, ...(said ? [said] : [])], String(latest.textContent));
      const next = 'Here you are.';
      agent.emit(await record(store, trip, words(next)));
      await until(() => (latest.textContent ?? '').includes(next), `"${next}" shown after ${log.at(-1).type}`);
      assert.deepEqual([...latest.children].map((c) => [...then, next].find((x) => c.textContent?.includes(x))), [...then, next], `after ${log.map((e) => e.type).join(', ')}: ${latest.textContent}`);
      screen.remove();
    }
  });

  test('a card written while Driving reads the log, with a line of the user\'s after it, is the one that stands', async () => {
    const { ctx, agent, store, trip, read, release } = await kit();
    await record(store, trip, LUNCH);
    const drawing = renderDrive(ctx);
    await read;
    for (const e of [cardOf('Udon Kazane', 'w-4'), theirs('Hm.')]) agent.emit(await record(store, trip, e));
    release();
    const screen = await drawing;
    document.body.append(screen);
    const latest = /** @type {HTMLElement} */ (screen.querySelector('.drive-latest'));
    await until(() => (latest.textContent ?? '').includes('Udon Kazane'), `the newer card shown; it shows "${latest.textContent}"`);
    assert.equal(latest.children.length, 1, String(latest.textContent));
    screen.remove();
  });

  test('Driving left, it stops listening at the next card, and draws nothing more', async () => {
    const { ctx, agent, store, trip, release } = await kit();
    release();
    const screen = await renderDrive(ctx);
    document.body.append(screen);
    const latest = /** @type {HTMLElement} */ (screen.querySelector('.drive-latest'));
    await until(() => (latest.textContent ?? '').includes('Lunch'), 'the read card shown');
    assert.equal(agent.listening(), 1);
    screen.remove();
    agent.emit(await record(store, trip, { type: 'reminder', actor: 'system', data: { watch: 'plan:dinner:leave', text: 'Leave now: Dinner at Big Sur Bakery.' } }));
    await new Promise((done) => setTimeout(done, 100));
    assert.equal(agent.listening(), 0);
    assert.ok((latest.textContent ?? '').includes('Lunch'), String(latest.textContent));
  });
}
