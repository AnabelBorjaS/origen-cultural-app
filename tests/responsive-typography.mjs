import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';

const baseURL = process.env.ORIGEN_BASE_URL || 'http://127.0.0.1:4173/dist/';
const browser = await chromium.launch({ headless: true });
const matrix = [320, 390, 768, 1024, 1366, 1536, 1920];
try {
  for (const width of matrix) {
    const page = await browser.newPage({ viewport: { width, height: 1000 } });
    page.on('pageerror', error => console.error('Layout page error:', error.message));
    await page.route('https://**/*', route => route.abort());
    // Layout-only synthetic account: no SDK, Auth calls or real user data.
    await page.route('**/supabase-client.js', route => route.fulfill({
      contentType: 'application/javascript', body: `
        const signedIn = new URL(location.href).searchParams.has('qa-feed');
        const user = signedIn ? { id: 'synthetic-layout-account', name: 'Cultural Explorer', email: 'layout@qa.invalid', role: 'explorer', accountType: 'explorer', categories: [], links: {}, services: [] } : null;
        const cache = { session: user ? { user } : null, profile: user, culturalProfiles: [], publicProfiles: [], posts: [], follows: [], favorites: [], likes: [], saves: [], comments: [] };
        window.ORIGEN_API = new Proxy({ cache, restoreSession: async () => user, hasPasswordRecoverySession: () => false }, { get: (object, key) => key in object ? object[key] : async () => [] });
      `
    }));
    for (const lang of ['es', 'en']) {
      await page.goto(baseURL + '#inicio', { waitUntil: 'domcontentloaded' });
      await page.evaluate(lang => { localStorage.setItem('origen-lang', lang); }, lang);
      await page.reload({ waitUntil: 'domcontentloaded' });
      for (const route of ['inicio', 'feed', 'explorar', 'login', 'registro']) {
        await page.goto(baseURL + (route === 'feed' ? '?qa-feed=1' : '') + '#' + route, { waitUntil: 'domcontentloaded' });
        await page.locator(route === 'feed' ? '.feed-hdr h1' : '#main-content').waitFor({ state: 'attached' });
        await page.waitForTimeout(70);
        const result = await page.evaluate(() => {
          const visible = el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden';
          const buttons = [...document.querySelectorAll('.btn, .feed-create-button, .category-strip .chip')].filter(visible);
          return {
            width: document.documentElement.scrollWidth,
            viewport: innerWidth,
            buttons: buttons.map(el => ({ text: el.textContent.trim().slice(0, 35), size: parseFloat(getComputedStyle(el).fontSize), height: el.getBoundingClientRect().height, overflow: el.scrollWidth > el.clientWidth + 2 })),
            feedTitle: document.querySelector('.feed-hdr h1') ? parseFloat(getComputedStyle(document.querySelector('.feed-hdr h1')).fontSize) : null,
            formInputs: [...document.querySelectorAll('.form-field input:not([type="checkbox"]), .form-field select')].filter(visible).map(el => parseFloat(getComputedStyle(el).fontSize))
          };
        });
        if (process.env.ORIGEN_TYPOGRAPHY_SCREENSHOT && width === 1366 && lang === 'es' && route === 'feed') {
          await page.screenshot({ path: process.env.ORIGEN_TYPOGRAPHY_SCREENSHOT, fullPage: true });
        }
        const context = `${width}px ${lang} #${route}`;
        if (result.width > result.viewport + 2) console.error(await page.evaluate(() => [...document.querySelectorAll('#main-content *')].filter(el => el.getBoundingClientRect().right > innerWidth + 2).slice(0, 12).map(el => ({cls:el.className, w:el.getBoundingClientRect().width, right:el.getBoundingClientRect().right}))));
        assert.ok(result.width <= result.viewport + 2, `${context}: page overflows (${result.width})`);
        for (const button of result.buttons) {
          assert.ok(button.size >= 15 && button.height >= 44, `${context}: small control ${JSON.stringify(button)}`);
          assert.ok(!button.overflow, `${context}: clipped button ${JSON.stringify(button)}`);
        }
        for (const size of result.formInputs) assert.ok(size >= 16, `${context}: small input`);
        if (route === 'feed') assert.ok(result.feedTitle, `${context}: feed did not render`);
        if (result.feedTitle) assert.ok(result.feedTitle >= 32, `${context}: small feed title`);
      }
    }
    // Browser text preferences must enlarge rem-based copy without breaking forms.
    await page.goto(baseURL + '#login', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => { document.documentElement.style.fontSize = '20px'; });
    await page.waitForTimeout(70);
    assert.ok(await page.locator('#login-form input[type="email"]').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 20), `${width}px: text preferences ignored`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), `${width}px: enlarged text overflow`);
    await page.close();
    console.log(`PASS responsive typography: ${width}px, ES/EN, home/feed/discovery/login/registration and enlarged text.`);
  }
} finally { await browser.close(); }
