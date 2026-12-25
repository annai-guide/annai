import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { openApp, startTrip, writeEvent, atConversation } from './helpers.js';

// Where a link of hers leads stands beside its name (markdown.js webLink): under it in a button, after it in a line of text, small; annai's own maps links
// say their name alone. The cards here are of the kinds she makes: maps buttons (maps_link's names), a restaurant's own site, a booking's link, an article's
// source, in each of annai's languages. Made-up places; no link is followed.
const by = { name: 'Model One', first: null, tried: false };
const APPLE = 'https://maps.apple.com/?daddr=36.6%2C-121.9&dirflg=d';
const GOOGLE = 'https://www.google.com/maps/dir/?api=1&destination=36.6%2C-121.9&travelmode=driving';
const maps = [{ label: 'Apple Maps', url: APPLE }, { label: 'Google Maps', url: GOOGLE }];
const CARDS = [
  {
    title: 'Dinner near the harbor', text: 'Open till 22:00, and quiet after eight. [Its menu](https://www.harbor-table.example/menu) changes each week; the hall is from 1912 ([Wikipedia](https://en.wikipedia.org/wiki/Sample_Hall)).',
    links: [...maps, { label: 'Harbor Table', url: 'https://www.harbor-table.example/' }, { label: 'Your booking', url: 'https://reservations.tables-and-more.example/r/1' }],
  },
  {
    title: '港の近くで夕食', text: '22時まで営業、8時を過ぎると静かです。[メニュー](https://www.minato-shokudo.example/menu)は週替わり。建物は1912年のものです（[ウィキペディア](https://ja.wikipedia.org/wiki/見本会館)）。',
    links: [...maps, { label: '港食堂', url: 'https://www.minato-shokudo.example/' }, { label: '予約の確認', url: 'https://reservations.tables-and-more.example/r/1' }],
  },
  {
    title: '港口附近的晚餐', text: '营业到22:00，八点以后很安静。[菜单](https://www.gangkou-canting.example/menu)每周更换；大楼建于1912年（[维基百科](https://zh.wikipedia.org/wiki/样例会馆)）。',
    links: [...maps, { label: '港口餐厅', url: 'https://www.gangkou-canting.example/' }, { label: '查看预订', url: 'https://reservations.tables-and-more.example/r/1' }],
  },
  {
    title: '港口附近的晚餐', text: '營業到22:00，八點以後很安靜。[菜單](https://www.gangkou-canting.example/menu)每週更換；大樓建於1912年（[維基百科](https://zh.wikipedia.org/wiki/樣例會館)）。',
    links: [...maps, { label: '港口餐廳', url: 'https://www.gangkou-canting.example/' }, { label: '查看訂位', url: 'https://reservations.tables-and-more.example/r/1' }],
  },
  { title: 'One long host', text: 'An address written out: https://www.harbor-table.example/menu.', links: [{ label: 'Tickets', url: `https://tickets.${'a-very-long-name-'.repeat(3)}x.example/t` }, { label: 'https://www.harbor-table.example/', url: 'https://www.harbor-table.example/' }] },
];

for (const scheme of /** @type {const} */ (['light', 'dark'])) {
  test.describe(`${scheme}, 360 px wide`, () => {
    test.use({ colorScheme: scheme, viewport: { width: 360, height: 780 } });

    test('each link on her cards says where it leads, small, inside its card, and reads on its ground; the two maps buttons are as wide as before', async ({ page }, info) => {
      await openApp(page, '#/trips');
      const trip = await startTrip(page, 'Sample trip');
      for (const [i, card] of CARDS.entries()) await writeEvent(page, trip, { type: 'out.show', data: { id: `c${i}`, card, by } });
      await writeEvent(page, trip, { type: 'reminder', data: { watch: 'w1', text: 'Leave for [Harbor Table](https://www.harbor-table.example/) by 18:40.' } });
      await page.goto('/#/talk');
      await atConversation(page);
      const cards = page.locator('.convo .card');
      await expect(cards).toHaveCount(CARDS.length);
      await expect(cards.nth(0).getByRole('link')).toHaveText(['Its menu (harbor-table.example)', 'Wikipedia (en.wikipedia.org)', 'Apple Maps', 'Google Maps', 'Harbor Table (harbor-table.example)', 'Your booking (reservations.tables-and-more.example)']);
      // Said to a screen reader in one breath, the host apart from the name.
      await expect(cards.nth(1).getByRole('link', { name: '港食堂 (minato-shokudo.example)', exact: true })).toHaveCount(1);
      // An address written out, as text or as a button's name, is said once.
      await expect(cards.nth(4).getByRole('link')).toHaveText(['https://www.harbor-table.example/menu', /^Tickets \(tickets\./, 'https://www.harbor-table.example/']);
      await expect(page.locator('.convo > li.note a')).toHaveText('Harbor Table (harbor-table.example)');
      const seen = await page.evaluate(() => {
        const rgb = (/** @type {string} */ c) => (c.match(/[\d.]+/g) ?? []).slice(0, 4).map(Number);
        const lum = (/** @type {number[]} */ c) => { const [r, g, b] = c.slice(0, 3).map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const under = (/** @type {Element | null} */ el) => { for (let e = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.length < 4 || c[3] > 0) return c; } return [255, 255, 255]; };
        const hosts = [...document.querySelectorAll('.convo .leads')];
        const ratio = (/** @type {Element} */ x) => { const [a, b] = [lum(rgb(getComputedStyle(x).color)), lum(under(x))].sort((p, q) => q - p); return (a + 0.05) / (b + 0.05); };
        return {
          wider: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          out: hosts.filter((x) => { const [r, box] = [x, /** @type {Element} */ (x.closest('li'))].map((e) => e.getBoundingClientRect()); return !r.width || r.right > box.right + 0.5 || r.left < box.left - 0.5; }).map((x) => x.textContent),
          faint: hosts.filter((x) => ratio(x) < 4.5).map((x) => `${x.textContent}: ${ratio(x).toFixed(2)}`),
          // In a button the host is under the name; the two maps buttons of each card stand side by side.
          under: [...document.querySelectorAll('.convo .btn > .leads')].every((x) => { const range = document.createRange(); range.selectNodeContents(/** @type {Node} */ (x.parentElement?.firstChild)); return x.getBoundingClientRect().top >= range.getBoundingClientRect().bottom - 2; }),
          rows: [...document.querySelectorAll('.convo .card .acts')].slice(0, 4).map((acts) => { const [a, b] = [...acts.children].map((x) => x.getBoundingClientRect().top); return a === b; }),
        };
      });
      // On an iPhone 360 px wide the two just share a row; Chromium's letters are 7 px wider, and there they stand on two, as before the hosts (measured 2026-12-25).
      const pair = info.project.name === 'webkit';
      expect(seen).toEqual({ wider: 0, out: [], faint: [], under: true, rows: [pair, pair, pair, pair] });
      // For the eye (gitignored): the whole conversation, with what stays on screen as it scrolls out of the way.
      const dir = '.superpowers/evidence/link-hosts';
      await mkdir(dir, { recursive: true });
      await page.evaluate(() => {
        for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('header, .talk-head'))) el.style.setProperty('position', 'static', 'important');
        for (const el of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('.notices, .toasts, nav.dock'))) el.style.setProperty('display', 'none', 'important');
      });
      await page.screenshot({ path: `${dir}/cards-360-${scheme}-${info.project.name}.png`, fullPage: true });
    });
  });
}
