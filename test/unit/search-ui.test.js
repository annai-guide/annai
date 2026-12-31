import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SEARCH_NOTE, WELCOME_SEARCH, stateOf } from '../../src/ui/search-panel.js';
import { cooldowns, READY_MS } from '../../src/core/web-search.js';
import { FREE_PROVIDERS, knowledgeFloor } from '../../src/plugins/web/free.js';
import { readingOrder } from '../../src/core/languages.js';

const KNOWLEDGE = knowledgeFloor(async () => readingOrder({}, 'en-US'));

test('S5: the notes name where searches go, the last resort that stays on, what stops it, the training, and what is not sent', () => {
  for (const t of [SEARCH_NOTE, WELCOME_SEARCH]) {
    assert.match(t, /Exa/);
    assert.match(t, /Wikimedia/);
    assert.match(t, /OpenStreetMap/);
    assert.match(t, /Search via: Off stops (it|that)\. When your model's own search is used, the words (searched )?don't go to (annai's providers|these services), except in work (Shiori|she) hands to a helper model\./);
    assert.match(t, /when nothing else answers/);
    assert.match(t, /Parallel (also )?gets a random id for each conversation/);
    assert.match(t, /train their models/);
    assert.match(t, /names and addresses/);
    assert.match(t, /not your files or your location/);
    assert.match(t, /free tiers that can change or stop/);
    assert.doesNotMatch(t, /nothing of your trips|Jina/);
  }
  assert.match(WELCOME_SEARCH, /Exa also gets the addresses of pages it reads for her/);
  assert.match(SEARCH_NOTE, /When no other reader can read a page, Exa reads it, and so gets that page's address/);
  assert.equal(KNOWLEDGE.name, 'Wikivoyage, Wikipedia and Nominatim');
});

test('a provider\'s state: a ready() that never answers is "couldn\'t check", a resting web provider says it rests, the always-on floor says so', async () => {
  cooldowns.clear('exa');
  cooldowns.clear('stuck');
  const was = READY_MS.ms;
  READY_MS.ms = 30;
  try {
    assert.equal(await stateOf({ id: 'stuck', ready: () => new Promise(() => {}) }), "couldn't check");
    assert.equal(await stateOf({ id: 'k', ready: async () => ({ ok: false, why: 'needs a key' }) }), 'needs a key');
    assert.equal(await stateOf({ id: 'k2', ready: async () => ({ ok: true }) }), 'ready');
    assert.equal(await stateOf(FREE_PROVIDERS[0]), 'free, no key');
    assert.match(await stateOf(KNOWLEDGE), /Wikimedia and OpenStreetMap; always on, the last resort/);
    cooldowns.rest('exa');
    assert.match(await stateOf(FREE_PROVIDERS[0]), /^resting after a failure, tries again in 1 minute$/);
  } finally {
    READY_MS.ms = was;
    cooldowns.clear('exa');
  }
});

test('the wait a resting provider shows reads "1 minute" in its last minute, never "now"', async () => {
  cooldowns.clear('exa');
  cooldowns.rest('exa');
  const real = Date.now;
  let readings = 0;
  Date.now = () => real() + 7 * readings++; // every reading a little later than the one before
  try {
    assert.match(await stateOf(FREE_PROVIDERS[0]), /^resting after a failure, tries again in 1 minute$/);
  } finally {
    Date.now = real;
    cooldowns.clear('exa');
  }
});
