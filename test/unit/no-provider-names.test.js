import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

// The core names no provider (spec §9.8, milestone 4): what a provider needs is in its plugin, and the
// one-tap start is the catalog's featured provider. The one exception is an address in the list of those seen reading a gzipped request (spec §9.1).
const root = new URL('../../', import.meta.url);
const READS_GZIP = { file: 'src/core/llm/call.js', address: "'https://openrouter.ai/api/v1/chat/completions'" };

/** Every file under a folder, as URLs. @param {URL} dir @returns {Promise<URL[]>} */
async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const u = new URL(`${e.name}${e.isDirectory() ? '/' : ''}`, dir);
    out.push(...(e.isDirectory() ? await walk(u) : [u]));
  }
  return out;
}

test('the core names no provider: src/ holds no "OpenRouter", but for its address in the list of those that read gzip, and no provider plugin id', async () => {
  const ids = (await readdir(new URL('plugins-official/', root))).filter((n) => n.startsWith('provider-'));
  assert.ok(ids.includes('provider-openrouter') && ids.includes('provider-another-address'));
  /** @type {string[]} */
  const found = [];
  for (const f of await walk(new URL('src/', root))) {
    const where = f.pathname.slice(root.pathname.length);
    const whole = await readFile(f, 'utf8');
    const text = where === READS_GZIP.file ? whole.replace(READS_GZIP.address, '') : whole; // once
    if (/openrouter/i.test(text)) found.push(`${where}: OpenRouter`);
    for (const id of ids) if (text.includes(id)) found.push(`${where}: ${id}`);
  }
  assert.deepEqual(found, []);
});
