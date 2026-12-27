// What home, Settings and Backups say of the places backed up to, drawn on a stand-in page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage } from './page-kit.js';
import { TargetError } from '../../src/core/storage-types.js';
import { memoryPlace, device, placeOn } from './backup-kit.js';

standInPage();
const { renderBackups } = await import('../../src/ui/screens/backups.js');
const { renderSettings } = await import('../../src/ui/screens/settings.js');
const { renderTrips } = await import('../../src/ui/screens/trips.js');

/** A phone with one place, set up and backed up to, and the context the screens are drawn with. */
async function phone() {
  const shared = memoryPlace();
  const d = Object.assign(await device(shared), { shared });
  const id = await placeOn(d);
  await d.backups.check(id);
  await d.backups.backUp(id);
  const ctx = {
    store: d.store, ws: d.ws, registry: d.registry, backups: d.backups, plugins: null, live: null, agent: null, llm: null, version: 'test',
    updates: { waiting: false, plugins: async () => [] }, notices: { toast() {}, card() {} }, go() {}, render() {}, pluginsStarting: () => false,
  };
  /** The words of a screen's paragraphs and list rows. @param {any} screen */
  const lines = (screen) => screen.querySelectorAll('p, span').map((/** @type {any} */ p) => p.textContent);
  return {
    d, ctx,
    list: async () => lines(await renderBackups(ctx, { parts: ['backups'], params: {} })),
    settings: async () => lines(await renderSettings(ctx)),
    home: async () => lines(await renderTrips(ctx)),
    /** The place's plugin is switched off. */
    off: () => d.registry.removePlugin('memory-place'),
  };
}

test("a place whose plugin isn't running is said not to be backed up to, in Settings and in Backups' list, once installed plugins have started", async () => {
  const p = await phone();
  const running = 'Backing up automatically to Memory.';
  const not = "The plugin for memory isn't running, so annai can't back up here.";
  assert.ok((await p.settings()).includes(running));
  p.off();
  p.ctx.pluginsStarting = () => true;
  const early = await p.settings();
  assert.deepEqual(early.filter((/** @type {string} */ x) => /backed up automatically|Backing up/.test(x)), [], 'nothing is said of it while plugins start');
  assert.ok(!(await p.list()).some((/** @type {string} */ x) => x.includes("isn't running")));
  p.ctx.pluginsStarting = () => false;
  assert.ok((await p.settings()).includes('Nothing is backed up automatically now. Open Automatic backups to see why.'));
  assert.ok((await p.list()).some((/** @type {string} */ x) => x.toLowerCase() === not.toLowerCase()), (await p.list()).join(' | '));
});

test("where the phone refuses to read the places, home opens without its backup line, not with one that says there is no backup", async (t) => {
  const p = await phone();
  t.mock.timers.enable({ apis: ['setTimeout'] }); // home draws itself again as time passes: not here
  assert.ok((await p.home()).some((/** @type {string} */ x) => /^Last backup/.test(x)));
  p.ctx.backups = { ...p.ctx.backups, list: async () => { throw new Error('refused'); } };
  assert.deepEqual((await p.home()).filter((/** @type {string} */ x) => /backup/i.test(x)), []);
});

test("a place's own screen says its plugin isn't running only once installed plugins have started, and then never that annai tries again later", async () => {
  const p = await phone();
  const { renderBackups: render } = await import('../../src/ui/screens/backups.js');
  const [place] = await p.d.backups.list();
  // A passing failure stands, then the plugin is switched off.
  p.d.shared.failNext(Object.assign(new TargetError('other', 'It broke.'), { said: { code: 'cut', where: 'memory.example' } })); // words that end "annai tries again later"
  await assert.rejects(p.d.backups.backUp(place.id));
  const other = await placeOn(p.d);
  p.off();
  /** @type {any} */
  let drawn;
  const read = () => drawn.querySelectorAll('p, span').map((/** @type {any} */ x) => x.textContent);
  const screen = async () => {
    drawn = await render(p.ctx, { parts: ['backups', 'place'], params: { id: place.id } });
    return read();
  };
  p.ctx.pluginsStarting = () => true;
  const early = await screen();
  assert.ok(early.includes('Getting it ready…'), early.join(' | '));
  assert.ok(!early.some((/** @type {string} */ x) => x.includes("isn't running")));
  assert.ok(early.some((/** @type {string} */ x) => /annai tries again later/.test(x)), 'its kind may be running in a moment');
  p.ctx.pluginsStarting = () => false;
  const later = await screen();
  assert.ok(later.some((/** @type {string} */ x) => x.includes("isn't running")));
  assert.ok(later.some((/** @type {string} */ x) => x.startsWith('Last backup')), later.join(' | '));
  assert.ok(!later.some((/** @type {string} */ x) => /again later|Getting it ready/.test(x)), later.join(' | '));
  // What happens at another place draws this one's line anew: the same words.
  await p.d.backups.remove(other);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.ok(!read().some((/** @type {string} */ x) => /again later/.test(x)), read().join(' | '));
});
