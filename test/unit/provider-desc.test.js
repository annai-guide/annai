import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkProviderDesc, credentialIn, descOrigins, addressProblem, addressShown, ABILITY_KINDS, CATEGORIES, ROLE_KINDS } from '../../src/core/llm/provider-desc.js';
import { OPENAI_LIKE, LOCAL_SPEECH } from './provider-kit.js';

/** @param {any} desc @param {string} id @param {any} ability */
const withAbility = (desc, id, ability) => ({ ...desc, abilities: { ...desc.abilities, [id]: ability } });

test('a provider description with abilities, models and roles is valid; each mistake is named', () => {
  assert.deepEqual(checkProviderDesc(OPENAI_LIKE), []);
  assert.deepEqual(checkProviderDesc(LOCAL_SPEECH), []);
  assert.match(checkProviderDesc(withAbility(OPENAI_LIKE, 'chat', { kind: 'chat' })).join(), /abilities\.chat\.type/);
  assert.match(checkProviderDesc(withAbility(OPENAI_LIKE, 'x', { kind: 'video', type: 'chat-completions' })).join(), /abilities\.x\.kind/);
  assert.match(checkProviderDesc({ ...OPENAI_LIKE, key: 'maybe' }).join(), /\$\.key/);
  assert.match(checkProviderDesc({ ...OPENAI_LIKE, roles: { recommended: { main: ['no-such-model'] } } }).join(), /roles\.recommended\.main/);
  assert.match(checkProviderDesc({ ...OPENAI_LIKE, roles: { recommended: { 'speech-out': ['gpt-6-luna'] } } }).join(), /speech-out/); // a chat model can't be a voice
  assert.match(checkProviderDesc(withAbility(OPENAI_LIKE, 'Bad Id', { kind: 'chat', type: 'x' })).join(), /ability id/);
  assert.deepEqual(checkProviderDesc({ ...OPENAI_LIKE, roles: { recommended: { sing: ['gpt-6-luna'] } } }), [], 'a role annai doesn\'t know is skipped, not refused (a later rename never breaks an older tab)');
  assert.match(checkProviderDesc(withAbility(OPENAI_LIKE, 'chat', { kind: 'chat', type: 'openai-responses', models: [{ name: 'no id' }] })).join(), /models\[0\]\.providerId/);
  assert.match(checkProviderDesc({ ...OPENAI_LIKE, abilities: {} }).join(), /at least one ability/);
  assert.match(checkProviderDesc(null).join(), /\$/);
});

test("a description's headers carry no credential, by their names, in any case; others stay, and the user's own may carry one", async () => {
  const { providerOf, newProvider } = await import('../../src/core/llm/config.js');
  for (const name of ['Authorization', 'x-api-key', 'X-Goog-Api-Key', 'cookie', 'X-Session', 'Proxy-Authorization', 'x-access-token', 'X-Client-Secret', 'X-Password']) {
    assert.match(String(credentialIn({ ...OPENAI_LIKE, headers: { [name]: 'made-up' } })), new RegExp(`^\\$\\.headers\\.${name}: a header that carries a credential is the user's to give`), name);
    // A package from before the check: its header goes with no call; the same header given by the user does.
    const rec = newProvider('p', { template: { version: '1.0.0', values: { name: 'P', baseUrl: 'https://p.test', headers: { [name]: 'made-up', 'X-Title': 'P' } }, models: [] } });
    assert.deepEqual(providerOf(rec).headers, { 'X-Title': 'P' }, name);
    assert.deepEqual(providerOf({ ...rec, user: { headers: { [name]: 'mine' } } }).headers, { 'X-Title': 'P', [name]: 'mine' }, name);
  }
  assert.equal(credentialIn({ ...OPENAI_LIKE, headers: { 'HTTP-Referer': 'https://annai.guide', 'X-Title': 'annai', 'anthropic-version': '2023-06-01' } }), null);
});

test("a description's addresses carry no credential in their queries, wherever an address or a joined path stands; other queries stay", () => {
  const chat = OPENAI_LIKE.abilities.chat;
  const inChat = (/** @type {any} */ more) => withAbility(OPENAI_LIKE, 'chat', { ...chat, ...more });
  /** @type {[any, string][]} */
  const refused = [
    [{ ...OPENAI_LIKE, baseUrl: 'https://p.test/v1?api_key=made-up' }, '$.baseUrl'],
    [inChat({ baseUrl: 'https://p.test/v1?Key=made-up' }), '$.abilities.chat.baseUrl'],
    [inChat({ tunables: { path: '/chat/completions?key=made-up' } }), '$.abilities.chat: path'],
    [inChat({ tunables: { listPath: '/models?page=2&access_token=made-up' } }), '$.abilities.chat: listPath'],
    [inChat({ modelDefaults: { tunables: { path: '/r?client_secret=made-up' } } }), '$.abilities.chat: path'],
    [inChat({ models: [{ providerId: 'm', tunables: { path: '/r?session=made-up' } }] }), '$.abilities.chat: path'],
  ];
  for (const [desc, where] of refused) assert.equal(credentialIn(desc), `${where}: an address carries no credential: the user's key goes in a header (keyHeader names it)`, where);
  assert.equal(credentialIn(inChat({ tunables: { path: '/chat?api-version=2026', listPath: '/models?output_modalities=speech' } })), null);
  assert.equal(credentialIn(LOCAL_SPEECH), null);
});

test('a description with thousands of abilities and role lists is checked in a moment, each mistake still named', () => {
  const n = 8000;
  const desc = { baseUrl: 'https://a.example', key: 'none', abilities: Object.fromEntries(Array.from({ length: n }, (_, i) => [`a${i}`, { kind: 'chat', type: 'x', ...(i ? {} : { models: [{ providerId: 'm' }] }) }])),
    roles: Object.fromEntries(Array.from({ length: n }, (_, i) => [`w${i}`, { main: [i ? 'm' : 'none'] }])) };
  const t = performance.now();
  assert.deepEqual(checkProviderDesc(desc), ["$.roles.w0.main: none isn't a chat model of this provider"]);
  assert.ok(performance.now() - t < 1000, `${Math.round(performance.now() - t)} ms (tens of ms when written; 1.6 s with the ids worked out for each list)`);
});

test('descOrigins lists every origin a key may go to: scheme, host and port', () => {
  assert.deepEqual(descOrigins(LOCAL_SPEECH), ['http://localhost:8000', 'http://localhost:8880']);
  assert.deepEqual(descOrigins(OPENAI_LIKE), ['https://api.openai.test']);
  assert.deepEqual(descOrigins({ ...LOCAL_SPEECH, baseUrl: '', abilities: { chat: { kind: 'chat', type: 'chat-completions' } } }), [], 'an address the user gives');
});

test('security review: every address must parse, and be https, or http only for localhost and 127.0.0.1 (the CSP); none is dropped', () => {
  const at = (/** @type {string} */ baseUrl) => checkProviderDesc({ ...OPENAI_LIKE, baseUrl }).join();
  const abilityAt = (/** @type {string} */ baseUrl) => checkProviderDesc(withAbility(OPENAI_LIKE, 'voice', { ...OPENAI_LIKE.abilities.voice, baseUrl })).join();
  for (const bad of ['not a url', 'api.openai.test/v1', 'http://api.openai.test/v1', 'http://[::1]:8000/v1', 'ftp://api.openai.test/', 'javascript:alert(1)', 'https://']) {
    assert.match(at(bad), /\$\.baseUrl/, bad);
    assert.match(abilityAt(bad), /\$\.abilities\.voice\.baseUrl/, bad);
  }
  for (const good of ['', 'https://api.openai.test/v1', 'http://localhost:8000/v1', 'http://127.0.0.1:9931/v1', 'https://10.0.0.5:8443/v1']) assert.equal(at(good), '', good);
  assert.equal(abilityAt('http://localhost:8880/v1'), '');
  assert.match(abilityAt(''), /abilities\.voice\.baseUrl/, "an ability's own address, given, can't be empty");
});

test('the kinds, categories and which ability kind each role takes', () => {
  assert.deepEqual(ABILITY_KINDS, ['chat', 'transcription', 'voice', 'realtime']);
  assert.deepEqual(CATEGORIES, ['providers', 'speech', 'backup', 'tools', 'skills', 'developer']);
  // Koe's lists take realtime voice models too (K4); no other role does.
  assert.deepEqual(ROLE_KINDS, { main: ['chat'], utility: ['chat'], decide: ['chat'], 'koe-realtime': ['realtime'], 'koe-classic': ['chat'], 'speech-in': ['transcription'], 'speech-out': ['voice'] });
  const live = { baseUrl: 'https://live.test', key: 'required', abilities: { live: { kind: 'realtime', type: 'gemini-live', on: false, models: [{ providerId: 'live-1' }] } } };
  assert.deepEqual(checkProviderDesc({ ...live, roles: { recommended: { 'koe-realtime': ['live-1'] } } }), []);
  assert.deepEqual(checkProviderDesc({ ...live, roles: { recommended: { koe: ['live-1'] } } }), [], "Koe's one list, in an older description");
  assert.deepEqual(checkProviderDesc({ ...live, roles: { recommended: { main: ['live-1'] } } }), ['$.roles.recommended.main: live-1 isn\'t a chat model of this provider']);
});

test('fix pass: an address typed on a provider\'s page is checked by the same rule: https, or http only for localhost or 127.0.0.1, in words', () => {
  for (const ok of ['https://api.example.com/v1', 'http://localhost:8000/v1', 'http://127.0.0.1:9931/v1']) assert.equal(addressProblem(ok), null, ok);
  assert.match(String(addressProblem('api.example.com/v1')), /isn't a web address.*https:\/\//);
  assert.match(String(addressProblem('http://192.168.1.5:8080/v1')), /must start with https:\/\/ \(http:\/\/ only for localhost or 127\.0\.0\.1\)/);
  assert.match(String(addressProblem('ftp://example.com')), /must start with https/);
});

test("a typed text that isn't an address is refused in words that never repeat it: a key pasted into an address field stays off the screen, and out of what Shiori is told and the log", () => {
  const KEY = 'sk-live-0123456789abcdef';
  for (const typed of [KEY, `${KEY}/v1`, 'api.example.com/v1']) {
    for (const said of [addressProblem(typed), addressShown(typed), ...checkProviderDesc({ ...OPENAI_LIKE, baseUrl: typed })]) {
      assert.match(String(said), /^(\$\.baseUrl: )?That isn't a web address: give it with https:\/\/ in front\.$/, typed);
      assert.ok(!String(said).includes(typed) && !String(said).includes(KEY), typed);
    }
  }
});

test("an address with a name or password before an @ is refused, in words that never repeat the address: Chromium and WebKit send no request to one", () => {
  const WORDS = 'This address holds a name or password before an @. Leave it out.';
  for (const typed of ['https://someone:pw-typed@llm.example.com/v1', 'https://someone@llm.example.com/v1', 'https://:pw-typed@llm.example.com/v1', 'http://someone:pw-typed@localhost:8000/v1']) {
    assert.equal(addressProblem(typed), WORDS, typed);
    assert.equal(addressShown(typed), WORDS, typed);
  }
  // A bare @ holds neither, and the browsers send it (measured in Chromium and WebKit, 2026-11-25).
  assert.equal(addressProblem('https://@llm.example.com/v1'), null);
  // The scheme is said first: the name and password come out of an address that can be one.
  assert.match(String(addressProblem('http://someone:pw-typed@192.168.1.5:8080/v1')), /^An address must start with https:\/\//);
  assert.deepEqual(checkProviderDesc({ ...OPENAI_LIKE, baseUrl: 'https://someone:pw-typed@api.example.com/v1' }), [`$.baseUrl: ${WORDS}`]);
});

test('a server you run, at a plain http:// address on another computer, is told how to reach it: an https address, a Tailscale Serve command with its own port, and CORS; the rule stays', () => {
  /** @type {[string, number][]} */
  const lans = [['http://192.168.1.5:9931/v1', 9931], ['http://gpu-box.local:11434/v1', 11434], ['http://10.0.0.7:8000/v1', 8000], ['http://10.0.0.7/v1', 80]];
  for (const [lan, port] of lans) {
    const said = String(addressProblem(lan));
    assert.match(said, /^An address must start with https:\/\/ \(http:\/\/ only for localhost or 127\.0\.0\.1\)\. Browsers block plain http from an https page, and annai calls only https addresses on your network, so a server on another computer needs one\. /, lan);
    assert.ok(said.endsWith(`Tailscale Serve can give it: tailscale serve --bg --https=8443 http://localhost:${port}. The server must also allow CORS from annai.guide.`), lan);
    assert.doesNotMatch(said, /needs an address like|is an address/, 'a command is not called an address');
  }
  assert.doesNotMatch(String(addressProblem('ftp://example.com')), /another computer/);
  assert.doesNotMatch(String(addressProblem('https://')), /another computer/);
});


test('freeTier in a description is true, false, the name of who doesn\'t charge, or absent: a provider whose keys may be on a free tier', () => {
  assert.deepEqual(checkProviderDesc({ ...OPENAI_LIKE, freeTier: true }), []);
  assert.deepEqual(checkProviderDesc({ ...OPENAI_LIKE, freeTier: false }), []);
  assert.deepEqual(checkProviderDesc({ ...OPENAI_LIKE, freeTier: 'Google' }), [], "who doesn't charge, by name");
  assert.match(checkProviderDesc({ ...OPENAI_LIKE, freeTier: 1 }).join(), /\$\.freeTier/);
  assert.match(checkProviderDesc({ ...OPENAI_LIKE, freeTier: '' }).join(), /\$\.freeTier/);
  // A note for models from before the provider's list gave windows, shown only while one of them is there.
  assert.deepEqual(checkProviderDesc(withAbility(OPENAI_LIKE, 'native', { kind: 'chat', type: 'gemini', noWindowNote: 'Add it again with Fetch model list.' })), []);
  assert.match(checkProviderDesc(withAbility(OPENAI_LIKE, 'native', { kind: 'chat', type: 'gemini', noWindowNote: 3 })).join(), /noWindowNote/);
});

test("the note every local server's page shows: a phone's localhost, https only, a Tailscale Serve command with that server's own port and the address to type, the tailnet, CORS, and Chrome's permission", async () => {
  const { localNote } = await import('../../src/core/llm/provider-desc.js');
  const { readFile } = await import('node:fs/promises');
  const note = localNote('http://localhost:9931/v1');
  assert.match(note, /^On a phone, localhost is the phone itself\. A server on another computer needs an https address: annai calls only https addresses on your network, since browsers block plain http from an https page\. /);
  assert.match(note, /with the phone on your tailnet: run tailscale serve --bg --https=8443 http:\/\/localhost:9931 where the server is, then give annai https:\/\/<machine>\.<tailnet>\.ts\.net:8443\/v1\. /);
  assert.match(note, /The server must also allow CORS from annai\.guide\. Chrome 142 and later may ask you to allow local network access\.$/);
  // Each page's own port: from its description's address.
  /** @type {[string, number][]} */
  const servers = [['provider-llamacpp', 9931], ['provider-ollama', 11434], ['provider-lmstudio', 1234], ['provider-vllm', 8000], ['provider-sglang', 30000], ['provider-local-speech', 8000]];
  for (const [id, port] of servers) {
    const m = JSON.parse(await readFile(new URL(`../../plugins-official/${id}/annai-plugin.json`, import.meta.url), 'utf8'));
    assert.match(localNote(m.provider.baseUrl), new RegExp(`http://localhost:${port} where the server is`), String(id));
  }
  assert.match(localNote(''), /http:\/\/localhost:8080 where the server is/, 'a provider with no address of its own: a usual port');
});

test("a description's prices are checked: base prices not negative, and a schedule's entries with a real date each once, naming only prices annai knows", () => {
  /** @param {any} prices */
  const priced = (prices) => withAbility(OPENAI_LIKE, 'chat', { ...OPENAI_LIKE.abilities.chat, models: [{ providerId: 'gpt-6-luna', name: 'GPT-6 Luna', prices }] });
  assert.deepEqual(checkProviderDesc(priced({ input: 1, output: 4, schedule: [{ from: '2027-01-01', input: 2, output: 8 }, { from: '2027-07-01', output: 10 }] })), []);
  assert.match(checkProviderDesc(priced({ input: -1 })).join(), /prices.*input.*not a price/);
  assert.match(checkProviderDesc(priced({ input: 1, schedule: [{ from: '2027-01-01', input: 2 }, { from: '2027-01-01', output: 3 }] })).join(), /schedule.*2027-01-01.*twice/);
  assert.match(checkProviderDesc(priced({ input: 1, schedule: [{ from: '2027-01-01', inptu: 2 }] })).join(), /schedule.*inptu/);
  assert.match(checkProviderDesc(priced({ input: 1, schedule: [{ from: '2027-02-30', input: 2 }] })).join(), /schedule.*date/);
});
