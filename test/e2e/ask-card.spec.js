import { test, expect } from '@playwright/test';
import { openApp } from './helpers.js';

// The question before an update that brings something new, as applyUpdates draws it: what a second tap agrees to (the new address, full access)
// shows with no tap on More, at phones' sizes in every language, with every button in reach.

const added = {
  key: { code: false, skills: [{ name: 'sea', description: 'What to do by the sea, hour by hour.' }], personalities: [], origins: ['https://api.tides.example'] },
  code: { code: true, skills: [], personalities: [], origins: [] },
};
/** Words of each language's body that must be seen: the new address, and full access. */
const MUST = {
  key: { en: 'https://api.tides.example', ja: 'https://api.tides.example', 'zh-Hans': 'https://api.tides.example', 'zh-Hant': 'https://api.tides.example' },
  code: { en: 'full access', ja: 'すべてにアクセス', 'zh-Hans': '完全访问', 'zh-Hant': '完整存取' },
};

for (const ui of /** @type {const} */ (['en', 'ja', 'zh-Hans', 'zh-Hant'])) {
  for (const [width, height] of [[360, 640], [393, 659], [390, 844], [420, 912]]) {
    test(`the question before an update shows what it brings, with every button in reach, in ${ui}, at ${width} x ${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      if (ui !== 'en') await page.addInitScript((tag) => { try { localStorage.setItem('annai.ui', tag); } catch { /* storage blocked */ } }, ui);
      await openApp(page, '#/settings');
      await expect(page.locator('html')).toHaveAttribute('lang', ui === 'en' ? /^en/ : ui);
      await page.evaluate(() => document.fonts.ready);
      for (const kind of /** @type {const} */ (['key', 'code'])) {
        const seen = await page.evaluate(async ({ brings, words }) => {
          const at = (/** @type {string} */ p) => p;
          const { createNotices } = await import(at('/src/ui/notices.js'));
          const { applyUpdates } = await import(at('/src/ui/plugin-updates.js'));
          document.getElementById('tn')?.remove();
          for (const n of document.querySelectorAll('.notices, .risk')) /** @type {HTMLElement} */ (n).style.display = 'none';
          const n = createNotices();
          n.el.id = 'tn';
          document.querySelector('.notices')?.before(n.el);
          await applyUpdates({ plugins: {}, notices: n }, [{ id: 'tide-notes', name: 'Tide notes', installed: '1.0.0', available: '1.0.1', url: 'https://tides.example/notes/annai-plugin.json', added: brings }], { reload() {} });
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          scrollTo(0, 0);
          const card = /** @type {HTMLElement} */ (n.el.querySelector('.notice'));
          const p = /** @type {HTMLElement} */ (card.querySelector(':scope > p'));
          const text = p.firstChild instanceof Text ? p.firstChild : /** @type {Text} */ (document.createTreeWalker(p, NodeFilter.SHOW_TEXT).nextNode());
          const from = (text.data ?? '').indexOf(words);
          const range = document.createRange();
          range.setStart(text, from);
          range.setEnd(text, from + words.length);
          const w = range.getBoundingClientRect();
          const box = p.getBoundingClientRect();
          return { classes: card.className, found: from >= 0, shown: p.offsetHeight > 1 && w.bottom <= box.bottom + 1, title: card.querySelector('strong')?.textContent };
        }, { brings: added[kind], words: MUST[kind][ui] });
        expect(seen, `${kind}: ${JSON.stringify(seen)}`).toMatchObject({ found: true, shown: true });
        for (const b of await page.locator('#tn .notice .acts button:visible').all()) await expect(b).toBeInViewport();
      }
    });
  }
}

test('the card keeps a long address inside it, on a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await openApp(page, '#/settings');
  await page.evaluate(() => document.fonts.ready);
  const over = await page.evaluate(async (brings) => {
    const at = (/** @type {string} */ p) => p;
    const { createNotices } = await import(at('/src/ui/notices.js'));
    const { applyUpdates } = await import(at('/src/ui/plugin-updates.js'));
    const n = createNotices();
    n.el.id = 'tn';
    document.querySelector('.notices')?.before(n.el);
    const url = 'https://packages.example/tidenotesforthequietnortherncoastanditsharbours/annai-plugin.json';
    await applyUpdates({ plugins: {}, notices: n }, [{ id: 'tide-notes', name: 'Tide notes', installed: '1.0.0', available: '1.0.1', url, added: brings }], { reload() {} });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const card = /** @type {HTMLElement} */ (n.el.querySelector('.notice'));
    return card.scrollWidth - card.clientWidth;
  }, added.key);
  expect(over).toBeLessThanOrEqual(0);
});
