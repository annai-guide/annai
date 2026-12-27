import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { savedBy, openApp, startTrip, writeEvent, startModelServer, modelSetUp, anthropicToolReply, catchAgent, atConversation } from './helpers.js';

// The Conversation shows faithfully what happened (the second-drive design, section 1), read from stored events. Fixtures are synthetic.
const LONG = 'A-very-long-model-name-with-no-spaces-to-break-at-whatsoever-preview-2026-11-04-experimental-build';
const by = { name: 'Model One', first: null, tried: false };
const EVENTS = [
  { type: 'msg.user', data: { text: 'When do we leave for the station?' } },
  { type: 'out.speak', data: { id: 's1', half: 'koe', by, text: 'Leave by 8:40.' } },
  { type: 'msg.user', data: { text: 'The earlier one', chose: true } },
  { type: 'heard', data: { id: 'h1', source: 'dictation', text: 'Is the noodle place on the way?' } },
  { type: 'out.speak', data: { id: 's2', half: 'koe', voice: true, by, text: 'Four minutes off your route.' } },
  { type: 'heard', data: { id: 'h2', source: 'live', text: 'What is the next turn?' } },
  { type: 'out.speak', data: { id: 's3', half: 'koe', live: true, voice: true, by: { name: LONG, first: null, tried: false }, text: 'Left at the light.' } },
  { type: 'heard', data: { id: 'h3', source: 'live', text: 'lyrics of a song on the radio', dismissed: true, gate: 'chatter' } },
  { type: 'heard', data: { id: 'h4', source: 'mic', text: 'Did you grab the umbrella?', dismissed: true, gate: 'chatter' } },
  { type: 'out.speak', data: { id: 's4', half: 'kokoro', by, text: 'The train is on time today.' } },
  { type: 'out.speak', data: { id: 's5', live: true, voice: true, by: null, text: 'An old live line.' } },
  { type: 'reminder', data: { watch: 'w1', text: 'Check out by 11:00.' } },
  { type: 'reminder', data: { watch: 'w2', text: 'Check out by 11:00.', aloud: true } },
  { type: 'reminder', data: { watch: '', text: 'The train leaves from platform 2.', answer: true, aloud: true } },
  { type: 'reminder', data: { watch: '', text: 'An older note of hers.', title: "Shiori's answer" } },
  { type: 'heard', data: { id: 'h5', source: 'mic' } },
  { type: 'out.speak', data: { id: 's6', by, text: 'One half, as now.' } },
];
const LABELS = ['typed', 'Koe · text · Model One', 'tapped', 'spoken · phone dictation', 'Koe · said aloud · Model One', 'spoken · live voice', `Koe · live · ${LONG}`, "heard · she didn't answer", 'heard · judged not for her',
  'Kokoro directly · Model One', 'Koe · live', 'annai · shown', 'annai · said aloud', "Kokoro's words · said aloud", "Kokoro's words · shown", 'spoken · no words yet', 'Model One'];

/** Every kind of line in a trip's Conversation. @param {import('@playwright/test').Page} page */
async function everyLine(page) {
  await openApp(page, '#/trips');
  const trip = await startTrip(page, 'Sample trip');
  for (const ev of EVENTS) await writeEvent(page, trip, ev);
  await page.goto('/#/talk'); // no reload: she opened this conversation before these lines, so she owes none of them an answer
  await expect(page.locator('.convo > li')).toHaveCount(EVENTS.length);
  return trip;
}

for (const scheme of /** @type {const} */ (['light', 'dark'])) {
  test.describe(`${scheme}, at phone width`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 390, height: 844 } });

    test('each kind of line says what it is; a long model name wraps inside its bubble; no bubble sticks out of the page', async ({ page }, info) => {
      await everyLine(page);
      await expect(page.locator('.convo .line-label')).toHaveText(LABELS);
      const fit = await page.evaluate(() => [...document.querySelectorAll('.convo > li')].flatMap((li) => {
        const box = li.getBoundingClientRect();
        const out = [...li.querySelectorAll('.line-label, .line-label span')].filter((x) => { const r = x.getBoundingClientRect(); return r.right > box.right + 0.5 || r.left < box.left - 0.5; });
        return out.length || box.right > innerWidth || li.scrollWidth > li.clientWidth + 1 ? [li.textContent] : [];
      }));
      expect(fit).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const long = page.locator('.convo .line-koe-live .line-label').first();
      expect(/** @type {{ height: number }} */ (await long.boundingBox()).height).toBeGreaterThan(24); // on more than one line
      {
        // The tints show, and each label reads on its wash as the browser draws it (4.5:1).
        const low = await page.evaluate(() => {
          const rgb = (/** @type {string} */ c) => (c.match(/[\d.]+/g) ?? []).slice(0, 4).map(Number);
          const lum = (/** @type {number[]} */ c) => { const [r, g, b] = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const under = (/** @type {Element | null} */ el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length < 4 || c[3] > 0) return c; } return [255, 255, 255]; };
          return [...document.querySelectorAll('.convo .line-label')].flatMap((l) => {
            const [a, b] = [lum(rgb(getComputedStyle(l).color)), lum(under(l))].sort((x, y) => y - x);
            const ratio = (a + 0.05) / (b + 0.05);
            return ratio < 4.5 ? [`${l.textContent}: ${ratio.toFixed(2)}`] : [];
          });
        });
        expect(low).toEqual([]);
        const wash = (/** @type {string} */ sel) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backgroundColor);
        const expected = scheme === 'light' ? { teal: 'rgb(240, 248, 246)', blue: 'rgb(241, 245, 252)', violet: 'rgb(245, 241, 251)' } : { teal: 'rgb(24, 37, 42)', blue: 'rgb(26, 34, 48)', violet: 'rgb(32, 29, 46)' };
        expect(await wash('.convo .line-koe-live')).toBe(expected.teal);
        expect(await wash('.convo .line-koe-aloud')).toBe(expected.blue);
        expect(await wash('.convo .you.line-spoken')).toBe(expected.blue);
        expect(await wash('.convo .line-kokoro')).toBe(expected.violet);
        expect(await wash('.convo .you.quiet')).toBe('rgba(0, 0, 0, 0)');
      }
      // Evidence, for the eye: only one browser's, one file per theme (gitignored).
      if (info.project.name === 'webkit') {
        await mkdir('.superpowers/evidence', { recursive: true });
        // The whole conversation in one picture: what stays on screen as it scrolls would otherwise lie across its middle.
        await page.evaluate(() => {
          for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('header, .screen > .title-row, nav.dock'))) el.style.setProperty('position', 'static', 'important');
          for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.notices'))) el.style.setProperty('display', 'none', 'important');
        });
        await page.screenshot({ path: `.superpowers/evidence/conversation-${scheme}.png`, fullPage: true });
      }
    });
  });
}

test('words still coming become the line they are, drawn from the log; with "Show what she says" off, spoken words fold away above their label', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const trip = await everyLine(page);
  await expect(page.locator('.convo .line-hearing')).toHaveCount(1);
  await writeEvent(page, trip, { type: 'heard.text', data: { of: 'h5', text: 'Now the words are in.' } });
  await page.goto('/#/trips');
  await page.goto('/#/talk');
  await expect(page.locator('.convo .line-hearing')).toHaveCount(0);
  const line = page.locator('.convo .you.line-spoken').last();
  await expect(line).toContainText('Now the words are in.');
  await expect(line.locator('.line-label')).toHaveText('spoken');
  // Her spoken words are the normal size, not smaller and grey.
  const size = (/** @type {import('@playwright/test').Locator} */ l) => l.evaluate((el) => getComputedStyle(el).fontSize);
  expect(await size(page.locator('.convo .said p').first())).toBe(await size(page.locator('.convo .line-koe-text p').first()));
  await page.goto('/#/voice');
  await page.getByLabel('Show what she says').uncheck();
  await expect(savedBy(page.getByLabel('Show what she says'))).toHaveText('Saved');
  await page.goto('/#/talk');
  const said = page.locator('.convo .line-koe-aloud');
  await expect(said).toBeVisible();
  await expect(said.getByText('Four minutes off your route.')).toBeHidden();
  await expect(said.locator('.line-label')).toHaveText('Koe · said aloud · Model One');
  await said.getByRole('button', { name: 'Show what she said' }).click();
  await expect(said.getByText('Four minutes off your route.')).toBeVisible();
});

// The user, 2026-11-16: the provider's name before a model's. Her line labels and the halves' notes name a model the config has by its
// provider (the fixtures above name models no config has, so they show the bare path); at 360 px the longest label wraps inside its bubble.
test("a Koe line, a Kokoro line and a halves' note name a configured model by its provider's name first; at 360 px they wrap inside their bubbles", async ({ page }, testInfo) => {
  const llm = await startModelServer({});
  try {
    await page.setViewportSize({ width: 360, height: 780 });
    await modelSetUp(page, llm.origin, 'Sample trip', { look: false }); // the provider "Stand-in", its model "b-model"
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    const by = { name: 'b-model', first: null, tried: false };
    await writeEvent(page, trip, { type: 'out.speak', data: { id: 's1', half: 'koe', by, text: 'Leave by 8:40.' } });
    await writeEvent(page, trip, { type: 'note', data: { id: 'n1', from: 'koe', mode: 'append', why: 'tool', wake: 'w-1', text: 'Where do bookings go?', by } });
    // Kokoro's answer, which a model no config has now (removed since) didn't give first: the removed one stays as it was stored.
    await writeEvent(page, trip, { type: 'out.speak', data: { id: 's2', half: 'kokoro', by: { name: 'b-model', first: 'Gone model', tried: true }, text: 'The train is on time today.' } });
    // A turn every model failed: its line names the configured model by its provider too (talk.js passes `names` to errorWords).
    await writeEvent(page, trip, { type: 'error', data: { kind: 'model', wake: 'w-9', why: { attempts: [{ name: 'b-model', outcome: 'auth', error: 'The key was rejected.' }] }, message: 'b-model: The key was rejected.' } });
    await page.goto('/#/talk');
    await expect(page.locator('.convo li.system')).toContainText('Stand-in / b-model: ');
    await expect(page.locator('.convo .shiori .line-label')).toHaveText(['Koe · text · Stand-in / b-model', "Kokoro directly · Stand-in / b-model · Gone model didn't answer"]);
    await expect(page.locator('.convo .halves-note .by')).toHaveText(['Stand-in / b-model']);
    const fit = await page.evaluate(() => [...document.querySelectorAll('.convo > li')].flatMap((li) => {
      const box = li.getBoundingClientRect();
      const out = [...li.querySelectorAll('.line-label, .line-label span, .by')].filter((x) => { const r = x.getBoundingClientRect(); return r.right > box.right + 0.5 || r.left < box.left - 0.5; });
      return out.length || box.right > innerWidth || li.scrollWidth > li.clientWidth + 1 ? [li.textContent] : [];
    }));
    expect(fit).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.evaluate(() => document.querySelectorAll('.toasts, .notices').forEach((x) => { /** @type {HTMLElement} */ (x).style.display = 'none'; })); // the picture is of the lines
    await page.locator('.convo').screenshot({ path: `.superpowers/evidence/model-provider/koe-lines-360-${testInfo.project.name}.png` });
  } finally {
    await llm.stop();
  }
});

// What the user saw on an iPhone (2026-11-23), here with made-up places: a halves' note holding a long map address ran past its box and
// the screen's edge, the phone drew the whole page smaller to fit it, and the dock landed in the middle of the screen. A page wider than
// the phone scrolls sideways in WebKit here; Chromium widens the window to it and draws the dock below what shows.
const MAP = 'https://maps.example.com/?daddr=Sample%20Visitor%20Center%2C%20Sample%20Lake%20Road%2C%20Testland&dirflg=d&saddr=Current%20Location';
const OTHER = 'https://other-maps.example.com/dir/?api=1&destination=Sample%20Visitor%20Center%2C%20Sample%20Lake%20Road%2C%20Testland&travelmode=driving';

test("a halves' note with a long address wraps inside its box: the page stays the phone's width", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 912 }); // the user's phone
  await openApp(page, '#/trips');
  const trip = await startTrip(page, 'Sample trip');
  await writeEvent(page, trip, { type: 'note', data: { id: 'n1', from: 'kokoro', mode: 'append', why: 'tool', wake: 'w-1', text: `Show a card titled "Sample Lake" with links: Maps ${MAP} and Other maps ${OTHER}. Say: here's the route.`, by } });
  await page.goto('/#/talk');
  const note = page.locator('.convo .halves-note');
  await expect(note).toContainText(OTHER);
  expect(await fitsPhone(page)).toEqual({ wider: 0, dock: [0, 0] });
  expect(await note.evaluate((li) => li.scrollWidth <= li.clientWidth + 1)).toBe(true);
});

/**
 * How the page fits the phone: how much wider than the screen it is, and how far the dock's right and foot are from the screen's. A page too wide
 * moves the dock in Chromium (its window widens); WebKit here scrolls sideways instead, so there only the width shows it.
 * @param {import('@playwright/test').Page} page
 */
const fitsPhone = (page) => page.evaluate(() => {
  const r = /** @type {Element} */ (document.querySelector('nav.dock')).getBoundingClientRect();
  const v = /** @type {VisualViewport} */ (visualViewport);
  return { wider: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth), dock: [Math.round(r.right - v.width), Math.round(r.bottom - v.height)] };
});

// The other lines a long word made the page wider than the phone from, found beside the user's (2026-11-23): an error's message, a system
// line, a card's title and a question's option. A long option wraps inside its button; a short one keeps its word whole, as its row
// wraps it to a line of its own rather than squeeze it.
test("an error's message, a system line, a card's title and an option with a long word wrap inside their lines; a short option keeps its word whole", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 912 });
  await openApp(page, '#/trips');
  const trip = await startTrip(page, 'Sample trip');
  const word = `Sample${'Lake'.repeat(30)}`;
  await writeEvent(page, trip, { type: 'error', data: { kind: 'other', message: `The request failed: ${MAP}` } });
  await writeEvent(page, trip, { type: 'trip.read', data: { trip: 'other-trip', title: word } });
  await writeEvent(page, trip, { type: 'out.show', data: { id: 'c1', card: { title: word, text: 'The lake road.' }, by } });
  await writeEvent(page, trip, { type: 'out.ask', data: { id: 'a1', question: 'Which map?', options: ['No', OTHER, 'Not now'], by } });
  await page.goto('/#/talk');
  await expect(page.locator('.convo > li')).toHaveCount(4);
  await expect(page.locator('.convo .acts .btn')).toHaveCount(3);
  expect(await fitsPhone(page)).toEqual({ wider: 0, dock: [0, 0] });
  const wide = await page.evaluate(() => [...document.querySelectorAll('.convo > li')].flatMap((li) =>
    li.scrollWidth > li.clientWidth + 1 || li.getBoundingClientRect().right > document.documentElement.clientWidth ? [li.className] : []));
  expect(wide).toEqual([]);
  // Each button keeps its words inside it, on one line but the long one's (44 px: its least height, one line).
  const buttons = await page.locator('.convo .acts .btn').evaluateAll((bs) => bs.map((b) => {
    const r = b.getBoundingClientRect();
    return { inside: b.scrollWidth <= b.clientWidth + 1 && r.right <= /** @type {Element} */ (b.closest('li')).getBoundingClientRect().right, oneLine: r.height <= 45 };
  }));
  expect(buttons).toEqual([{ inside: true, oneLine: true }, { inside: true, oneLine: false }, { inside: true, oneLine: true }]);
});

// What a card's text can hold that a long word runs out of: a list of map addresses (a likely thing for her to write), and a place with a long name.
// Each wraps inside its card; the page-wide clip (base.css) is behind them, so one missed is a cut-off word, never the shrunk page and its dock.
test("a card's list of long addresses and a card's long place name wrap inside the card: the page stays the phone's width", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 912 });
  await openApp(page, '#/trips');
  const trip = await startTrip(page, 'Sample trip');
  await writeEvent(page, trip, { type: 'out.show', data: { id: 'c1', card: { title: 'Routes', text: `Routes to the lake:\n\n- Maps: ${MAP}\n- Other maps: ${OTHER}` }, by } });
  await writeEvent(page, trip, { type: 'out.show', data: { id: 'c2', card: { title: 'Sample Lake', place: { name: `Sample${'Lake'.repeat(30)}` } }, by } });
  await page.goto('/#/talk');
  await expect(page.locator('.convo .card')).toHaveCount(2);
  await expect(page.locator('.convo .card .md li')).toHaveCount(2);
  expect(await fitsPhone(page)).toEqual({ wider: 0, dock: [0, 0] });
  // Each piece keeps its words inside its card, whatever the page does about a word that is not.
  const out = await page.locator('.convo .card').evaluateAll((cards) => cards.flatMap((card) => {
    const box = card.getBoundingClientRect();
    return [...card.querySelectorAll('.md li, .md a, .card-place span')].filter((x) => x.getBoundingClientRect().right > box.right + 0.5 || x.getBoundingClientRect().left < box.left - 0.5).map((x) => x.className || x.tagName);
  }));
  expect(out).toEqual([]);
});

// The page-wide clip (base.css) is the guard behind every wrap rule: a long word that no rule wraps, here a plain line outside any card,
// costs its cut-off end at the screen's edge, never the page's width and the dock's place (found by the fix round's re-read, 2026-11-23).
test("a long word no wrap rule reaches is cut at the screen's edge: the page stays the phone's width", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 912 });
  await openApp(page, '#/trips');
  await startTrip(page, 'Sample trip');
  await page.goto('/#/talk');
  await expect(page.locator('nav.dock')).toBeVisible();
  await page.evaluate((word) => { const p = document.createElement('p'); p.textContent = word; document.body.append(p); }, `Sample${'Lake'.repeat(50)}`);
  expect(await fitsPhone(page)).toEqual({ wider: 0, dock: [0, 0] });
});

// Driving draws her latest card with the same renderer, outside the Conversation: a choice and a link whose label is one long word wrap inside the card there too.
test("Driving's latest card with a long choice, a long link and a long place name wraps inside the card: the page stays the phone's width", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 }); // the narrowest phone
  await openApp(page, '#/trips');
  const trip = await startTrip(page, 'Sample trip');
  const word = `Sample${'Lake'.repeat(30)}`;
  await writeEvent(page, trip, { type: 'out.show', data: { id: 'c1', card: { title: 'Which map?', place: { name: word }, links: [{ label: word, url: OTHER }, { label: OTHER, url: MAP }], choice: [word, 'No'] }, by } });
  await page.goto('/#/drive');
  await expect(page.locator('.shiori-card .card .btn')).toHaveCount(5); // Open in Maps, two links, two choices
  expect(await fitsPhone(page)).toEqual({ wider: 0, dock: [0, 0] });
  const out = await page.locator('.shiori-card .card').evaluate((card) => {
    const box = card.getBoundingClientRect();
    return [...card.querySelectorAll('.btn, .card-place span')].filter((x) => x.getBoundingClientRect().right > box.right + 0.5 || x.scrollWidth > x.clientWidth + 1).map((x) => x.textContent?.slice(0, 20));
  });
  expect(out).toEqual([]);
});

// A plan reminder's words are annai's own, made from the plan's data, not a model's: a code written between stars keeps them (a gate's
// `*1234*` read without its stars is a wrong code). The model's words in a reminder draw their emphasis, as her cards' do.
test("a plan reminder's words keep their asterisks, while a model's reminder draws its emphasis", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 912 });
  await openApp(page, '#/trips');
  const trip = await startTrip(page, 'Sample trip');
  const notes = 'Gate code *1234*, then the door *5*.';
  await writeEvent(page, trip, { type: 'reminder', data: { watch: 'plan:inn:arrived', text: `Sample Inn: Check-in. ${notes}`, plan: { event: 'arrived', title: 'Check-in', place: 'Sample Inn', notes } } });
  await writeEvent(page, trip, { type: 'reminder', data: { watch: 'plan:inn:arrived', text: `Sample Inn: Check-in. ${notes}` } }); // an older entry: its English as stored
  await writeEvent(page, trip, { type: 'reminder', data: { watch: 'w1', text: 'Take the *early* train.' } });
  // Two codes' stars don't pair as italics (star-codes-next), and a link the drawer doesn't open is drawn by its name, never as a link: a phone link
  // with its number in words, a script link by its name only.
  await writeEvent(page, trip, { type: 'reminder', data: { watch: 'w2', text: 'Press *1234# at the gate, then *9#. Call [the inn](tel:+1-555-0100) or [this](javascript:alert(1)).' } });
  await page.goto('/#/talk');
  const lines = page.locator('.convo > li.note p');
  await expect(lines).toHaveCount(4);
  await expect(lines.nth(0)).toHaveText(`Sample Inn: Check-in. ${notes}`);
  await expect(lines.nth(1)).toHaveText(`Sample Inn: Check-in. ${notes}`);
  await expect(lines.nth(2)).toHaveText('Take the early train.');
  await expect(lines.nth(2).locator('em')).toHaveText('early');
  await expect(lines.nth(3)).toHaveText('Press *1234# at the gate, then *9#. Call the inn (+1-555-0100) or this.');
  await expect(page.locator('.convo > li.note em')).toHaveCount(1);
  await expect(page.locator('.convo > li.note a')).toHaveCount(0);
});

// Kokoro's words annai shows itself (a note's for_user Koe never said) are the model's words for the user, as a card's text is: their
// links are drawn as links, by their names (the user saw the markdown itself, 2026-11-23), and the announcer says the names. The card at the
// top of the screen, which draws no link, reads them as plain words, the links by their names (answer-words-next; the voice gets the same words).
test("Kokoro's words shown by annai draw their links as her cards do; the announcer and the card at the top say the links' names; the page stays the phone's width", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 912 });
  await openApp(page, '#/trips');
  await catchAgent(page);
  await startTrip(page, 'Sample trip');
  await page.goto('/#/talk');
  await atConversation(page);
  await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    const announcer = /** @type {HTMLElement} */ (document.querySelector('main [aria-live="polite"]'));
    w.announced = [];
    new MutationObserver(() => w.announced.push(announcer.textContent)).observe(announcer, { childList: true, characterData: true, subtree: true });
  });
  const text = `Sample Lake: [Maps](${MAP}) · [Other maps](${OTHER}). After the tunnel, turn off at the **visitor center** sign.`;
  await page.evaluate((text) => /** @type {any} */ (window).agent.remind([{ watch: '', text, answer: true }]), text);
  const line = page.locator('.convo .line-kokoros-words');
  // Each link with where it leads, after its name (link-hosts.spec.js).
  const names = ['Maps (maps.example.com)', 'Other maps (other-maps.example.com)'];
  const said = `Sample Lake: ${names.join(' · ')}. After the tunnel, turn off at the visitor center sign.`;
  await expect(line.locator('p')).toHaveText(said);
  await expect(line.getByRole('link')).toHaveText(names);
  expect(await line.getByRole('link').evaluateAll((a) => a.map((x) => x.getAttribute('href')))).toEqual([MAP, OTHER]);
  await expect(line.locator('strong')).toHaveText('visitor center');
  // Read out, the links by their names alone: each link has its host in its own name.
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).announced)).toEqual(["Shiori's answer: Sample Lake: Maps · Other maps. After the tunnel, turn off at the visitor center sign."]);
  const card = page.locator('.notices .notice').filter({ has: page.locator('strong', { hasText: "Shiori's answer" }) });
  await expect(card.locator(':scope > p')).toHaveText('Sample Lake: Maps · Other maps. After the tunnel, turn off at the visitor center sign.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(420);
  // Drawn again from the log, the same.
  await page.reload();
  await expect(page.locator('.convo .line-kokoros-words').getByRole('link')).toHaveText(names);
});

// The user, 2026-12-22: "each answer once, from the one who looked it up, with its links and numbers as she found them".
test("an address in a line of hers is a link that shows what it opens, as a card's is; a line no voice said draws its marks, one said aloud keeps them as words, as their own lines do; the page stays the phone's width", async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.route('https://menu.test/**', (route) => route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Menu</p>' }));
  await openApp(page, '#/trips');
  const trip = await startTrip(page, 'Sample trip');
  const long = `https://menu.test/${'a'.repeat(120)}`; // nothing to break at, wider than the phone
  for (const ev of [
    { type: 'msg.user', data: { text: 'I saw https://menu.test/mine today' } },
    { type: 'out.speak', data: { id: 's1', text: 'The menu is at https://menu.test/today. **Open** daily.' } },
    { type: 'out.speak', data: { id: 's2', half: 'koe', voice: true, text: `詳しくはhttps://menu.test/清水寺。次は[八坂神社](https://menu.test/yasaka) ${long} **Open**` } },
    { type: 'wake', data: { id: 'w1', reasons: [{ kind: 'recap', recap: 'Last time: https://menu.test/recap' }] } },
  ]) await writeEvent(page, trip, ev);
  await page.goto('/#/talk');
  await atConversation(page);
  const hers = page.locator('.convo .shiori p');
  await expect(hers.first().locator('strong')).toHaveText('Open');
  await expect(hers).toHaveText(['The menu is at https://menu.test/today. Open daily.', `詳しくはhttps://menu.test/清水寺。次は[八坂神社](https://menu.test/yasaka) ${long} **Open**`, 'Last time: https://menu.test/recap']);
  const links = hers.getByRole('link');
  const found = ['https://menu.test/today', 'https://menu.test/清水寺', 'https://menu.test/yasaka', long, 'https://menu.test/recap'];
  await expect(links).toHaveText(found);
  expect(await links.evaluateAll((a) => a.map((x) => [x.getAttribute('href'), x.getAttribute('target'), x.getAttribute('rel')]))).toEqual(found.map((f) => [f, '_blank', 'noopener noreferrer']));
  await expect(page.locator('.convo .you a')).toHaveCount(0);
  // No line holds more than its width: the page itself clips, so only a line can tell.
  expect(await page.evaluate(() => [...document.querySelectorAll('.convo > li')].filter((li) => li.scrollWidth > li.clientWidth + 1).map((li) => li.textContent))).toEqual([]);
  // A tap opens it apart, as a card's link does; the conversation stays.
  const [popup] = await Promise.all([context.waitForEvent('page'), links.first().click()]);
  await popup.waitForLoadState();
  expect(popup.url()).toBe('https://menu.test/today');
  await popup.close();
  await atConversation(page);
  await expect(links).toHaveText(found);
  // With "Show what she says" off her spoken words fold away until asked; unfolded, the addresses are links too.
  await page.goto('/#/voice');
  await page.getByLabel('Show what she says').uncheck();
  await expect(savedBy(page.getByLabel('Show what she says'))).toHaveText('Saved');
  await page.goto('/#/talk');
  const spoken = page.locator('.convo .line-koe-aloud');
  await spoken.getByRole('button', { name: 'Show what she said' }).click();
  await expect(spoken.getByRole('link')).toHaveText(found.slice(1, 4));
});

test('"This was for Shiori" on an old line: a tap sends the words as a spoken line, the quiet line loses its button, and the model reads what happened', async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [{ status: 200, type: 'text/event-stream', body: anthropicToolReply([{ name: 'speak', input: { text: 'Got it.' } }, { name: 'sleep', input: {} }]) }] });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await modelSetUp(page, llm.origin, 'Sample trip');
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    await writeEvent(page, trip, { type: 'heard', data: { id: 'h9', source: 'mic', text: 'Is there parking nearby?', dismissed: true, gate: 'chatter' } });
    await page.goto('/#/talk');
    await page.reload();
    const quiet = page.locator('.convo .you.quiet');
    await expect(quiet).toContainText('Is there parking nearby?');
    await quiet.getByRole('button', { name: 'This was for Shiori' }).click();
    await expect(quiet.getByRole('button')).toHaveCount(0);
    const spoken = page.locator('.convo .you.line-spoken');
    await expect(spoken).toContainText('Is there parking nearby?');
    await expect(spoken.locator('.line-label')).toHaveText('spoken');
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(1);
    expect(JSON.stringify(llm.bodies('/b/v1/messages')[0])).toContain('[the user says this was for you] \\"Is there parking nearby?\\"');
    await expect(page.locator('.convo .shiori p')).toHaveText('Got it.');
    // Drawn again from the log: still no button, and still a spoken line.
    await page.reload();
    await expect(page.locator('.convo .you.quiet')).toHaveCount(1);
    await expect(page.locator('.convo .you.quiet').getByRole('button')).toHaveCount(0);
    await expect(page.locator('.convo .you.line-spoken')).toHaveCount(1);
  } finally {
    await llm.stop();
  }
});

test('a quiet line offers "This was for Shiori" only once it has real words: not before they come, not for a sound that was never written down', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page, '#/trips');
  const trip = await startTrip(page, 'Sample trip');
  await writeEvent(page, trip, { type: 'heard', data: { id: 'q1', source: 'mic', dismissed: true, gate: 'chatter' } });
  await writeEvent(page, trip, { type: 'heard', data: { id: 'q2', source: 'mic', dismissed: true, gate: 'chatter' } });
  await writeEvent(page, trip, { type: 'heard.text', data: { of: 'q2', text: '[audio, not transcribed]' } });
  await writeEvent(page, trip, { type: 'heard', data: { id: 'q3', source: 'mic', dismissed: true, gate: 'chatter' } });
  await writeEvent(page, trip, { type: 'heard.text', data: { of: 'q3', text: 'Is there parking nearby?' } });
  await page.goto('/#/talk');
  const quiet = page.locator('.convo .you.quiet');
  await expect(quiet).toHaveCount(3); // the quiet line, not the dashed bubble, before its words come
  await expect(page.locator('.convo .line-hearing')).toHaveCount(0);
  await expect(quiet.getByRole('button', { name: 'This was for Shiori' })).toHaveCount(1);
  await expect(quiet.nth(2).getByRole('button')).toHaveCount(1);
  await expect(quiet.nth(0).getByRole('button')).toHaveCount(0);
  await expect(quiet.nth(1).getByRole('button')).toHaveCount(0);
  // One said to her whose words annai gave up on: said in the screens' words, never the model's English placeholder.
  await writeEvent(page, trip, { type: 'heard', data: { id: 'q4', source: 'mic' } });
  await writeEvent(page, trip, { type: 'heard.text', data: { of: 'q4', text: '[audio, not transcribed]' } });
  await page.reload();
  const lost = page.locator('.convo .you.heard').last();
  await expect(lost).toContainText('spoken · not written down');
  await expect(lost).toContainText('…');
  await expect(lost).not.toContainText('not transcribed');
});

test('a tap on a card\'s choice and on a Driving quick ask say "tapped", not "typed"', async ({ page }) => {
  const llm = await startModelServer({ '/b/v1/messages': [
    { status: 200, type: 'text/event-stream', body: anthropicToolReply([{ name: 'speak', input: { text: 'Got it.' } }, { name: 'sleep', input: {} }]) },
    { status: 200, type: 'text/event-stream', body: anthropicToolReply([{ name: 'speak', input: { text: 'Here.' } }, { name: 'sleep', input: {} }]) },
  ] });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await modelSetUp(page, llm.origin, 'Sample trip');
    const trip = decodeURIComponent(new URL(page.url()).hash.split('/')[2]);
    await writeEvent(page, trip, { type: 'out.show', data: { card: { title: 'Which one?', text: 'Pick a place.', choice: ['The noodle place'] } } });
    await page.goto('/#/talk');
    await page.reload();
    await page.locator('.convo').getByRole('button', { name: 'The noodle place' }).click();
    const tapped = page.locator('.convo .you.line-tapped');
    await expect(tapped).toHaveCount(1);
    await expect(tapped.locator('.line-label')).toHaveText('tapped');
    await expect.poll(() => llm.bodies('/b/v1/messages').length).toBe(1);
    await expect(page.locator('.convo .shiori p').last()).toHaveText('Got it.');
    await page.goto('/#/drive');
    await page.locator('.quick-ask button').first().click();
    await page.goto('/#/talk');
    await expect(page.locator('.convo .you.line-tapped')).toHaveCount(2);
    await expect(page.locator('.convo .you.line-typed')).toHaveCount(0);
  } finally {
    await llm.stop();
  }
});

test.describe('the bottom bar, at phone width', () => {
  for (const [width, height] of [[360, 640], [320, 844], [390, 844], [320, 544], [568, 296]]) {
    test.describe(`${width} × ${height}`, () => {
      test.use({ viewport: { width, height } });
      test('the working sign floats just above the bar: nothing in the bar moves as it shows, the bar costs it no height, and the page foot clears it', async ({ page }) => {
        await openApp(page, '#/talk');
        const boxes = () => page.evaluate(() => ['nav.dock', '.dock .talk', '.voice-chip', '.live-chip'].map((s) => { const b = document.querySelector(s)?.getBoundingClientRect(); return b && [b.x, b.y, b.width, b.height]; }));
        for (const voice of ['Off', 'On']) {
          await page.goto('/#/voice');
          await page.getByRole('radio', { name: voice, exact: true }).check();
          await page.goto('/#/talk');
          await expect(page.locator('nav.dock')).toHaveClass(voice === 'On' ? /\bvoice\b/ : /^(?!.*\bvoice\b)/);
          const sign = page.locator('.halves-sign');
          await expect(sign).toBeHidden();
          // The voice chip's words settle a moment after the screen draws, and move the chips beside them: measure once they have.
          let before = await boxes();
          await expect.poll(async () => {
            await page.waitForTimeout(150);
            const now = await boxes();
            const same = JSON.stringify(now) === JSON.stringify(before);
            before = now;
            return same;
          }).toBe(true);
          await sign.evaluate((el) => el.classList.remove('idle'));
          await expect(sign).toBeVisible();
          expect(await boxes()).toEqual(before);
          const where = await sign.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const dock = /** @type {Element} */ (document.querySelector('nav.dock')).getBoundingClientRect();
            const style = getComputedStyle(el);
            return { inside: r.left >= 0 && r.right <= innerWidth, above: r.bottom <= dock.top, near: dock.top - r.bottom <= 8, left: style.borderLeftWidth };
          });
          expect(where).toMatchObject({ inside: true, above: true, near: true, left: '1px' });
          // The end of the conversation is readable under the sign (the page learns the bar's height a moment after it changes).
          await expect.poll(() => page.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom) - /** @type {Element} */ (document.querySelector('nav.dock')).getBoundingClientRect().height)).toBeGreaterThanOrEqual(40);
          await sign.evaluate((el) => el.classList.add('idle'));
          // Hidden, it takes nothing a tap could find, and no name for a screen reader.
          await expect(page.getByRole('button', { name: 'Stop Shiori' })).toHaveCount(0);
          expect(await boxes()).toEqual(before);
        }
      });
    });
  }

  // The sign's Stop (the user's pick of 2026-11-30, "Tap always talks": "Stop is always its own button beside "Thinking…" or "Working on…""): 64 px wide and 44 px high,
  // long work words cut with an ellipsis inside the screen, nothing in the bar moved, from the narrowest phone up.
  for (const [width, height] of [[280, 640], [320, 568], [360, 640], [390, 844]]) {
    test(`${width} × ${height}: the sign's Stop is 64 px wide and 44 px high beside her work's words, a long task is cut with an ellipsis inside the screen, and nothing in the bar moves`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openApp(page, '#/talk');
      const sign = page.locator('.halves-sign');
      await expect(sign).toBeHidden();
      const bar = () => page.evaluate(() => [...document.querySelectorAll('nav.dock, .dock .av, .dock .ib, .dock .talk')].map((e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; }));
      let before = await bar();
      await expect.poll(async () => { await page.waitForTimeout(150); const now = await bar(); const same = JSON.stringify(now) === JSON.stringify(before); before = now; return same; }).toBe(true);
      await page.evaluate(() => {
        const el = /** @type {HTMLElement} */ (document.querySelector('.halves-sign'));
        const words = /** @type {HTMLElement} */ (el.querySelector('.chip'));
        words.textContent = 'Working on looking up every restaurant open late along the coast road between Carmel and Big Sur';
        words.hidden = false;
        el.classList.remove('idle');
      });
      await expect(sign).toBeVisible();
      const stop = page.getByRole('button', { name: 'Stop Shiori' });
      await expect(stop).toBeVisible();
      const box = /** @type {{ width: number, height: number }} */ (await stop.boundingBox());
      expect([Math.round(box.width), Math.round(box.height)]).toEqual([64, 44]);
      const seen = await page.evaluate(() => {
        const el = /** @type {HTMLElement} */ (document.querySelector('.halves-sign'));
        const words = /** @type {HTMLElement} */ (el.querySelector('.chip'));
        const r = el.getBoundingClientRect();
        const dock = /** @type {Element} */ (document.querySelector('nav.dock')).getBoundingClientRect();
        return { inside: r.left >= 0 && r.right <= innerWidth, above: r.bottom <= dock.top, cut: words.scrollWidth > words.clientWidth, ellipsis: getComputedStyle(words).textOverflow };
      });
      expect(seen).toEqual({ inside: true, above: true, cut: true, ellipsis: 'ellipsis' });
      expect(await bar()).toEqual(before);
    });
  }

  // On Home the sign sits just above the bar, at the start, narrowed to leave the + its room: nothing lies over the Stop, the sign covers nothing of the page that the
  // padding under it doesn't cover (the last of Home scrolls clear of it), and what a finger finds at the Stop's centre is the Stop.
  // 800 px: past 560 px the + sits at the bar's end (50vw + 204 px), where a sign as wide as the screen would reach it.
  for (const [width, height] of [[280, 640], [320, 568], [360, 640], [390, 844], [800, 600]]) {
    test(`${width} × ${height} on Home: the sign sits just above the bar, clear of the +, and the page scrolls clear of it`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openApp(page, '#/trips');
      await page.evaluate(() => {
        const el = /** @type {HTMLElement} */ (document.querySelector('.halves-sign'));
        const words = /** @type {HTMLElement} */ (el.querySelector('.chip'));
        words.textContent = 'Working on looking up every restaurant open late along the coast road between Carmel and Big Sur';
        words.hidden = false;
        el.classList.remove('idle');
      });
      await expect(page.getByRole('button', { name: 'Stop Shiori' })).toBeVisible();
      const seen = await page.evaluate(() => {
        const box = (/** @type {string} */ s) => { const r = /** @type {Element} */ (document.querySelector(s)).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
        const [sign, plus, dock] = [box('.halves-sign'), box('.plus'), box('nav.dock')];
        // The page scrolled to its end: nothing of it is under the sign.
        scrollTo(0, document.documentElement.scrollHeight);
        const lastEls = [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && !e.firstElementChild && !e.closest('nav.dock, .plus, .toasts'); });
        const last = lastEls.map((e) => e.getBoundingClientRect().bottom);
        const who = lastEls.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom).slice(0, 3).map((e) => `${e.tagName}.${e.className}#${e.id}:${Math.round(e.getBoundingClientRect().bottom)}`);
        return { dbg: [who, sign.top, sign.bottom, dock.top, Math.max(...last, 0), getComputedStyle(document.body).paddingBottom], near: dock.top - sign.bottom >= 0 && dock.top - sign.bottom <= 8, startsAtTheStart: sign.left < innerWidth / 2 && sign.left >= 0, clearOfPlus: sign.right <= plus.left, padClears: Math.max(...last, 0) <= sign.top };
      });
      expect(seen).toMatchObject({ near: true, startsAtTheStart: true, clearOfPlus: true });
      expect(seen.padClears, `the end of Home scrolls clear of the sign ${JSON.stringify(seen.dbg)}`).toBe(true);
    });
  }

  // Nothing lies over the Stop (Home's + must not cover it at 320 px): what the page finds at the Stop's centre is the Stop.
  for (const [width, height] of [[280, 640], [320, 568], [360, 640], [390, 844]]) {
    for (const route of ['#/talk', '#/trips']) {
      test(`${width} × ${height} on ${route}: the sign's Stop is what a finger finds at its centre`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await openApp(page, route);
        await page.evaluate(() => {
          const el = /** @type {HTMLElement} */ (document.querySelector('.halves-sign'));
          const words = /** @type {HTMLElement} */ (el.querySelector('.chip'));
          words.textContent = 'Working on looking up every restaurant open late along the coast road between Carmel and Big Sur';
          words.hidden = false;
          el.classList.remove('idle');
        });
        const stop = page.getByRole('button', { name: 'Stop Shiori' });
        await expect(stop).toBeVisible();
        const at = await stop.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return { found: hit === el || el.contains(hit), name: hit ? `${hit.tagName}.${hit.className}` : null };
        });
        expect(at, `what lies over the Stop's centre: ${at.name}`).toMatchObject({ found: true });
      });
    }
  }

  for (const [width, height] of [[280, 640], [320, 844], [360, 640], [390, 844]]) {
    test(`${width} × ${height}: "Ignoring sound" or "Offline" under her, and the working sign over the bar: each shows, neither covers the other, whole (from 320), and nothing in the bar moves`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await openApp(page, '#/talk');
      await page.goto('/#/voice');
      await page.getByRole('radio', { name: 'On', exact: true }).check();
      await page.goto('/#/talk');
      await expect(page.locator('nav.dock')).toHaveClass(/\bvoice\b/);
      // The bar, her and the buttons beside her: the side buttons moved when a long label widened the middle column.
      const boxes = () => page.evaluate(() => [...document.querySelectorAll('nav.dock, .dock .av, .dock .ib')].map((e) => { const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; }));
      expect((await boxes()).length).toBeGreaterThan(3);
      const before = await boxes();
      await page.evaluate(() => /** @type {Element} */ (document.querySelector('.halves-sign')).classList.remove('idle'));
      await expect(page.locator('.halves-sign')).toBeVisible();
      const words = await page.evaluate(async () => {
        const load = (/** @type {string} */ url) => import(url);
        const { LABELS } = await load('/src/core/agent/loop.js');
        return [LABELS.ignoring, LABELS.offline, '音を無視中 · タップで話す', '忽略声音 · 轻点说话', '忽略聲音 · 輕點說話'];
      });
      expect(words[0]).toMatch(/^Ignoring/);
      for (const text of words) {
        await page.evaluate((x) => {
          /** @type {HTMLElement} */ (document.querySelector('.talk-label')).textContent = x;
          /** @type {Element} */ (document.querySelector('.dock .av')).setAttribute('data-state', 'ignoring');
        }, text);
        await expect(page.locator('.talk-label')).toBeVisible();
        expect(await boxes(), text).toEqual(before);
        const seen = await page.evaluate(() => {
          const box = (/** @type {string} */ s) => /** @type {Element} */ (document.querySelector(s)).getBoundingClientRect();
          const [label, sign] = [box('.talk-label'), box('.halves-sign')];
          const el = /** @type {HTMLElement} */ (document.querySelector('.talk-label'));
          return { apart: sign.bottom <= label.top, inside: label.left >= 0 && label.right <= innerWidth, whole: el.scrollWidth <= el.clientWidth };
        });
        expect(seen, text).toMatchObject({ apart: true, inside: true });
        if (width >= 320) expect(seen.whole, `${text} is cut`).toBe(true); // 280 is narrower than a phone: the bar holds still, and the label may end in an ellipsis
      }
    });
  }

  test('at 360 × 640 the bar is no taller than it was before the sign had a row: 138 px voice off, 168 px voice on', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await openApp(page, '#/talk');
    const heights = [];
    for (const voice of ['Off', 'On']) {
      await page.goto('/#/voice');
      await page.getByRole('radio', { name: voice, exact: true }).check();
      await page.goto('/#/talk');
      await expect(page.locator('nav.dock')).toHaveClass(voice === 'On' ? /\bvoice\b/ : /^(?!.*\bvoice\b)/);
      heights.push(await page.locator('nav.dock').evaluate((el) => Math.round(el.getBoundingClientRect().height)));
    }
    expect(heights[1] - heights[0]).toBeGreaterThanOrEqual(26);
    expect(heights[0]).toBeLessThanOrEqual(142);
    expect(heights[1]).toBeLessThanOrEqual(172);
  });
});

test.describe('the GPS chip', () => {
  test('one tap on, one tap off, with no menu; the screen is kept on by default and the setting is in Settings → Voice', async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 10, longitude: 20, accuracy: 10 });
    await openApp(page, '#/talk');
    const chip = page.locator('.live-chip');
    await expect(chip).toHaveText('GPS off');
    await expect(chip).toHaveAttribute('aria-pressed', 'false');
    await chip.click();
    await expect(chip).toHaveText(/^GPS on\b/);
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#live-menu')).toBeHidden();
    await chip.click();
    await expect(chip).toHaveText('GPS off');
    await page.goto('/#/voice');
    const keep = page.getByLabel('Keep the screen on while GPS is on or Shiori is working');
    if (await page.evaluate(() => 'wakeLock' in navigator)) await expect(keep).toBeChecked();
  });
});

test('the Driving screen has no "Keep the screen on" button, with GPS off or on: its one home is Settings → Voice', async ({ page, context }) => {
  await context.grantPermissions(['geolocation']);
  await context.setGeolocation({ latitude: 10, longitude: 20, accuracy: 10 });
  await openApp(page, '#/trips');
  await startTrip(page, 'Sample trip');
  await page.goto('/#/drive');
  await expect(page.getByRole('heading', { name: 'Driving' })).toBeVisible();
  await page.getByRole('button', { name: 'Turn GPS on' }).click();
  await expect(page.getByRole('button', { name: 'Turn GPS on' })).toHaveCount(0);
  await expect(page.locator('.live-chip')).toHaveText(/^GPS on\b/);
  await expect(page.getByText('Keep the screen on')).toHaveCount(0);
});
