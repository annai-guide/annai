import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { browserFetch } from '../fakes/browser-fetch.js';
import { differences, journey } from '../unit/gitlab-kit.js';

// A real GitLab. Opt-in, like the providers' live suite. Every request goes as a browser on annai's site sends it, preflight and all.
//
// 1. One project on any server, gitlab.com too: Save and test, two encrypted backups, a wiped phone that restores one. Make a private
//    project for it (each run leaves one backup there) and a token as annai's help says:
//      ANNAI_GITLAB_LIVE="https://gitlab.com/you/annai-live|token" npm run test:live
// 2. A server of its own to throw away, 19.6 or later (an administrator can make fine-grained tokens for others since then). The test makes
//    users, projects and tokens on it, asks everything test/fakes/gitlab.js answers by reading, and restores there too:
//      docker run -d --name annai-gitlab --memory=8g --shm-size=256m -p 127.0.0.1:13480:13480 \
//        -e GITLAB_OMNIBUS_CONFIG="external_url 'http://127.0.0.1:13480'" gitlab/gitlab-ce:latest
//    then, once it answers (some minutes), two tokens of root's with the api scope, one of them expired
//    (gitlab-rails runner; doc/user/profile/personal_access_tokens.md, "Create a personal access token programmatically"):
//      ANNAI_GITLAB_ADMIN="http://127.0.0.1:13480|token|expired token" npm run test:live
const LIVE = process.env.ANNAI_GITLAB_LIVE;
const ADMIN = process.env.ANNAI_GITLAB_ADMIN;
const page = browserFetch('https://annai.guide');

/** The permissions as the API names them ("read_job" is the documentation's example); on a wrong one GitLab's refusal says so. */
const RIGHTS = { noProject: 'read_project', noCreate: 'create_package', noRead: 'read_package', noDelete: 'delete_package' };

/** @param {string} project its address @param {string} token */
async function goesWhole(project, token) {
  const j = await journey({ project, token, fetch: page });
  assert.match(j.note, /^Works: annai can keep its backups in .*, a private project\.$/);
  assert.equal(j.listed.includes(j.second), true);
  assert.equal(j.listed.includes(j.first), false, 'the older backup is deleted');
  assert.equal(j.newer, j.second);
  assert.equal(j.restored, 'Bixby Bridge, 1932');
}

test('a real GitLab project: Save and test, two encrypted backups of which one is kept, and a wiped phone restores it', { skip: !LIVE && 'set ANNAI_GITLAB_LIVE to run', timeout: 300_000 }, async () => {
  const [project, token] = String(LIVE).split('|');
  await goesWhole(project, token);
});

test('a real GitLab server to throw away: it answers as the stand-in does, and a backup is restored with each kind of token', { skip: !ADMIN && 'set ANNAI_GITLAB_ADMIN to run', timeout: 600_000 }, async (t) => {
  const [origin, root, expired] = String(ADMIN).split('|');
  /** @param {string} method @param {string} path @param {any} [json] @returns {Promise<any>} */
  const api = async (method, path, json) => {
    const res = await fetch(`${origin}/api/v4${path}`, { method, headers: { 'private-token': root, 'content-type': 'application/json' }, ...(json ? { body: JSON.stringify(json) } : {}) });
    const text = await res.text();
    assert.ok(res.ok, `${method} ${path}: ${res.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  t.diagnostic(`GitLab ${JSON.stringify((await api('GET', '/version')).version)}`);
  const run = Date.now().toString(36);
  const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10);
  const user = (/** @type {string} */ name) => api('POST', '/users', { username: `${name}-${run}`, name, email: `${name}-${run}@example.com`, password: randomBytes(18).toString('base64url'), skip_confirmation: true });
  const [me, friend] = [await user('traveller'), await user('friend')];
  /** A project of the traveller's, changed once made. @param {string} name @param {string} [visibility] @param {any} [change] */
  const project = async (name, visibility = 'private', change = null) => {
    const p = await api('POST', `/projects/user/${me.id}`, { name, visibility });
    if (change) await api('PUT', `/projects/${p.id}`, change);
    return p;
  };
  const main = await project('annai-backup');
  const open = await project('open', 'private', { package_registry_access_level: 'public' });
  const older = await project('older');
  await api('POST', `/projects/${main.id}/members`, { user_id: friend.id, access_level: 30 });
  /** @param {any} who @param {string} name @param {any} scopes @returns {Promise<{ id: number, token: string }>} */
  const token = (who, name, scopes) => api('POST', `/users/${who.id}/personal_access_tokens`, { name, expires_at: inAWeek, ...scopes });
  const fine = (/** @type {string} */ name, /** @type {any} */ p, /** @type {string} */ without = '') => token(me, name, { granular_scopes: [{ access: 'selected_memberships', project_ids: [p.id], permissions: Object.values(RIGHTS).filter((r) => r !== without) }] });
  const gone = await token(me, 'revoked', { scopes: ['api'] });
  await api('DELETE', `/personal_access_tokens/${gone.id}`);
  const all = (await fine('all', main)).token;
  const tokens = {
    all, expired, revoked: gone.token, other: (await fine('other', open)).token, api: (await token(me, 'api', { scopes: ['api'] })).token, readApi: (await token(me, 'read', { scopes: ['read_api'] })).token, member: (await token(friend, 'member', { scopes: ['api'] })).token,
    ...Object.fromEntries(await Promise.all(Object.entries(RIGHTS).map(async ([k, r]) => [k, (await fine(k, main, r)).token]))),
  };
  const projects = {
    main: main.path_with_namespace, open: open.path_with_namespace, public: (await project('public', 'public')).path_with_namespace, internal: (await project('internal', 'internal')).path_with_namespace,
    off: (await project('off', 'private', { package_registry_access_level: 'disabled' })).path_with_namespace, was: (await project('was', 'private', { path: 'renamed' })).path_with_namespace,
  };
  const found = await differences({ origin, fetch: page, projects, tokens: /** @type {any} */ (tokens) });
  for (const line of found) t.diagnostic(`differs: ${line}`);
  await goesWhole(`${origin}/${projects.main}`, all);
  // What the help offers where a server has no fine-grained tokens.
  const forOlder = await api('POST', `/projects/${older.id}/access_tokens`, { name: 'annai', scopes: ['api'], access_level: 40, expires_at: inAWeek });
  await goesWhole(`${origin}/${older.path_with_namespace}`, forOlder.token);
  assert.deepEqual(found, [], 'GitLab answers otherwise than the stand-in: change test/fakes/gitlab.js, and what annai does with it');
});
