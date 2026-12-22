import { test, expect } from '@playwright/test';
import { openApp, startModelServer, anthropicToolReply, modelSetUp } from './helpers.js';

// A request goes up gzipped at the origins annai knows read one (src/core/llm/call.js, READS_GZIP), all of them outside services. Here the
// page is told that its stand-in server is one too: the page's own module holds the list, and nothing in the app adds to it.

const PATH = '/b/v1/messages';
/** @param {import('@playwright/test').Page} page @param {string} origin */
const readsGzip = (page, origin) => page.evaluate(async (o) => {
  const at = '/src/core/llm/call.js';
  (await import(at)).READS_GZIP.set(o, false);
}, origin);

test("a line to Shiori goes up gzipped: the browser asks for the header first, and the server reads the request whole", async ({ page }) => {
  const says = (/** @type {string} */ text) => ({ status: 200, type: 'text/event-stream', body: anthropicToolReply([{ name: 'speak', input: { text } }, { name: 'sleep', input: {} }]) });
  const llm = await startModelServer({ [PATH]: [says('Open till 10.'), says('Yes, a table for two.')] });
  try {
    await modelSetUp(page, llm.origin);
    const say = async (/** @type {string} */ line) => {
      await page.getByRole('button', { name: 'Type' }).click();
      await page.getByLabel('Message to Shiori').fill(line);
      await page.getByRole('button', { name: 'Send' }).click();
    };
    await say('When does Nepenthe close?');
    await expect(page.locator('.convo').getByText('Open till 10.')).toBeVisible();
    const before = llm.requests.length;
    await readsGzip(page, llm.origin);
    await say('そこで食べられる？ A table?');
    await expect(page.locator('.convo').getByText('Yes, a table for two.')).toBeVisible();

    const line = llm.requests.filter((r) => r.method === 'POST' && r.path === PATH).slice(-2);
    expect(line.map((r) => r.headers['content-encoding'])).toEqual([undefined, 'gzip']);
    const [preflight] = llm.requests.slice(before).filter((r) => r.path === PATH);
    expect([preflight.method, String(preflight.headers['access-control-request-headers']).split(',').includes('content-encoding')]).toEqual(['OPTIONS', true]);
    const [plain, packed] = llm.bodies(PATH);
    expect(packed.system).toEqual(plain.system);
    expect(packed.tools).toEqual(plain.tools);
    expect(JSON.stringify(packed.messages)).toContain('そこで食べられる？ A table?');
    const size = line.map((r) => Number(r.headers['content-length']));
    expect(size[1], `${size[1]} bytes gzipped, the shorter request before it ${size[0]}`).toBeLessThan(size[0] / 2);
  } finally {
    await llm.stop();
  }
});

test('two megabytes of JSON go up gzipped and arrive as they were; a server that answers the gzip 415 gets them as they are', async ({ page }) => {
  const words = 'Kyōto: 竹林の小径 🎋, then lunch at the Taphouse. '.repeat(40_000);
  const ok = { status: 200, type: 'application/json', body: '{}' };
  const llm = await startModelServer({ '/reads': ok, '/refuses': [{ status: 415, type: 'application/json', body: '{}' }, ok] });
  try {
    await openApp(page);
    await readsGzip(page, llm.origin);
    const sent = await page.evaluate(async ({ origin, words }) => {
      const at = '/src/core/llm/call.js';
      const { post } = await import(at);
      /** @type {any[]} */
      const out = [];
      for (const path of ['/refuses', '/reads']) {
        const went = /** @type {any[]} */ ([]);
        const res = await post((/** @type {string} */ u, /** @type {any} */ i) => fetch(u, i), { url: origin + path, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'm', words }) },
          new AbortController().signal, (/** @type {any} */ as) => went.push(as));
        out.push([res.status, went]);
      }
      return out;
    }, { origin: llm.origin, words });
    // Found out at the first path, the origin gets the next one as it is.
    expect(sent).toEqual([[200, [{ packed: expect.any(Number) }, { packedRefused: 415 }]], [200, [{}]]]);
    expect(sent[0][1][0].packed).toBeLessThan(200_000);
    for (const body of [...llm.bodies('/refuses'), ...llm.bodies('/reads')]) expect(body.words === words).toBe(true);
    expect(llm.requests.filter((r) => r.method === 'POST').map((r) => r.headers['content-encoding'])).toEqual(['gzip', undefined, undefined]);
  } finally {
    await llm.stop();
  }
});
