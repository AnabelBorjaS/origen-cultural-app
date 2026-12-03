import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
const baseURL = process.env.ORIGEN_BASE_URL || 'http://127.0.0.1:4173/dist/';
const agent = '11111111-1111-4111-8111-111111111111';
const browser = await chromium.launch({ headless: true });
try {
  for (const lang of ['es', 'en']) {
    const page = await browser.newPage({ viewport: { width: 1024, height: 900 } });
    await page.addInitScript(lang => localStorage.setItem('origen-lang', lang), lang);
    await page.route('https://**/*', route => route.abort());
    await page.route('**/supabase-client.js', route => route.fulfill({ contentType: 'application/javascript', body: `
      const explorer = { id:'22222222-2222-4222-8222-222222222222', name:'QA Explorer', accountType:'explorer', role:'explorer', categories:[], links:{} };
      const agent = '${agent}', cp = '33333333-3333-4333-8333-333333333333';
      const cache = { session:{user:explorer}, profile:explorer, culturalProfiles:[{id:cp,owner_id:agent,name:'QA Cultural Agent',slug:'qa-agent',status:'pending',is_published:true,tags:[],links:{}}], publicProfiles:[{id:agent,role:'creator',display_name:'QA Cultural Agent',categories:[],links:{}}], follows:[], favorites:[], posts:[], likes:[], saves:[], comments:[] };
      window.__socialQA = { writes:[], complete:null };
      const toggle = (field,id,expected) => new Promise(resolve => {
        if(expected !== explorer.id) throw Error('Unexpected initiating account');
        window.__socialQA.writes.push({field,id,expected});
        window.__socialQA.complete = () => {cache[field]=[id];resolve(true);};
      });
      window.ORIGEN_API = new Proxy({ cache, restoreSession:async()=>explorer, hasPasswordRecoverySession:()=>false,
        toggleFollow:(id,expected)=>toggle('follows',id,expected), toggleFavorite:(id,expected)=>toggle('favorites',id,expected)
      },{get:(object,key)=>key in object?object[key]:async()=>[]});
    ` }));
    await page.goto(baseURL + '#usuario/' + agent, { waitUntil: 'domcontentloaded' });
    const follow = page.locator('[data-fuser="' + agent + '"]').first();
    await follow.waitFor(); await follow.focus();
    await follow.evaluate(button => { button.click(); button.click(); });
    await page.waitForFunction(() => window.__socialQA.writes.length === 1);
    assert.equal(await follow.isDisabled(), true);
    assert.equal(await follow.getAttribute('aria-busy'), 'true');
    await page.evaluate(() => window.__socialQA.complete());
    await page.waitForFunction(() => document.querySelector('[data-fuser]')?.getAttribute('aria-pressed') === 'true');
    assert.equal((await follow.textContent()).trim(), lang === 'es' ? 'Siguiendo' : 'Following');
    assert.ok(await follow.evaluate(el => el === document.activeElement), 'Following retains keyboard focus');
    assert.equal(await follow.isEnabled(), true);
    await page.evaluate(() => { location.hash = '#explorar'; });
    const favorite = page.locator('[data-favorite="' + agent + '"]').first();
    await favorite.waitFor(); await favorite.focus();
    await favorite.evaluate(button => { button.click(); button.click(); });
    await page.waitForFunction(() => window.__socialQA.writes.length === 2);
    assert.equal(await favorite.isDisabled(), true);
    await page.evaluate(() => window.__socialQA.complete());
    await page.waitForFunction(agent => document.querySelector('[data-favorite="' + agent + '"]')?.getAttribute('aria-pressed') === 'true', agent);
    const saved = page.locator('[data-favorite="' + agent + '"]').first();
    assert.ok(await saved.evaluate(el => el === document.activeElement), 'Saving restores focus after the directory refresh');
    assert.equal(await saved.getAttribute('aria-label'), lang === 'es' ? 'Quitar perfil de guardados' : 'Remove saved cultural profile');
    assert.equal(await page.evaluate(() => window.__socialQA.writes.length), 2, 'One action per gesture burst');
    await page.close();
    console.log('PASS social browser ' + lang + ': follow/save pending state, duplicate gestures, confirmation and focus. Synthetic API only.');
  }
} finally { await browser.close(); }
