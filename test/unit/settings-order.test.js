import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sectionOrder, waitingWords, backupLine } from '../../src/ui/screens/settings.js';

test('Settings: what a user reaches for most often first, Erase last; Updates before everything while something waits', () => {
  // Languages, the four settings of the screens and of what you speak, are their own section, after Shiori's (the user, 2026-10-28).
  const head = ['models', 'voice', 'notifications', 'backup', 'shiori', 'languages', 'photos', 'tools', 'plugins', 'storage'];
  const tail = ['about', 'diagnostics', 'developer', 'experimental', 'erase'];
  assert.deepEqual(sectionOrder({ waiting: false }), [...head, 'updates', ...tail]);
  assert.deepEqual(sectionOrder({ waiting: true }), ['updates', ...head, ...tail]);
});

test("Settings' Updates line says what waits", () => {
  assert.equal(waitingWords(false, []), null);
  assert.equal(waitingWords(true, []), 'A new version of annai is ready.');
  assert.equal(waitingWords(false, [{ id: 'Remote trace', name: 'Remote trace' }, { id: 'tide-pools', name: 'tide-pools' }]), 'Plugin updates are ready: Remote trace, tide-pools.');
  assert.equal(waitingWords(true, [{ id: 'Remote trace', name: 'Remote trace' }]), 'A new version of annai is ready. Plugin updates are ready: Remote trace.');
  assert.equal(waitingWords(false, [{ id: 'tides', name: 'Tides', url: 'https://tides.example/kit.zip' }]), 'Plugin updates are ready: Tides (tides.example/kit.zip).', 'one from an address by its name and that address');
});

test("Settings' Backups line names each kind of place backed up to automatically once, and only one that is set up and waits for nothing of theirs", () => {
  /** @param {string} name @param {Record<string, any>} [o] @returns {any} */
  const place = (name, o = {}) => ({ name, auto: 'changes', checked: 1, hold: null, ...o });
  const failed = { kind: 'error', message: 'x', at: 0, count: 1, retryAt: 1, needsYou: false };
  assert.equal(backupLine([place('WebDAV'), place('WebDAV'), place('GitHub', { hold: failed }), place('S3-compatible storage', { auto: 'off' })]), 'Backing up automatically to WebDAV, GitHub.');
  const idle = [place('WebDAV', { auto: 'off' }), place('GitHub', { checked: null }), place('GitLab', { hold: { kind: 'newer', remote: { id: 'b', at: 0 }, seen: true } }),
    place('S3-compatible storage', { hold: { kind: 'large', bytes: 9e7, at: 0 } }), place('Forgejo / Gitea', { hold: { ...failed, needsYou: true } })];
  for (const p of idle) assert.equal(backupLine([p]), 'Nothing is backed up automatically now. Open Automatic backups to see why.', p.name);
  assert.equal(backupLine([...idle, place('GitHub')]), 'Backing up automatically to GitHub.');
  assert.match(backupLine([]), /^No automatic backups yet\. Add a place/);
});
