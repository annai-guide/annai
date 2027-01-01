import { expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import { gunzipSync } from 'node:zlib';
import { readFile, readdir, stat } from 'node:fs/promises';
import { ZipWriter } from '../../src/core/zip.js';
import { deferred, resultFor } from '../fakes/anthropic-rules.js';
import { openRouterFiles } from '../fakes/openrouter-files.js';

/**
 * Changes a Trace screen filter and waits until the list has redrawn for it (the list is aria-busy while it reloads),
 * so what a test reads next is the new list, not the one before the change.
 * @param {import('@playwright/test').Page} page
 * @param {{ kind?: string, type?: string }} filters
 */
export async function filterTrace(page, { kind, type }) {
  if (type !== undefined) await page.getByLabel('Type contains').fill(type);
  if (kind !== undefined) await page.getByLabel('Kind').selectOption(kind);
  await expect(page.locator('ol.trace')).toHaveAttribute('aria-busy', 'false');
}

/**
 * Starts a dev server of the test's own, so a test can take the network away for real by stopping it.
 * (Playwright's offline mode in WebKit also blocks requests the service worker answers itself.)
 * @param {number} port
 */
export async function startServer(port) {
  const script = fileURLToPath(new URL('../../scripts/serve.mjs', import.meta.url));
  const child = spawn(process.execPath, [script, '--port', String(port)], { stdio: ['ignore', 'ignore', 'inherit'] });
  const origin = `http://127.0.0.1:${port}`;
  const stop = () => child.exitCode !== null || child.signalCode !== null
    ? Promise.resolve()
    : new Promise((resolve) => { child.once('exit', resolve); child.kill(); });
  try {
    await expect.poll(async () => { try { return (await fetch(`${origin}/_headers`)).ok; } catch { return false; } }).toBe(true);
  } catch (e) {
    await stop();
    throw e;
  }
  return { origin, stop };
}

/** Collects console errors and uncaught page errors. @param {import('@playwright/test').Page} page */
export function watchConsole(page) {
  /** @type {string[]} */
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  return errors;
}

/**
 * How long a test waits for annai's first screen. Playwright's 10 s (playwright.config.js) is right for one step on a
 * drawn screen, but the first draw parses the whole app: on 2026-11-09, with other test jobs on the host, Chromium sat on
 * "Opening annai…" past 10 s in 192 of 209 failures of a full run, and the same tests passed alone in 18 s for 8.
 * 30 s is the wait waitForServiceWorker already gives the same start.
 */
export const FIRST_DRAW = { timeout: 30_000 };

/**
 * Opens annai and waits for the first screen. Exports always download in tests (no share sheet).
 * It opens Trips by its address, not annai's plain start, where a fresh device is welcomed first
 * (welcome.spec.js tests that).
 * @param {import('@playwright/test').Page} page @param {string} [hash]
 */
export async function openApp(page, hash = '#/trips') {
  await page.addInitScript(() => { try { localStorage.setItem('annai.forceDownload', '1'); } catch { /* storage blocked */ } });
  await page.goto('/' + hash);
  await expect(page.locator('main.view > *')).toBeVisible(FIRST_DRAW);
}

/**
 * After Erase, annai starts as on a new device: the welcome, at the plain start. Goes on to Trips by its address.
 * @param {import('@playwright/test').Page} page
 */
export async function pastWelcome(page) {
  await expect(page.getByRole('heading', { level: 1, name: 'Welcome to annai' })).toBeVisible();
  await goHome(page);
}

/**
 * Home (Trips), by its address, where the top bar's Trips tab went (timeline stage 8 took the bar away; home keeps its address).
 * @param {import('@playwright/test').Page} page
 */
export async function goHome(page) {
  await goToHash(page, '#/trips');
  await expect(page.getByRole('heading', { level: 1, name: 'Trips', exact: true })).toBeVisible();
}

/**
 * The conversation is on screen: waits for its head (←, its name, which is its level-1 heading, and its ⋯) and returns it.
 * @param {import('@playwright/test').Page} page
 */
export async function atConversation(page) {
  const head = page.locator('main .talk-head');
  await expect(head).toBeVisible();
  return head;
}

/**
 * The open conversation, by "#/talk", which the shell replaces with its own address (home with none open): one new entry, as the top
 * bar's Conversation tab made before timeline stage 8. Returns its head (atConversation). On the conversation itself it adds an entry and redraws it.
 * @param {import('@playwright/test').Page} page
 */
export async function openTalk(page) {
  await goToHash(page, '#/talk');
  return atConversation(page);
}

/**
 * The open conversation's Itinerary, by "#/plan", which the shell replaces with its own address, where the top bar's Itinerary tab went.
 * @param {import('@playwright/test').Page} page
 */
export async function openItinerary(page) {
  await goToHash(page, '#/plan');
  await expect(page.getByRole('heading', { level: 1, name: 'Itinerary', exact: true })).toBeVisible();
}

/**
 * The quiet "Saved" by a setting that saves as it changes (spec §16.1). Saves run one after another,
 * so once a setting's says Saved, every change before it is written too.
 * @param {import('@playwright/test').Locator} control
 */
export function savedBy(control) {
  return control.locator('xpath=ancestor::*[contains(concat(" ", @class, " "), " saving ")][1]').getByRole('status');
}

/**
 * Commits a field (leaving it) and waits for its "Saved". A "Saved" from an earlier save stays up 4 s, and WebKit may send the change a
 * moment after blur() returns, so reading the note's text can mistake that one for this save's (the next step then ran before the save,
 * and read what was there before it). It counts the times the note becomes "Saved" and waits for one more. The note is found again
 * after the blur, each time: if the screen is drawn again meanwhile the new note counts from nothing, and "Saved" on it is this save's.
 * @param {import('@playwright/test').Locator} control
 */
export async function leaveSaved(control) {
  const note = savedBy(control);
  // Counts the times the element says Saved. phase 'mark' (before the blur) notes how many so far; 'wait' (after) says whether it has said
  // Saved since: an element met for the first time then is a new note, counted from nothing, and this save's if it says Saved.
  const watch = (/** @type {any} */ el, /** @type {string} */ phase) => {
    if (el.savesSeen === undefined) {
      el.savesSeen = 0;
      new MutationObserver(() => { if (el.textContent === 'Saved') el.savesSeen += 1; }).observe(el, { childList: true, characterData: true, subtree: true });
    }
    if (phase === 'mark') {
      el.savesMarked = el.savesSeen;
      return true;
    }
    return el.savesSeen > (el.savesMarked ?? 0) || (el.savesMarked === undefined && el.textContent === 'Saved');
  };
  await note.evaluate(watch, 'mark', { timeout: 10_000 });
  await control.blur();
  await expect.poll(() => note.evaluate(watch, 'wait'), { timeout: 10_000, message: 'the field says Saved' }).toBe(true);
}

/** @param {import('@playwright/test').Page} page */
export async function waitForServiceWorker(page) {
  await page.waitForFunction(() => navigator.serviceWorker?.controller != null, null, { timeout: 30_000 });
}

/** Builds the file, then saves it with a separate tap (the iOS share sheet needs a fresh tap). @param {import('@playwright/test').Page} page */
export async function buildAndSave(page) {
  const save = page.getByRole('button', { name: 'Save file' });
  await expect(save).toBeHidden();
  await page.getByRole('button', { name: 'Build file' }).click();
  await expect(save).toBeVisible({ timeout: 60_000 });
  const downloading = page.waitForEvent('download');
  await save.click();
  const download = await downloading;
  return /** @type {string} */ (await download.path());
}

/**
 * A stand-in model server on its own port, for tests that need real CORS (WebKit can't route
 * requests from a page a service worker controls). A route is a reply, or a list of replies served
 * in turn (the last repeats); a reply may wait delayMs, and may wait for a promise (until) the test settles when its state is reached. bodies(path) gives what was posted: parsed JSON, or the bytes.
 * An empty request (no model: {}, or only an output limit), as Custom provider sends to look for what a server
 * offers, is refused with 400 on a route it has, as a real server refuses it, and is neither served a reply nor kept
 * among the bodies. A request to an Anthropic Messages route that the real API refuses (a server tool left beside a client tool, with anything but
 * tool results after it) is kept among the bodies and answered 400, as the real API answers it.
 * A gzipped request (annai's at the addresses it knows read one: src/core/llm/call.js READS_GZIP) is read unpacked; requests has each request's headers,
 * preflights too.
 * A reply may be a function of the request's body, for a reply that names what annai chose (a stored file's path, a trip's id).
 * @param {Record<string, Reply | Reply[]>} routes
 * @typedef {{ status: number, type: string, body: string | Buffer, delayMs?: number, until?: Promise<unknown> } | ((body: any) => { status: number, type: string, body: string | Buffer, delayMs?: number, until?: Promise<unknown> })} Reply
 */
export async function startModelServer(routes) {
  /** @type {Map<any, number>} */
  const served = new Map();
  /** @type {Map<string, any[]>} */
  const received = new Map();
  /** @type {{ method: string, path: string, headers: http.IncomingHttpHeaders }[]} */
  const requests = [];
  const server = http.createServer((req, res) => {
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': String(req.headers['access-control-request-headers'] ?? 'content-type'),
    };
    /** @type {Buffer[]} */
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname;
      requests.push({ method: String(req.method), path, headers: req.headers });
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors).end();
        return;
      }
      const route = routes[path];
      if (req.method === 'POST') {
        const sent = Buffer.concat(chunks);
        const raw = req.headers['content-encoding'] === 'gzip' ? gunzipSync(sent) : sent;
        /** @type {any} */
        let body = raw;
        try {
          body = JSON.parse(raw.toString('utf8') || 'null');
        } catch {
          // not JSON (a multipart upload): kept as bytes
        }
        if (route && body && typeof body === 'object' && !Array.isArray(body) && !(body instanceof Buffer) && !('model' in body)) {
          res.writeHead(400, { ...cors, 'content-type': 'application/json' }).end('{"error":{"type":"invalid_request_error","message":"model: Field required"}}');
          return;
        }
        received.set(path, [...(received.get(path) ?? []), body]);
        // An Anthropic Messages request the real API refuses (a server tool left beside a client tool, with anything but tool results after
        // it) is kept as it was sent and answered 400, as the real API answers it: a regression shows as a reply Shiori never got.
        const no = route && path.endsWith('/v1/messages') ? deferred(body).no : null;
        if (no) {
          res.writeHead(400, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: no } }));
          return;
        }
      }
      const n = served.get(route) ?? 0;
      served.set(route, n + 1);
      const step = Array.isArray(route) ? route[Math.min(n, route.length - 1)] : route;
      // A reply made from the request (a path or an id annai chose that the stand-in must name back).
      const r = typeof step === 'function' ? step(received.get(path)?.at(-1)) : step;
      if (!r) {
        res.writeHead(404, cors).end('not found');
        return;
      }
      void Promise.resolve(r.until).then(() => setTimeout(() => {
        if (!res.destroyed) res.writeHead(r.status, { ...cors, 'content-type': r.type }).end(r.body);
      }, r.delayMs ?? 0));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    origin: `http://127.0.0.1:${port}`,
    /** @param {string} path */
    bodies: (path) => received.get(path) ?? [],
    requests,
    stop: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve(undefined)); }),
  };
}

/**
 * A stand-in for OpenRouter's Files API on a server of its own, in the shapes test/fakes/openrouter-files.js speaks: the OpenRouter
 * provider's address is set to `${origin}/api/v1` in the test, so both browsers reach it (WebKit can't have page.route stand in for a page's
 * requests while a service worker controls it) and nothing reaches the real openrouter.ai. Lists and deletions only.
 * held: the files it has, which a test may add to; requests: what reached it, with the headers.
 * @param {{ filename: string, created_at: string | number }[]} [files]
 */
export async function startOpenRouterFiles(files = []) {
  const or = openRouterFiles({ files });
  const server = http.createServer(async (req, res) => {
    const cors = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
      'access-control-allow-headers': String(req.headers['access-control-request-headers'] ?? 'content-type'),
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors).end();
      return;
    }
    const r = await or.fetch(`http://openrouter.test${req.url}`, { method: req.method, headers: /** @type {Record<string, string>} */ (req.headers) });
    res.writeHead(r.status, { ...cors, 'content-type': 'application/json' }).end(await r.text());
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    origin: `http://127.0.0.1:${port}`,
    held: or.held,
    /** annai's files it holds, by name. */
    names: () => or.held.map((f) => f.filename).sort(),
    requests: or.requests,
    stop: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve(undefined)); }),
  };
}

/**
 * Models with no provider draws the one-tap start once its plugin has come in the background (milestone 4),
 * which moves what is below it: this waits until it has, so nothing moves under a tap.
 * @param {import('@playwright/test').Page} page
 */
export async function startSettled(page) {
  await expect(page.getByRole('heading', { level: 1, name: 'Models' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Getting the sign-in ready…' })).toHaveCount(0, { timeout: 30_000 });
}

/**
 * From the Models screen: Add a provider opens the catalog on model providers; the provider is found by its
 * name and Add (or Add another, once one is set up) is tapped, its plugin installed with what it needs.
 * @param {import('@playwright/test').Page} page @param {string} provider its name in the catalog
 */
export async function tapAdd(page, provider) {
  await startSettled(page);
  await page.getByRole('link', { name: 'Add a provider', exact: true }).click();
  await page.getByLabel('Search the catalog').fill(provider);
  const escaped = provider.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  await page.getByRole('button', { name: new RegExp(`^Add (another )?${escaped}$`) }).click();
}

/**
 * From the Models screen: the provider is added (tapAdd), by hand where its plugin has an Add flow of its own
 * (OpenRouter's sign-in, Custom provider's look: milestone 5); then its page.
 * @param {import('@playwright/test').Page} page @param {string} provider its name in the catalog
 * @param {string} [heading] its page's title, when it isn't the provider's name
 */
export async function pickProvider(page, provider, heading = provider) {
  await tapAdd(page, provider);
  const byHand = page.getByRole('button', { name: 'Add by hand' });
  await expect(byHand.or(page.getByRole('button', { name: 'Remove provider' }))).toBeVisible({ timeout: 30_000 });
  if (await byHand.isVisible()) await byHand.click();
  await expect(page.getByRole('button', { name: 'Remove provider' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
}

/**
 * From the Models screen: Custom provider looks at an address (with its key) and is added with what it found,
 * at no cost; then its page, named by the address's host. @param {import('@playwright/test').Page} page
 * @param {{ url: string, key?: string }} o
 */
export async function lookAndAdd(page, { url, key }) {
  await tapAdd(page, 'Custom provider');
  await page.getByLabel('Address', { exact: true }).fill(url);
  if (key) await page.getByLabel('API key (optional)').fill(key);
  await page.getByRole('button', { name: 'Look for what it offers' }).click();
  await page.getByRole('button', { name: 'Add with these' }).click({ timeout: 30_000 });
  await expect(page.getByRole('heading', { level: 1, name: new URL(url).host })).toBeVisible({ timeout: 30_000 });
}

/**
 * From the Models screen: adds a provider (installing its plugin and what it needs), names it, gives
 * its address and key, switches on one ability, adds one model by id to it, and comes back. ability:
 * the ability's name, such as "Anthropic Messages" for Custom provider; a provider's only chat ability is "Chat".
 * Custom provider looks at the address and is added with what it found (lookAndAdd), unless look is false: an
 * address with nothing there, added by hand.
 * @param {import('@playwright/test').Page} page @param {string} provider its name in the catalog
 * @param {{ ability?: string, name: string, url: string, key: string, model: string, look?: boolean }} o
 */
export async function addProvider(page, provider, { ability = 'Chat', name, url, key, model, look = true }) {
  if (provider === 'Custom provider' && look) {
    // Its address and key were saved by Add with these: only the name, which saves as it changes.
    await lookAndAdd(page, { url, key });
    await page.getByLabel('Name', { exact: true }).fill(name);
    await leaveSaved(page.getByLabel('Name', { exact: true }));
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
  } else {
    await pickProvider(page, provider);
    await page.getByLabel('Name', { exact: true }).fill(name);
    await page.getByLabel('Address', { exact: true }).fill(url);
    await page.getByLabel('API key').fill(key);
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
    // Saving draws the screen again: wait for the new one (its key field says a key is saved), or what is typed next is lost.
    await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', /^saved/);
  }
  const panel = page.getByRole('region', { name: ability, exact: true });
  const use = panel.getByLabel(`Use ${ability}`);
  if (!(await use.isChecked())) {
    await use.check();
    await expect(savedBy(use)).toHaveText('Saved', { timeout: 30_000 }); // its protocol plugin, installed first
  }
  await panel.getByLabel('Add a model by id').fill(model);
  await panel.getByRole('button', { name: 'Add model' }).click();
  await expect(page.getByRole('link', { name: new RegExp(`^${model}`) })).toBeVisible();
  await page.getByRole('link', { name: 'Models', exact: true }).click();
}

/**
 * Shiori's bar is on a trip's screens only (the user, 2026-11-29: "shiori bottom bar shall only be visible in a trip?"): goes to the open conversation, runs
 * `check` there, and goes back to the address the page was at.
 * @param {import('@playwright/test').Page} page @param {() => Promise<unknown>} check
 */
export async function onTrip(page, check) {
  const was = await page.evaluate(() => location.hash);
  await openTalk(page);
  await expect(page.locator('nav.dock')).toBeVisible(); // a check of what the bar shows or holds means nothing with the bar drawn nowhere
  await check();
  await goToHash(page, was);
}

/**
 * Goes to a screen of the app by its hash, in the page, as a tap on a link does; the next action waits for what it needs on that screen.
 * Not page.goto, which for an address that differs from the page's only by its hash waits on the browser's navigation events:
 * in WebKit it timed out at 90 s on the Add screen, twice (providers.spec.js, 2026-10-23; not reproduced on a slow container).
 * @param {import('@playwright/test').Page} page @param {string} hash
 */
export async function goToHash(page, hash) {
  await page.evaluate((h) => { location.hash = h; }, hash);
}

/**
 * Installing from a file starts at the Add screen: picks the file there, and the install screen opens.
 * @param {import('@playwright/test').Page} page @param {{ name: string, mimeType: string, buffer: Buffer }} file
 */
export async function pickFile(page, file) {
  await goToHash(page, '#/add');
  await page.getByLabel('Install from a file').setInputFiles(file);
}

/** Installing from an address starts at the Add screen: Get it, and the install screen opens. @param {import('@playwright/test').Page} page @param {string} url */
export async function pickAddress(page, url) {
  await goToHash(page, '#/add');
  await page.getByLabel('Address of a plugin or skill').fill(url);
  await page.getByRole('button', { name: 'Get it' }).click();
}

/**
 * An Anthropic Messages SSE reply that calls tools, with optional text first. server: server tool calls (a web search, say) the reply makes
 * beside them, which the API leaves unanswered for the next request; answered: the server tool calls of the request this one answers
 * (deferred(body).run), whose results the reply begins with, as the real API's does.
 * @param {{ name: string, input: any }[]} calls @param {string} [text]
 * @param {{ server?: { id: string, name: string, input: any }[], answered?: any[] }} [o]
 */
export function anthropicToolReply(calls, text = '', { server = [], answered = [] } = {}) {
  const ev = (/** @type {string} */ type, /** @type {any} */ data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  let out = ev('message_start', { message: { id: 'msg_e2e', type: 'message', role: 'assistant', usage: { input_tokens: 400, output_tokens: 1 } } });
  let i = 0;
  for (const b of answered) {
    out += ev('content_block_start', { index: i, content_block: resultFor(b) });
    out += ev('content_block_stop', { index: i++ });
  }
  if (text) {
    out += ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
    out += ev('content_block_delta', { index: i, delta: { type: 'text_delta', text } });
    out += ev('content_block_stop', { index: i++ });
  }
  for (const c of server) {
    out += ev('content_block_start', { index: i, content_block: { type: 'server_tool_use', id: c.id, name: c.name, input: {} } });
    out += ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } });
    out += ev('content_block_stop', { index: i++ });
  }
  for (const [n, c] of calls.entries()) {
    out += ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: `toolu_e2e_${n}_${Math.random().toString(36).slice(2, 8)}`, name: c.name, input: {} } });
    out += ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(c.input) } });
    out += ev('content_block_stop', { index: i++ });
  }
  out += ev('message_delta', { delta: { stop_reason: calls.length ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 20 } });
  return out + ev('message_stop', {});
}

/**
 * An OpenAI Responses SSE reply: an encrypted reasoning item if given, text if given, then function calls.
 * @param {{ text?: string, calls?: { name: string, input: any }[], reasoning?: { id: string, summary: string, encrypted: string } }} r
 */
export function responsesReply({ text = '', calls = [], reasoning } = {}) {
  const ev = (/** @type {string} */ type, /** @type {any} */ data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  let out = ev('response.created', { response: { id: 'resp_e2e', status: 'in_progress', output: [] } });
  let i = 0;
  if (reasoning) {
    out += ev('response.output_item.added', { output_index: i, item: { id: reasoning.id, type: 'reasoning', summary: [] } });
    out += ev('response.reasoning_summary_text.delta', { item_id: reasoning.id, output_index: i, summary_index: 0, delta: reasoning.summary });
    const item = { id: reasoning.id, type: 'reasoning', status: 'completed', summary: [{ type: 'summary_text', text: reasoning.summary }], encrypted_content: reasoning.encrypted };
    out += ev('response.output_item.done', { output_index: i++, item });
  }
  if (text) {
    const id = `msg_e2e_${i}`;
    out += ev('response.output_item.added', { output_index: i, item: { id, type: 'message', role: 'assistant', status: 'in_progress', content: [] } });
    out += ev('response.output_text.delta', { item_id: id, output_index: i, content_index: 0, delta: text });
    out += ev('response.output_item.done', { output_index: i++, item: { id, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] } });
  }
  for (const [n, c] of calls.entries()) {
    const args = JSON.stringify(c.input);
    const item = { id: `fc_e2e_${n}`, type: 'function_call', call_id: `call_e2e_${n}_${Math.random().toString(36).slice(2, 8)}`, name: c.name, arguments: args };
    out += ev('response.output_item.added', { output_index: i, item: { ...item, status: 'in_progress', arguments: '' } });
    out += ev('response.function_call_arguments.delta', { item_id: item.id, output_index: i, delta: args });
    out += ev('response.output_item.done', { output_index: i++, item: { ...item, status: 'completed' } });
  }
  const usage = { input_tokens: 400, input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 }, output_tokens: 20, output_tokens_details: { reasoning_tokens: 0 } };
  return out + ev('response.completed', { response: { id: 'resp_e2e', status: 'completed', output: [], usage } });
}

/**
 * A fake microphone fed from WAV files (spec §18). Each time annai opens the microphone it hears
 * the next clip (the last one repeats), 0.4 s after opening, then silence. getUserMedia gives a
 * stream played by Web Audio, which works the same in Chromium and WebKit. window.__micOpens
 * counts the openings, window.__micStops the tracks annai stopped. loopback: the phone's speaker heard by its microphone; whatever the page plays (anything
 * connected to an AudioContext's destination) goes into the microphone too, as loud as it was played.
 * One AudioContext feeds every opening, started at the page's first click. WebKit starts a new one only while the page captures or within 5 s of
 * a click, and a phone's microphone needs neither: a context made at each opening never started past that, and getUserMedia never answered.
 * @param {import('@playwright/test').Page} page @param {string[]} clips paths of WAV files @param {{ loopback?: boolean }} [o]
 */
export async function fakeMicrophone(page, clips, { loopback = false } = {}) {
  const data = await Promise.all(clips.map(async (p) => (await readFile(p)).toString('base64')));
  await page.addInitScript(([wavs, loop]) => {
    const w = /** @type {any} */ (window);
    w.__micOpens = 0;
    w.__micStops = 0;
    if (typeof MediaDevices === 'undefined') return;
    /** What each of the page's AudioContexts plays, as a stream, and the microphones that hear it. @type {MediaStream[]} */
    const played = [];
    /** @type {((s: MediaStream) => void)[]} */
    const ears = [];
    const connect = AudioNode.prototype.connect;
    if (loop) {
      /** @this {AudioNode} @param {any} dest @param {...any} rest */
      AudioNode.prototype.connect = /** @type {any} */ (function (dest, ...rest) {
        const r = /** @type {any} */ (connect).call(this, dest, ...rest);
        if (dest instanceof AudioDestinationNode) {
          const c = /** @type {any} */ (this.context);
          if (!c.__loop) {
            c.__loop = c.createMediaStreamDestination();
            played.push(c.__loop.stream);
            for (const ear of ears) ear(c.__loop.stream);
          }
          /** @type {any} */ (connect).call(this, c.__loop);
        }
        return r;
      });
    }
    /** The tracks given out, held here: WebKit lets go of a track's object that nothing holds and makes a new one at the next getTracks(), without the stop that counts (5 of 24 runs, 2026-12-27). @type {MediaStreamTrack[]} */
    const given = [];
    /** @type {AudioContext | undefined} */
    let shared;
    const audio = () => (shared ??= new AudioContext());
    addEventListener('click', () => { audio().resume().catch(() => {}); }, true);
    // On the prototype: WebKit drops a method set on navigator.mediaDevices this early.
    MediaDevices.prototype.getUserMedia = async () => {
      const b64 = wavs[Math.min(w.__micOpens, wavs.length - 1)];
      w.__micOpens++;
      const ctx = audio();
      await ctx.resume().catch(() => {});
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const source = ctx.createBufferSource();
      source.buffer = await ctx.decodeAudioData(bytes.buffer);
      const out = ctx.createMediaStreamDestination();
      // A faint hiss under everything, as a real microphone has: the detector learns its floor from the first frames with sound in them,
      // and a floor learned from the first frame of speech (the digital silence before it having gone unheard, as it does on a slow
      // machine) hears no speech in the speech.
      const hiss = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const noise = hiss.getChannelData(0);
      for (let i = 0; i < noise.length; i++) noise[i] = (Math.random() * 2 - 1) * 0.0005;
      const rustle = ctx.createBufferSource();
      rustle.buffer = hiss;
      rustle.loop = true;
      rustle.connect(out);
      rustle.start();
      source.connect(out);
      source.start(ctx.currentTime + 0.4);
      if (loop) {
        const ear = (/** @type {MediaStream} */ s) => { /** @type {any} */ (connect).call(ctx.createMediaStreamSource(s), out); };
        played.forEach(ear);
        ears.push(ear);
      }
      for (const t of out.stream.getTracks()) {
        const stop = t.stop.bind(t);
        t.stop = () => { w.__micStops++; stop(); rustle.stop(); source.stop(); };
        given.push(t);
      }
      return out.stream;
    };
  }, /** @type {[string[], boolean]} */ ([data, loopback]));
}

/**
 * Starts a trip and returns its id, from any screen: made as annai makes one (createTrip), through a second connection to the page's store as
 * happeningTrip makes its trip, then opened at its Details, as Start a trip did (timeline stage 8 took the form away). With dates it is a card on
 * the timeline; without, a conversation's row (timeline stage 4). The page's own Workspace hears nothing of the writes; live mode reads the
 * trips again when the trip opens at its Details, so it knows this one from then on.
 * @param {import('@playwright/test').Page} page @param {string} title @param {{ start: string, end: string }} [dates] yyyy-mm-dd
 */
export async function startTrip(page, title, dates) {
  const id = await page.evaluate(async ({ title, dates }) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { Workspace } = await load('/src/core/workspace.js');
    const { createTrip } = await load('/src/core/scopes.js');
    const store = await createIdbStore();
    try {
      return /** @type {string} */ (await createTrip(new Workspace(store), { title, start: dates?.start, end: dates?.end }));
    } finally {
      store.close();
    }
  }, { title, dates });
  await goToHash(page, `#/trip/${encodeURIComponent(id)}`);
  // FIRST_DRAW: it may follow a page.goto at once, where the first draw parses the whole app.
  await expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible(FIRST_DRAW);
  return id;
}

/**
 * A trip dated today, made as the app makes one, so its record carries the dates; live mode reads it as the page loads again.
 * @param {import('@playwright/test').Page} page @param {string} title @returns {Promise<string>} its id
 */
export async function happeningTrip(page, title) {
  const id = await page.evaluate(async (title) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { Workspace } = await load('/src/core/workspace.js');
    const { createTrip } = await load('/src/core/scopes.js');
    const { dayIn, deviceZone } = await load('/src/core/time.js');
    const store = await createIdbStore();
    const today = dayIn(Date.now(), deviceZone());
    const made = await createTrip(new Workspace(store), { title, start: today, end: today });
    store.close();
    return made;
  }, title);
  await page.reload();
  return id;
}

/**
 * From now on no conversation opens, as when the store fails: the page's own class, as modules are shared. What it returns reads how many opens were
 * tried since, for a test that counts them. @param {import('@playwright/test').Page} page @returns {Promise<() => Promise<number>>}
 */
export async function breakOpen(page) {
  await page.evaluate(async () => {
    const { Halves } = await import(/** @type {string} */ ('/src/core/agent/halves.js'));
    const w = /** @type {any} */ (window);
    w.opensTried = 0;
    Halves.prototype.open = () => {
      w.opensTried++;
      return Promise.reject(new Error('The store failed.'));
    };
  });
  return () => page.evaluate(() => /** @type {number} */ (/** @type {any} */ (window).opensTried));
}

/**
 * Presses the sign's Stop. It opens nothing (the user's pick of 2026-11-30: "it stops her without opening the microphone"): afterwards the sign is gone, and the
 * dock is not listening. @param {import('@playwright/test').Page} page
 */
export async function pressStop(page) {
  const opens = await page.evaluate(() => /** @type {any} */ (window).__micOpens); // the fake microphone's count, where the test installed one
  await page.getByRole('button', { name: 'Stop Shiori' }).click();
  await expect(page.getByRole('button', { name: 'Stop Shiori' })).toBeHidden();
  await expect(page.locator('.talk-label')).not.toHaveText(/^(Listening|Hearing you)/);
  // Not at one instant only: a microphone that a tap had begun to open would come up soon after the Stop (the stand-in's own open, and its first clip 0.4 s after it: fakeMicrophone),
  // so look again after 600 ms, and with the fake microphone, count its openings.
  await page.waitForTimeout(600);
  await expect(page.locator('.talk-label')).not.toHaveText(/^(Listening|Hearing you)/);
  if (typeof opens === 'number') expect(await page.evaluate(() => /** @type {any} */ (window).__micOpens)).toBe(opens);
}

/** Keeps the page's agent as window.agent from the next open on, to say what only a microphone could. @param {import('@playwright/test').Page} page */
export async function catchAgent(page) {
  await page.evaluate(async () => {
    const { Halves } = await import(/** @type {string} */ ('/src/core/agent/halves.js'));
    const open = Halves.prototype.open;
    Halves.prototype.open = function (/** @type {any[]} */ ...a) {
      /** @type {any} */ (window).agent = this;
      return open.apply(this, a);
    };
  });
}

/**
 * What the user said in a trip's log, as the page's store has it. @param {import('@playwright/test').Page} page @param {string} trip
 * @returns {Promise<string[]>}
 */
export function userLines(page, trip) {
  return page.evaluate(async (trip) => {
    const { createIdbStore } = await import(/** @type {string} */ ('/src/core/store-idb.js'));
    const store = await createIdbStore();
    const lines = await store.tx(['events'], 'readonly', (/** @type {any} */ t) => t.listEvents(trip, { types: ['msg.user'] }));
    store.close();
    return lines.map((/** @type {any} */ e) => String(e.data?.text ?? ''));
  }, trip);
}

/**
 * Writes trip records through annai's own modules in the page, with no format check (so a broken
 * file can be written too); patches merge into existing JSON; delete lists paths. author: who wrote them (the user's by default).
 * @param {import('@playwright/test').Page} page @param {string} trip
 * @param {{ write?: Record<string, any>, text?: Record<string, string>, patch?: Record<string, any>, delete?: string[], author?: string }} c
 */
export async function writeRecords(page, trip, c) {
  await page.evaluate(async ({ trip, c }) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { Workspace } = await load('/src/core/workspace.js');
    const store = await createIdbStore();
    const ws = new Workspace(store);
    const author = c.author ?? 'user';
    for (const [path, value] of Object.entries(c.write ?? {})) await ws.write(trip, path, value, { author });
    for (const [path, value] of Object.entries(c.text ?? {})) await ws.write(trip, path, value, { author, type: 'text/plain' });
    for (const [path, value] of Object.entries(c.patch ?? {})) await ws.patch(trip, path, value, { author });
    for (const path of c.delete ?? []) await ws.delete(trip, path, { author });
    store.close();
  }, { trip, c });
}

/** Appends an entry to a scope's log through annai's own modules in the page. @param {import('@playwright/test').Page} page @param {string} scope @param {{ type: string, data: any }} ev */
export async function writeEvent(page, scope, ev) {
  await page.evaluate(async ({ scope, ev }) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { logEvent } = await load('/src/core/events.js');
    const store = await createIdbStore();
    await logEvent(store, scope, { type: ev.type, actor: 'system', data: ev.data });
    store.close();
  }, { scope, ev });
}

/**
 * Every file of a package under test/fixtures/extensions/<dir>/, by its path inside the package.
 * @param {string} dir @returns {Promise<Record<string, Buffer>>}
 */
export async function fixtureFiles(dir) {
  const root = new URL(`../fixtures/extensions/${dir}/`, import.meta.url);
  /** @type {Record<string, Buffer>} */
  const out = {};
  for (const name of await readdir(root, { recursive: true })) {
    const url = new URL(name, root);
    if ((await stat(url)).isFile()) out[name.split('\\').join('/')] = await readFile(url);
  }
  return out;
}

/** A zip of a package's files, inside one top folder when top is given. @param {Record<string, Buffer>} files @param {string} [top] */
export async function zipOf(files, top) {
  const z = new ZipWriter();
  for (const [name, bytes] of Object.entries(files)) await z.add(top ? `${top}/${name}` : name, new Uint8Array(bytes));
  return Buffer.from(await z.finish().arrayBuffer());
}

/**
 * Shiori's main model on a stand-in Anthropic server at origin (/b), through Custom provider and its
 * Anthropic Messages ability, and a trip, from a fresh start. look: false for an address with nothing there.
 * dates: a trip, not a chat, which may start another (timeline stage 4).
 * @param {import('@playwright/test').Page} page @param {string} origin @param {string} [trip] @param {{ look?: boolean, dates?: { start: string, end: string } }} [o]
 */
export async function modelSetUp(page, origin, trip = 'Big Sur', { look = true, dates } = {}) {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Stand-in', url: `${origin}/b`, key: 'sk-test-b', model: 'b-model', look });
  await page.getByLabel('Add a model to main').selectOption({ label: 'Stand-in / b-model' });
  await page.getByRole('button', { name: 'Add to main' }).click();
  await page.goto('/#/trips');
  await startTrip(page, trip, dates);
}

/**
 * Shiori as two halves (the Koe and Kokoro design), from a fresh start: Kokoro (main) and Koe on stand-in
 * Anthropic servers at origin (/kokoro and /koe), through two Custom provider
 * providers, and a trip.
 * @param {import('@playwright/test').Page} page @param {string} origin @param {string} [trip]
 */
export async function koeSetUp(page, origin, trip = 'Big Sur') {
  await openApp(page, '#/models');
  await waitForServiceWorker(page);
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Kokoro stand-in', url: `${origin}/kokoro`, key: 'sk-test-kokoro', model: 'kokoro-model' });
  await addProvider(page, 'Custom provider', { ability: 'Anthropic Messages', name: 'Koe stand-in', url: `${origin}/koe`, key: 'sk-test-koe', model: 'koe-model' });
  await page.getByLabel('Add a model to main').selectOption({ label: 'Kokoro stand-in / kokoro-model' });
  await page.getByRole('button', { name: 'Add to main' }).click();
  await expect(page.getByText('1. Kokoro stand-in / kokoro-model')).toBeVisible();
  await page.getByLabel('Add a model to Koe · Chat').selectOption({ label: 'Koe stand-in / koe-model' });
  await page.getByRole('button', { name: 'Add to Koe · Chat' }).click();
  await expect(page.getByText('1. Koe stand-in / koe-model')).toBeVisible();
  await page.goto('/#/trips');
  await startTrip(page, trip);
}

/**
 * The words on a screen that escaped t, for the builder extracting it (localization design, "Tests"): the text nodes of main that
 * hold plain ASCII words outside ⟦ ⟧ under the en-XA pseudo-locale, apart from what the user wrote. A report, not an assertion: it
 * also lists what Intl writes in English for en-XA (relative times, dates) and the parts not extracted yet.
 * @param {import('@playwright/test').Page} page @param {string[]} [mine] the user's own words on the screen, such as trip names
 * @returns {Promise<string[]>}
 */
export async function unmarked(page, mine = []) {
  return page.evaluate((own) => {
    /** @type {string[]} */
    const found = [];
    const walker = document.createTreeWalker(document.querySelector('main') ?? document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = (n.textContent ?? '').replace(/\s+/g, ' ').trim();
      const el = n.parentElement;
      if (!text || el?.closest('script, style')) continue;
      for (const run of text.replace(/⟦[^⟧]*⟧/g, ' ').match(/[A-Za-z]{2,}(?:[ ,.'’-]+[A-Za-z]+)*/g) ?? []) {
        if (own.some((o) => o.includes(run) || run.includes(o))) continue;
        found.push(`${run}  (<${el?.tagName.toLowerCase()}${el?.className ? `.${String(el.className).split(' ')[0]}` : ''}>)`);
      }
    }
    return found;
  }, mine);
}

/** Opens the trip screen's All files fold, where every file by folder and the box that adds one by path are. @param {import('@playwright/test').Page} page */
export async function allFiles(page) {
  const fold = page.locator('details.all-files');
  await expect(fold).toBeAttached();
  if (!(await fold.evaluate((el) => /** @type {HTMLDetailsElement} */ (el).open))) await fold.locator('summary').click();
}

/**
 * Stores a file in a scope through annai's own modules in the page, as the user's. @param {import('@playwright/test').Page} page
 * @param {string} scope @param {string} path @param {Buffer | Uint8Array} bytes @param {string} type
 */
export async function putFile(page, scope, path, bytes, type) {
  await page.evaluate(async ({ scope, path, data, type }) => {
    const load = (/** @type {string} */ url) => import(url);
    const { createIdbStore } = await load('/src/core/store-idb.js');
    const { Workspace } = await load('/src/core/workspace.js');
    const store = await createIdbStore();
    await new Workspace(store).write(scope, path, new Uint8Array(data), { author: 'user', type });
    store.close();
  }, { scope, path, data: [...bytes], type });
}

/**
 * The phone's disk fills, as the Linux builds of the engines refuse a full one (the builder's probe of 2026-11-19): every request of a write succeeds, and the
 * browser aborts its commit. WebKit's abort has no error; Chromium's, with no byte free, ends the transaction with an UnknownError of its own ("Connection
 * is closing because of: IO error"). Each write that touches one of `stores` is kept open, by a count of its own at a time, until `release()` (held),
 * then aborted where it would commit: at a count that succeeds with no request of annai's succeeding since the count before it. A transaction runs its
 * requests in order, so every request annai made before that count has succeeded; one it makes on a success comes before the next count, so it has made
 * none since. Never by the clock: on a loaded machine annai's requests can still be waiting long after the write began. A write that touches one of
 * `stores` is refused whether or not it writes anything. `room()` ends the refusals for writes begun after it, until a later `release()` brings them
 * back; one already open still aborts, at its next quiet count.
 * @param {import('@playwright/test').Page} page @param {string} browserName
 * @param {{ held?: boolean, stores?: string[] }} [o] stores: the writes it refuses are those that touch one of them: the log's, unless said
 */
export const fillDisk = (page, browserName, { held = false, stores = ['events'] } = {}) => page.evaluate(({ held, stores, chromium }) => {
  const w = /** @type {any} */ (window);
  w.full = { held };
  w.release = () => { w.full = { held: false }; };
  w.room = () => { w.full = null; };
  const real = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = /** @type {any} */ (/** @this {IDBDatabase} */ function (/** @type {any} */ names, /** @type {any} */ mode, /** @type {any[]} */ ...rest) {
    const t = real.call(this, names, mode, ...rest);
    const touched = [names].flat();
    if (!w.full || mode !== 'readwrite' || !touched.some((n) => stores.includes(n))) return t;
    if (chromium) {
      const own = new DOMException('Connection is closing because of: IO error', 'UnknownError');
      Object.defineProperty(t, 'error', { get: () => own });
    }
    let annais = true; // a request of annai's succeeded since the last count did; true at first, as annai's first request comes after the first count
    let mine = t.objectStore(touched[0]).count();
    t.addEventListener('success', (e) => { if (e.target !== mine) annais = true; }, true); // capturing: a request's success doesn't bubble (probed, both engines)
    const keep = () => {
      try {
        if (!w.full?.held && !annais) return void t.abort();
        annais = false;
        mine = t.objectStore(touched[0]).count();
        mine.onsuccess = keep;
      } catch { /* it ended */ }
    };
    mine.onsuccess = keep;
    return t;
  });
}, { held, stores, chromium: browserName === 'chromium' });

/** The screen wake lock, as a stand-in the page asks in place of the browser's: `held` says whether annai holds it now. @param {import('@playwright/test').Page} page */
export const fakeWakeLock = (page) => page.addInitScript(() => {
  const w = /** @type {any} */ (window);
  w.wakeLockSeen = { requests: 0, held: false };
  const lock = {
    request: async () => {
      w.wakeLockSeen.requests++;
      w.wakeLockSeen.held = true;
      /** @type {Set<() => void>} */
      const fns = new Set();
      return { addEventListener: (/** @type {string} */ _type, /** @type {() => void} */ fn) => fns.add(fn), release: async () => { w.wakeLockSeen.held = false; for (const fn of fns) fn(); } };
    },
  };
  Object.defineProperty(Navigator.prototype, 'wakeLock', { configurable: true, get: () => lock });
});
/** Whether annai holds the screen wake lock now. @param {import('@playwright/test').Page} page */
export const screenHeld = (page) => page.evaluate(() => /** @type {any} */ (window).wakeLockSeen.held);

/**
 * The phone names its connection as mobile data, as Chrome on Android does (neither engine here names one: annai reads that as a connection the
 * browser doesn't name, every iPhone's). annai's own downloads then don't go by themselves (keeper.js onItsOwn): no offline pack update and no voice
 * kept ahead (plan ahead, part 5), so a prepared piece is said the way it is before its voice is kept, through the speech-out list.
 * @param {import('@playwright/test').Page} page
 */
export const onMobileData = (page) => page.addInitScript(() => {
  Object.defineProperty(navigator, 'connection', { configurable: true, value: Object.assign(new EventTarget(), { type: 'cellular' }) });
});

/** Three frames: what a move of the page sends has come, and at-end.js has put a turned page back. @param {import('@playwright/test').Page} page */
export const frames = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done)))));

/** Something comes at the conversation's end, this tall, as a line of hers or a photo that loads does. @param {import('@playwright/test').Page} page @param {number} px */
export const comes = async (page, px) => {
  await page.evaluate((px) => {
    const li = document.createElement('li');
    li.style.height = `${px}px`;
    document.querySelector('.convo')?.append(li);
  }, px);
  await frames(page);
};

/** The page stands at its end. @param {import('@playwright/test').Page} page */
export const atItsEnd = (page) => page.evaluate(() => innerHeight + scrollY >= document.documentElement.scrollHeight - 1);
