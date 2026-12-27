// What home, Settings and Backups say of the places backed up to, drawn on a stand-in page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { standInPage } from './page-kit.js';
import { memoryPlace, device, placeOn } from './backup-kit.js';

standInPage();
const { renderBackups } = await import('../../src/ui/screens/backups.js');
const { renderSettings } = await import('../../src/ui/screens/settings.js');
const { renderTrips } = await import('../../src/ui/screens/trips.js');

/** A phone with one place, set up and backed up to, and the context the screens are drawn with. */
async function phone() {
  const d = await device(memoryPlace());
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
