import { test, expect } from '@playwright/test';
import { openApp, startModelServer, anthropicToolReply, modelSetUp } from './helpers.js';

// A request goes up gzipped at the addresses annai knows read one (src/core/llm/call.js, READS_GZIP), all of them outside services. Here the
// page is told that its stand-in server's are such too: the page's own module holds the list, and nothing in the app adds to it.

const PATH = '/b/v1/messages';
/** @param {import('@playwright/test').Page} page @param {string} address */
const readsGzip = (page, address) => page.evaluate(async (a) => {
  const at = '/src/core/llm/call.js';
  (await import(at)).READS_GZIP.set(a, false);
}, address);

test("a line to Shiori goes up gzipped: the browser asks for the header first, and the server reads the request whole", async ({ page, browserName }) => {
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
    await readsGzip(page, llm.origin + PATH);
    await say('そこで食べられる？ A table?');
    await expect(page.locator('.convo').getByText('Yes, a table for two.')).toBeVisible();

    const line = llm.requests.filter((r) => r.method === 'POST' && r.path === PATH).slice(-2);
    expect(line.map((r) => r.headers['content-encoding'])).toEqual([undefined, 'gzip']);
    // Playwright's WebKit sends no preflight from a page annai's service worker controls (2026-12-22: a server that disallowed the header still
    // got the POST); from a page without one it does, which the next test checks in both browsers.
    if (browserName === 'chromium') {
      const [preflight] = llm.requests.slice(before).filter((r) => r.path === PATH);
      expect([preflight.method, String(preflight.headers['access-control-request-headers']).split(',').includes('content-encoding')]).toEqual(['OPTIONS', true]);
    }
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

test.describe('without the offline service', () => {
  test.use({ serviceWorkers: 'block' });
  test('two megabytes of JSON go up gzipped, after a preflight that asks for the header, and arrive as they were; a server that answers the gzip 415 gets them as they are, then and later', async ({ page }) => {
    const words = 'Kyōto: 竹林の小径 🎋, then lunch at the Taphouse. '.repeat(40_000);
    const ok = { status: 200, type: 'application/json', body: '{}' };
    const llm = await startModelServer({ '/reads': ok, '/refuses': [{ status: 415, type: 'application/json', body: '{}' }, ok] });
    try {
      await openApp(page);
      for (const path of ['/reads', '/refuses']) await readsGzip(page, llm.origin + path);
      const sent = await page.evaluate(async ({ origin, words }) => {
        const at = '/src/core/llm/call.js';
        const { post } = await import(at);
        /** @type {any[]} */
        const out = [];
        for (const path of ['/reads', '/refuses', '/refuses']) {
          const went = /** @type {any[]} */ ([]);
          const res = await post((/** @type {string} */ u, /** @type {any} */ i) => fetch(u, i), { url: origin + path, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: 'm', words }) },
            new AbortController().signal, (/** @type {any} */ as) => went.push(as));
          out.push([res.status, went]);
        }
        return out;
      }, { origin: llm.origin, words });
      expect(sent).toEqual([[200, [{ packed: expect.any(Number) }]], [200, [{ packed: expect.any(Number) }, { packedRefused: 415 }]], [200, [{}]]]);
      expect(sent[0][1][0].packed).toBeLessThan(200_000);
      for (const body of [...llm.bodies('/refuses'), ...llm.bodies('/reads')]) expect(body.words === words).toBe(true);
      expect(llm.requests.filter((r) => r.method === 'POST').map((r) => r.headers['content-encoding'])).toEqual(['gzip', 'gzip', undefined, undefined]);
      const [preflight] = llm.requests.filter((r) => r.path === '/reads');
      expect([preflight.method, String(preflight.headers['access-control-request-headers']).split(',').includes('content-encoding')]).toEqual(['OPTIONS', true]);
    } finally {
      await llm.stop();
    }
  });
});
