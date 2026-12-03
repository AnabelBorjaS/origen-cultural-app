import { chromium } from '@playwright/test';
import './responsive-typography.mjs';
import './cultural-social-browser.mjs';

const baseURL = process.env.ORIGEN_BASE_URL || 'http://127.0.0.1:4173/dist/';
const failures = [];
const note = (message) => console.log('[browser-qa]', message);
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

const browser = await chromium.launch({ headless: true });

async function desktopChecks() {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pageErrors = [];
  const consoleMessages = [];
  const requestFailures = [];
  const placeholderRequests = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', msg => {
    if (['warning','error'].includes(msg.type())) consoleMessages.push(`${msg.type()}: ${msg.text()}`);
  });
  page.on('requestfailed', request => requestFailures.push(`${request.url()} :: ${request.failure()?.errorText || 'failed'}`));
  page.on('request', request => {
    if (new URL(request.url()).hostname === 'unconfigured-staging.invalid') placeholderRequests.push(request.url());
  });

  await page.goto(baseURL + '#inicio', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => (document.querySelector('#main-content')?.innerText || '').trim().length > 40, null, { timeout: 20000 });

  check(await page.title() === 'Origen Cultural', 'Document title should be Origen Cultural');
  check(await page.locator('html').getAttribute('lang') === 'es', 'Default document language should be es');
  check(await page.locator('#main-content').innerText().then(t => t.trim().length > 40), 'Home should render meaningful content');
  check(placeholderRequests.length === 0,
    'Disconnected preview must render without requesting its placeholder backend');
  const desktopOffline = page.locator('#connection-status');
  check(await desktopOffline.isHidden(), 'Connection notice must be hidden when the browser reports online');
  await page.context().setOffline(true);
  await page.waitForFunction(() => !document.querySelector('#connection-status')?.hidden);
  check((await desktopOffline.innerText()).includes('sin conexión'),
    'Desktop offline notice should explain unavailable account and publishing features in Spanish');
  await page.context().setOffline(false);
  await page.waitForFunction(() => document.querySelector('#connection-status')?.hidden);
  check(await desktopOffline.isHidden(), 'Desktop offline notice should disappear after reconnection');

  await page.locator('#search-button').click();
  check(await page.locator('#search-dialog').evaluate(el => el.open === true), 'Search dialog should open');
  check(await page.locator('#global-search').getAttribute('aria-label') === 'Buscar cultura viva', 'Search input should have an accessible name');
  await page.keyboard.press('Escape');

  await page.evaluate(() => { location.hash = '#confianza'; });
  await page.waitForSelector('#main-content h1');
  check((await page.locator('#main-content h1').innerText()).includes('Centro de confianza'), 'Trust Center route should render');
  check(await page.locator('#main-content').innerText().then(t => t.includes('v1.2')), 'Trust Center should expose legal version v1.2');

  await page.locator('#language-toggle').click();
  await page.waitForFunction(() => document.documentElement.lang === 'en');
  check(await page.locator('html').getAttribute('lang') === 'en', 'Language toggle should update html lang to en');
  check((await page.locator('#language-toggle .lang-active').innerText()).trim() === 'EN',
    'Language control should visibly mark English as the selected language');
  await page.context().setOffline(true);
  await page.waitForFunction(() => !document.querySelector('#connection-status')?.hidden);
  check((await page.locator('#connection-status').innerText()).includes('You appear to be offline.'),
    'Offline notice must follow the active English language');
  await page.context().setOffline(false);
  await page.waitForFunction(() => document.querySelector('#connection-status')?.hidden);

  check(await page.evaluate(() => localStorage.getItem('origen-lang')) === 'en', 'English preference should persist in localStorage');
  check(await page.locator('#report-dialog').getAttribute('aria-labelledby') === 'report-title', 'Report dialog should expose an accessible title relationship');
  const reportValues = await page.locator('#report-reason option').evaluateAll(options => options.map(option => option.value));
  check(['cultural_rights','harassment','impersonation','spam','copyright','other'].every(value => reportValues.includes(value)), 'Report dialog should expose canonical moderation reason codes');
  check((await page.locator('#report-submit').innerText()).trim() === 'Submit report', 'Report dialog controls should follow active English locale');
  await page.waitForLoadState('load');
  const swAudit = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return { supported:false };

    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const privateStaging = window.ORIGEN_CONFIG?.disableServiceWorker === true;
    let registration = await navigator.serviceWorker.getRegistration();
    const appRegistered = !!registration;
    let manualRegisterError = '';

    // Never manually install a worker in an access-controlled staging build:
    // the application intentionally unregisters it and clears all PWA caches.
    if (!registration && !privateStaging) {
      try {
        registration = await navigator.serviceWorker.register('service-worker.js');
      } catch (error) {
        manualRegisterError = String(error?.message || error);
      }
    }

    if (registration) {
      for (let i = 0; i < 100 && !registration.active; i += 1) {
        await wait(100);
        registration = await navigator.serviceWorker.getRegistration();
        if (!registration) break;
      }
    }

    const names = await caches.keys();
    const entries = [];
    for (const name of names) {
      const cache = await caches.open(name);
      const requests = await cache.keys();
      for (const request of requests) entries.push({ cache: name, url: request.url });
    }

    return {
      supported: true,
      privateStaging,
      appRegistered,
      manualRegisterError,
      registration: registration ? {
        scope: registration.scope,
        active: registration.active?.state || null,
        waiting: registration.waiting?.state || null,
        installing: registration.installing?.state || null
      } : null,
      names,
      entries,
      origin: location.origin
    };
  });

  check(swAudit.supported, 'Browser should support service workers');
  if (swAudit.privateStaging) {
    check(!swAudit.appRegistered && !swAudit.registration,
      'Private staging must not register a service worker. Diagnostics: ' + JSON.stringify(swAudit));
    check(!swAudit.names.some(name => name.startsWith('origen-cultural-v')),
      'Private staging must not retain any ORIGEN offline PWA caches');
    check(swAudit.entries.length === 0,
      'Fresh private staging should not cache its protected static assets');
  } else {
    // Public/local builds can still work offline; staging MUST NOT.
    check(swAudit.appRegistered, 'Public ORIGEN should register its service worker from app.js. Diagnostics: ' + JSON.stringify(swAudit));
    check(swAudit.registration?.active === 'activated', 'Public service worker should activate. Diagnostics: ' + JSON.stringify(swAudit));
    check(swAudit.names.includes('origen-cultural-v8'), 'Public service worker should create origen-cultural-v8 cache. Diagnostics: ' + JSON.stringify(swAudit));
    check(swAudit.entries.length > 0, 'Public service worker cache should contain static assets');
    check(swAudit.entries.every(entry => new URL(entry.url).origin === swAudit.origin), 'Service worker cache must contain same-origin URLs only');
    check(swAudit.entries.every(entry => !/supabase\.co|cdn\.jsdelivr\.net|\/auth\//i.test(entry.url)), 'Service worker cache must not contain Supabase/CDN/Auth responses');
    check(swAudit.entries.every(entry => !/\/(?:supabase-client|runtime-config)\.js(?:[?#]|$)/i.test(entry.url)),
      'Service worker must never cache old Supabase backend code or runtime configuration');
  }
  // Force a normal network request while the service worker is installed.
  // Neither security file may enter Cache Storage as a side effect.
  await page.evaluate(async () => {
    await Promise.all(['supabase-client.js', 'runtime-config.js'].map(file =>
      fetch(file, { cache: 'reload' }).then(r => {
        if (!r.ok) throw new Error('Could not fetch security runtime for SW cache QA: '+file);
      })
    ));
  });
  const securityCacheEntries = await page.evaluate(async () => {
    const urls = [];
    for (const name of await caches.keys()) {
      const store = await caches.open(name);
      for (const req of await store.keys()) urls.push(req.url);
    }
    return urls.filter(url => /\/(?:supabase-client|runtime-config)\.js(?:[?#]|$)/i.test(url));
  });
  check(securityCacheEntries.length === 0,
    'Security runtime must remain uncached after explicit network fetch: ' + securityCacheEntries.join(', '));
  await page.evaluate(() => { location.hash = '#login'; });
  await page.waitForSelector('#login-form');
  const loginLabels = await page.locator('#login-form input').evaluateAll(inputs =>
    inputs.map(input => [...input.labels].map(label => label.textContent.trim()).join(' '))
  );
  check(loginLabels.some(label => label.includes('Email address')), 'Login email input should have an English programmatic label');
  check(loginLabels.some(label => label.includes('Password')), 'Login password input should have an English programmatic label');

  check(pageErrors.length === 0, 'Desktop page should have no uncaught JavaScript errors: ' + pageErrors.join(' | '));
  if (failures.length) {
    note('Desktop console diagnostics: ' + JSON.stringify(consoleMessages));
    note('Desktop request failures: ' + JSON.stringify(requestFailures));
  }
  await page.close();
}

async function stagingAuthRedirectChecks() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  // Simulate a local app build explicitly connected to the Staging backend.
  // This must not make network calls or send test email.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'ORIGEN_CONFIG', {
      configurable: false,
      writable: false,
      value: Object.freeze({
        stagingBackendConnected: true,
        disableServiceWorker: true,
        turnstileSiteKey: ''
      })
    });
  });

  try {
    await page.goto(baseURL + '#inicio', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => typeof window.ORIGEN_API?.authRedirect === 'function', null, { timeout: 10000 });
    const redirects = await page.evaluate(() => ({
      confirmation: window.ORIGEN_API.authRedirect('#login'),
      recovery: window.ORIGEN_API.authRedirect('#restablecer')
    }));
    check(redirects.confirmation === 'https://origen-cultural-staging.pages.dev/',
      'Staging confirmation callback must reserve its fragment for Supabase');
    check(redirects.recovery === 'https://origen-cultural-staging.pages.dev/',
      'Staging recovery callback must reserve its fragment for Supabase');
  } finally {
    await page.close();
  }
}

async function mobileChecks() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));

  await page.goto(baseURL + '#inicio', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => (document.querySelector('#main-content')?.innerText || '').trim().length > 40, null, { timeout: 20000 });
  await page.waitForSelector('#menu-button');
  check(await page.locator('.bottom-nav a').count() === 5,
    'Mobile website must have five social navigation destinations');
  check(await page.locator('.bottom-nav a[data-route-link="mundo"]').getAttribute('href') === '#mundo',
    'Mobile social navigation must include interactive Cultural World');
  check(await page.locator('.bottom-nav a[data-route-link="registro"]').getAttribute('href') === '#registro',
    'Guest creation action must open real registration route');
  check(await page.locator('.bottom-nav a[data-route-link="login"]').getAttribute('href') === '#login',
    'Guest profile action must open real sign-in route');


  await page.locator('#menu-button').click();
  await page.waitForFunction(() => document.activeElement?.id === 'close-menu');
  check(await page.locator('#menu-button').getAttribute('aria-expanded') === 'true', 'Menu button should expose expanded state');
  check(await page.locator('#mobile-drawer').getAttribute('aria-hidden') === 'false', 'Mobile drawer should become visible');
  check(await page.locator('#close-menu').evaluate(el => document.activeElement === el), 'Focus should move into opened drawer');

  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.querySelector('#menu-button')?.getAttribute('aria-expanded') === 'false');
  check(await page.locator('#mobile-drawer').getAttribute('aria-hidden') === 'true', 'Closed drawer should be hidden from assistive tech');
  check(await page.locator('#menu-button').evaluate(el => document.activeElement === el), 'Focus should return to menu opener');

  await page.context().setOffline(true);
  await page.waitForFunction(() => !document.querySelector('#connection-status')?.hidden);
  check(await page.locator('#connection-status').isVisible(),
    'Mobile offline warning should remain visible without obscuring navigation');
  check(await page.locator('#connection-status').evaluate(el => el.scrollWidth <= el.clientWidth + 1),
    'Mobile connectivity message must not overflow horizontally');
  await page.context().setOffline(false);
  await page.waitForFunction(() => document.querySelector('#connection-status')?.hidden);

  await page.evaluate(() => { location.hash = '#registro'; });
  await page.waitForSelector('.auth-card');
  check(await page.locator('.auth-card').innerText().then(t => t.includes('Agente Cultural')), 'Registration should render Cultural Agent option');
  check(await page.locator('.auth-card').innerText().then(t => t.includes('Explorador Cultural')), 'Registration should render Cultural Explorer option');

  // Cultural Agent onboarding from a real 390px mobile viewport, without
  // signing up or making authenticated Supabase write requests.
  await page.locator('[data-atype="creator"]').click();
  await page.locator('#reg-next').click();
  await page.waitForFunction(() => window.ORIGEN_LOCATIONS?.ready === true, null, { timeout: 20000 });
  const country = page.locator('#reg-basic [name="country"]');
  const city = page.locator('#reg-basic [name="cityGeonameId"]');
  const countrySearch = page.locator('#location-country-search');
  const citySearch = page.locator('#location-city-search');
  // Enter selects a suggestion without leaking to the wizard's Enter-to-next
  // listener; it must also work when the user has not arrowed through options.
  await countrySearch.fill('Australia');
  await page.getByRole('option', { name: 'Australia', exact: true }).waitFor();
  await countrySearch.press('Enter');
  check(await country.inputValue() === 'Australia', 'Country search Enter should select Australia');
  check(/(?:paso|step)\s+2\b/i.test(await page.locator('.wizard-label').innerText()),
    'Country suggestion Enter must not advance the registration wizard');
  await citySearch.fill('Brisbane');
  const brisbaneOption = page.locator('#location-city-options [role="option"]').filter({ hasText: /^Brisbane/ }).first();
  check(await brisbaneOption.count() > 0, 'City search should find Brisbane after selecting Australia');
  await citySearch.press('Enter');
  check(Boolean(await city.inputValue()), 'City search Enter should retain the selected Brisbane geoname ID');
  check((await citySearch.inputValue()).startsWith('Brisbane'), 'City search should show the selected Brisbane city');
  check(/(?:paso|step)\s+2\b/i.test(await page.locator('.wizard-label').innerText()),
    'City suggestion Enter must not advance the registration wizard');

  await page.locator('#reg-basic [name="name"]').fill('Artisana Yaruquí');
  await page.locator('#reg-basic [name="email"]').fill('piloto@qa.invalid');
  const password = page.locator('#reg-basic [name="password"]');
  await password.fill('ExampleSecure2026!');
  await page.locator('#reg-basic [name="passwordConfirm"]').fill('ExampleSecure2026!');
  // A mismatched edit creates a field error. Restoring the original password
  // must clear that error without forcing users to retype confirmation.
  await password.fill('DifferentSecure2026!');
  await page.locator('#reg-next').click();
  check(/(?:paso|step)\s+2\b/i.test(await page.locator('.wizard-label').innerText()),
    'Mismatched password must not advance registration');
  await password.fill('ExampleSecure2026!');
  await password.press('Enter');
  await page.locator('#reg-avatar-input').waitFor({ state: 'attached', timeout: 8000 });
  check((await page.locator('.upload-section > .profile-media-notice').innerText()).includes('todavía no la guarda'), 'Signup must clearly distinguish selected images from saved images');
  const currentSignupStep = await page.locator('.wizard-label').innerText();
  check(/(?:paso|step)\s+3\b/i.test(currentSignupStep),
    'Pressing Enter in mobile signup should advance to step 3 (actual: ' + currentSignupStep + ')');

  await page.locator('#reg-back').click();
  check(await page.locator('#reg-basic [name="name"]').inputValue() === 'Artisana Yaruquí',
    'Returning from photo step must retain the mobile creator name');
  check(await page.locator('#reg-basic [name="password"]').inputValue() === 'ExampleSecure2026!',
    'Returning to basic step should not force retyping the password mid-wizard');
  check(await country.inputValue() === 'Australia',
    'Returning from photo step must retain the creator country');
  check((await citySearch.inputValue()).startsWith('Brisbane'),
    'Returning from photo step must retain the creator city');
  await page.locator('#reg-basic [name="passwordConfirm"]').fill('ExampleSecure2026!');
  await page.locator('#reg-next').click();

  await page.locator('#reg-avatar-input').setInputFiles({
    name: 'not-an-image.pdf', mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.7 sample')
  });
  check((await page.locator('#reg-error').innerText()).includes('Formato no permitido'),
    'Invalid registration avatar must be rejected immediately');
  check(await page.locator('#reg-avatar-zone img').count() === 0,
    'Rejected avatar must not create a misleading preview');
  await page.locator('#reg-avatar-input').setInputFiles({
    name: 'artisan-portrait.jpg', mimeType: 'image/jpeg',
    buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9])
  });
  check(await page.locator('#reg-avatar-zone img').count() === 1,
    'Valid optional avatar should preview on mobile');
  await page.locator('#reg-next').click();

  await page.locator('#reg-story [name="story"]').fill('Un oficio que aprendimos de nuestras mayores.');
  await page.locator('#reg-story [name="providerHeadline"]').fill('Tejidos tradicionales de Yaruquí');
  await page.locator('#reg-story [name="services"]').fill('Talleres, Demostraciones');
  await page.locator('[data-cat="Artesanía y tradición"]').click();
  await page.locator('#reg-back').click();
  await page.locator('#reg-next').click();
  check(await page.locator('#reg-story [name="story"]').inputValue() === 'Un oficio que aprendimos de nuestras mayores.',
    'Going back to photo step must not erase an unsaved cultural story');
  check(await page.locator('#reg-story [name="services"]').inputValue() === 'Talleres, Demostraciones',
    'Creator offerings must survive back and next');
  check(await page.locator('[data-cat="Artesanía y tradición"]').getAttribute('aria-pressed') === 'true',
    'Canonical cultural category selection must persist across wizard steps');
  await page.locator('#reg-next').click();
  await page.locator('#reg-social [name="instagram"]').fill('@tejidosyaruqui');
  await page.locator('#reg-social [name="acceptedLegal"]').check();
  await page.locator('#reg-back').click();
  await page.locator('#reg-next').click();
  check(await page.locator('#reg-social [name="instagram"]').inputValue() === '@tejidosyaruqui',
    'Mobile creator social link must persist when revisiting legal step');
  check(await page.locator('#reg-social [name="acceptedLegal"]').isChecked(),
    'Explicit user-ticked legal acceptance must stay checked after going back');

  // Real-browser regression: reading legal terms must not navigate away from
  // or erase the partially completed multi-step mobile registration wizard.
  const legalLink = page.locator('#reg-social .legal-consent a[href="#confianza"]');
  check(await legalLink.getAttribute('target') === '_blank',
    'Trust Center review link must open a separate tab');
  check(await legalLink.getAttribute('rel') === 'noopener noreferrer',
    'Legal review link must not expose the original signup tab via window.opener');
  const [trustTab] = await Promise.all([
    page.waitForEvent('popup', { timeout: 10000 }),
    legalLink.click()
  ]);
  await trustTab.waitForSelector('#main-content h1', { timeout: 10000 });
  check((await trustTab.locator('#main-content h1').innerText()).includes('Centro de confianza'),
    'Opening legal review should show the Trust Center in a new tab');
  check(await page.evaluate(() => location.hash === '#registro'),
    'Opening legal review must keep the original registration route intact');
  check(await page.locator('#reg-social [name="instagram"]').inputValue() === '@tejidosyaruqui',
    'Legal review must not discard social links entered in mobile registration');
  check(await page.locator('#reg-social [name="acceptedLegal"]').isChecked(),
    'Legal review must preserve the explicit consent checkbox without resetting it');
  await trustTab.close();

  check((await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)),
    'Mobile signup must not overflow viewport horizontally');

  check(pageErrors.length === 0, 'Mobile page should have no uncaught JavaScript errors: ' + pageErrors.join(' | '));
  await page.close();
}


async function roleChecks(role) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  await page.addInitScript(({ role }) => {
    const id = role === 'creator'
      ? '11111111-1111-1111-1111-111111111111'
      : '22222222-2222-2222-2222-222222222222';
    const profile = {
      id,
      role,
      display_name: role === 'creator' ? 'QA Cultural Agent' : 'QA Cultural Explorer',
      location: 'QA Territory',
      story: '',
      categories: [],
      links: {},
      avatar_url: null,
      cover_url: null
    };
    const normalized = {
      id,
      email: role + '@qa.invalid',
      name: profile.display_name,
      accountType: role,
      role,
      location: profile.location,
      story: '',
      categories: [],
      links: {},
      avatar: null,
      cover: null,
      providerHeadline: '',
      services: [],
      serviceDescription: ''
    };

    let currentApi;
    window.__postSafetyQA = { uploads: 0, writes: 0, payload: null };
    Object.defineProperty(window, 'ORIGEN_API', {
      configurable: true,
      get() { return currentApi; },
      set(api) {
        currentApi = api;
        // Isolated synthetic legacy submission: runtime defaults to NO-GO,
        // but this mock keeps rights/declaration UI tests deterministic.
        api.culturalPublishingReady = role === 'creator';
        api.upload = async () => {
          window.__postSafetyQA.uploads++;
          return 'https://xwkjvoyicrrwjybjolld.supabase.co/storage/v1/object/public/post-media/qa/preview.webm';
        };
        api.createPost = async payload => {
          window.__postSafetyQA.writes++;
          window.__postSafetyQA.payload = payload;
          return { id: 'qa-post' };
        };
        const prime = () => {
          api.cache.session = { user: { id, email: normalized.email } };
          api.cache.profile = profile;
          api.cache.culturalProfiles = [];
          api.cache.publicProfiles = [];
          api.cache.posts = [];
          api.cache.follows = [];
          api.cache.favorites = [];
          api.cache.likes = [];
          api.cache.saves = [];
          api.cache.comments = [];
        };
        prime();
        api.restoreSession = async () => { prime(); return normalized; };
        api.listCulturalProfiles = async () => { api.cache.culturalProfiles = []; return []; };
        api.listPublicProfiles = async () => { api.cache.publicProfiles = []; return []; };
        api.ensureCreatorCulturalProfile = async () => null;
        api.myFollows = async () => { api.cache.follows = []; return []; };
        api.myFavorites = async () => { api.cache.favorites = []; return []; };
        api.listPosts = async () => { api.cache.posts = []; return []; };
        api.loadPostInteractions = async () => {
          api.cache.likes = [];
          api.cache.saves = [];
          api.cache.comments = [];
        };
      }
    });
  }, { role });

  await page.goto(baseURL + '#editar-perfil', { waitUntil: 'domcontentloaded' });
  for (const lang of ['es', 'en']) {
    await page.evaluate(lang => localStorage.setItem('origen-lang', lang), lang);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#edit-form').waitFor();
    const story = page.locator('#edit-form [name="story"]');
    const prompt = await story.getAttribute('placeholder');
    check(role === 'explorer'
      ? /interesan|interest/.test(prompt) && !/represent/.test(prompt)
      : /tradici|tradition/.test(prompt), 'Profile prompts must match ' + role + ' in ' + lang);
    check(await page.locator('#edit-form [name="providerHeadline"]').count() === (role === 'creator' ? 1 : 0),
      'Only Cultural Agents receive professional offering fields (' + lang + ')');
    check(await page.locator('#edit-form [name="role"], #edit-form [name="accountType"]').count() === 0,
      'Profile editing must not offer a role promotion control');
    check((await page.locator('.role-profile-summary').innerText()).includes(role === 'explorer'
      ? (lang === 'es' ? 'No necesitas representar' : 'do not need to represent')
      : (lang === 'es' ? 'no implica verificación' : 'does not imply verification')),
      'Role guidance distinguishes personal exploration from unverified cultural activity');
  }
  await page.evaluate(() => localStorage.setItem('origen-lang', 'es'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.goto(baseURL + '#crear', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => (document.querySelector('#main-content')?.innerText || '').trim().length > 20, null, { timeout: 20000 });

  if (role === 'explorer') {
    check(await page.locator('#create-form').count() === 1, 'Explorer should receive the cultural discovery post composer');
    check(await page.locator('.desktop-nav a[href="#crear"]').count() === 1, 'Explorer desktop navigation should expose Create');
    check(await page.locator('.mobile-drawer a[href="#crear"]').count() === 1, 'Explorer mobile navigation should expose Create');
    check(await page.locator('[data-ctype="photo"]').count() === 1 && await page.locator('[data-ctype="carousel"]').count() === 1 && await page.locator('[data-ctype="video"]').count() === 1, 'Explorer can prepare photo, carousel and short-video posts');
    check(await page.locator('[data-ctype="text"]').count() === 0, 'Explorer composer stays focused on photo and video discovery posts');
    check(await page.locator('#create-form [name="contentPurpose"] option').evaluateAll(options => options.map(o => o.value).join(',')) === 'agent_discovery,explorer_experience', 'Explorer purpose is limited to agent discovery or personal cultural experience');
    check(await page.locator('#post-publication-paused').innerText().then(t => t.includes('todos los perfiles')), 'Explorer composer clearly says real publishing is paused for every account type');
  } else {
    await page.waitForSelector('#create-form');
    check(await page.locator('#create-form').count() === 1, 'Cultural Agent should receive the create-post form');
    check(await page.locator('.desktop-nav a[href="#crear"]').count() === 1, 'Cultural Agent desktop navigation should expose Create');
    check(await page.locator('[data-ctype="text"]').count() === 0, 'Cultural Agent should not receive a text-only post type');

    // A live preview must not destroy the text input when the creator pauses.
    const title = page.locator('#create-form [name="title"]');
    await title.fill('Memoria del tejido');
    await page.waitForTimeout(460);
    check(await title.evaluate(el => el === document.activeElement),
      'Typing pause must retain title focus instead of re-rendering the form');
    await page.keyboard.type(' en Ecuador');
    check(await title.inputValue() === 'Memoria del tejido en Ecuador',
      'Cultural Agent must be able to keep writing after preview refresh');

    const story = page.locator('#create-form [name="description"]');
    await story.fill('Una historia de nuestras raíces.');
    await page.waitForTimeout(460);
    check(await story.evaluate(el => el === document.activeElement),
      'Typing pause must retain cultural story textarea focus');
    check((await page.locator('#create-live-preview').innerText()).includes('Una historia de nuestras raíces.'),
      'Non-destructive live preview should update with cultural story');

    // Video uploads must display a playable element, not a broken img tag.
    await page.locator('[data-ctype="video"]').click();
    await page.locator('#post-media-input').setInputFiles({
      name: 'qa-culture.webm', mimeType: 'video/webm',
      buffer: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f])
    });
    check(await page.locator('#post-media-zone video[controls]').count() === 1,
      'Video upload should display video controls in upload preview');
    check(await page.locator('#create-live-preview video').count() === 1,
      'Video upload should display a video in live post preview');
    check(await page.locator('#post-media-zone img').count() === 0,
      'Video upload must not render a broken image thumbnail');
    await page.locator('#post-media-zone video').evaluate(video => {
      Object.defineProperty(video, 'duration', { configurable:true, value:91 });
      video.dispatchEvent(new Event('loadedmetadata'));
    });
    check(await page.locator('#post-video-duration-status').getAttribute('data-duration-valid') === 'false',
      'Video duration above 90 seconds is rejected in the local preview');
    await page.locator('#post-media-zone video').evaluate(video => {
      Object.defineProperty(video, 'duration', { configurable:true, value:60 });
      video.dispatchEvent(new Event('loadedmetadata'));
    });
    check(await page.locator('#post-video-duration-status').getAttribute('data-duration-valid') === 'true',
      'Video duration at or below 90 seconds passes the local preview check');
    check(await page.locator('#create-form [name="title"]').inputValue() === 'Memoria del tejido en Ecuador',
      'Switching media type must preserve the unsaved cultural story title');

    const pickerTriggers = await page.evaluate(() => {
      const input = document.getElementById('post-media-input');
      let calls = 0;
      input.click = () => { calls++; };
      document.querySelector('#post-media-zone video')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return calls;
    });
    check(pickerTriggers === 0, 'Interacting with video playback must not open the file chooser');

    // Publishing declarations must be explicit, per draft, before any upload.
    const rights = page.locator('#create-form [name="rightsAcknowledged"]');
    const cultural = page.locator('#create-form [name="culturalAcknowledged"]');
    const audioRights = page.locator('#create-form [name="audioRightsAcknowledged"]');
    const audioSource = page.locator('#create-form [name="audioRightsSource"]');
    const audioCredit = page.locator('#create-form [name="audioAttribution"]');
    check(await rights.count() === 1 && await cultural.count() === 1 && await audioRights.count() === 1,
      'Creator needs independent content, cultural and video-audio declarations');
    await page.locator('#create-form button[type="submit"]').click();
    check(await page.evaluate(() => window.__postSafetyQA.uploads) === 0,
      'Native required validation prevents upload without consent');
    await rights.check();
    await page.locator('#create-form button[type="submit"]').click();
    check(await page.evaluate(() => window.__postSafetyQA.uploads) === 0,
      'One declaration cannot authorize media upload');
    await cultural.check();
    await page.locator('#create-form button[type="submit"]').click();
    check(await page.evaluate(() => window.__postSafetyQA.uploads) === 0,
      'Video upload remains blocked until audio rights are declared');

    // Replacing any part of the content must invalidate prior declarations.
    await story.fill('Una historia ampliada y revisada.');
    check(!await rights.isChecked() && !await cultural.isChecked(),
      'Changing cultural story invalidates both prior declarations');
    await rights.check();
    await cultural.check();
    await page.locator('#post-media-input').setInputFiles({
      name: 'updated-culture.webm', mimeType: 'video/webm',
      buffer: Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0xa0])
    });
    await page.locator('#post-media-zone video').evaluate(video => {
      Object.defineProperty(video, 'duration', { configurable:true, value:60 });
      video.dispatchEvent(new Event('loadedmetadata'));
    });
    check(await page.locator('#post-video-duration-status').getAttribute('data-duration-valid') === 'true',
      'Replacement video duration is re-verified before publication');
    check(!await rights.isChecked() && !await cultural.isChecked(),
      'Replacing attached video invalidates both prior declarations');

    await audioSource.selectOption('licensed');
    await audioCredit.fill('Andean Cultural Ensemble — Traditional Song');
    check(!await rights.isChecked() && !await cultural.isChecked() && !await audioRights.isChecked(),
      'Changing the audio declaration invalidates previous acknowledgements');
    await page.locator('#create-form button[type="submit"]').click();
    check(await page.evaluate(() => window.__postSafetyQA.uploads) === 0,
      'Licensed video remains blocked until the separate audio acknowledgement is checked');
    await rights.check();
    await cultural.check();
    await audioRights.check();
    await page.locator('#create-form button[type="submit"]').click();
    await page.waitForFunction(() => window.__postSafetyQA.writes === 1, null, { timeout: 12000 });
    const safety = await page.evaluate(() => window.__postSafetyQA);
    check(safety.uploads === 1 && safety.writes === 1,
      'Completed declarations permit exactly one media upload and post');
    check(safety.payload?.rightsAcknowledged === true && safety.payload?.culturalAcknowledged === true,
      'The client API receives explicit permissions declarations');
    check(safety.payload?.audioRightsAcknowledged === true &&
      safety.payload?.audioRightsSource === 'licensed' &&
      safety.payload?.audioAttribution === 'Andean Cultural Ensemble — Traditional Song',
      'The client API receives the declared audio source and authorised public credit');

    // Real beta defaults to NO-GO while media approval is unavailable.
    // Simulate that configuration after the synthetic legacy UI exercise.
    await page.evaluate(() => {
      window.ORIGEN_API.culturalPublishingReady = false;
      location.hash = '#crear';
    });
    await page.waitForSelector('#post-publication-paused', {timeout: 12000});
    check(await page.locator('#create-form button[type="submit"]').isDisabled(),
      'Unreviewed cultural media must not be publishable from the form');
    const beforePaused = await page.evaluate(() => ({
      uploads:window.__postSafetyQA.uploads,writes:window.__postSafetyQA.writes
    }));
    const forcedPaused = await page.evaluate(async () => {
      const form=document.querySelector('#create-form');
      form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
      await Promise.resolve();
      return {uploads:window.__postSafetyQA.uploads,writes:window.__postSafetyQA.writes,
        message:document.querySelector('#post-safety-error')?.textContent||''};
    });
    check(forcedPaused.uploads===beforePaused.uploads && forcedPaused.writes===beforePaused.writes,
      'Programmatic submit while paused must not upload or write content');
    check(forcedPaused.message.includes('no está disponible'),
      'Paused publishing must explain failure instead of claiming success');

    // Mixed-media drafts use the genuine composer with synthetic in-memory files.
    // They must NEVER reach even the mock upload API, regardless of its status.
    await page.locator('[data-ctype="mixed"]').click();
    check(await page.locator('#create-form button[type="submit"]').isDisabled(),
      'Mixed photo/video format must never be sent before trusted backend support');
    await page.locator('#post-media-input').setInputFiles([
      { name: 'qa-textile.png', mimeType: 'image/png',
        buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==', 'base64') },
      { name: 'qa-culture.webm', mimeType: 'video/webm', buffer: Buffer.from([0x1a,0x45,0xdf,0xa3,0x9f]) }
    ]);
    check(await page.locator('#post-media-zone .preview-thumb').count() === 2,
      'One local mixed draft shows both photo and video thumbnails');
    check(await page.locator('#post-media-zone img').count() === 1 &&
          await page.locator('#post-media-zone video').count() === 1,
      'Image/video MIME types must render in their respective native players');
    check(await page.locator('#create-live-preview img').count() === 1,
      'Mixed draft initially previews its first photo');
    check(await page.locator('#create-form [name="audioRightsAcknowledged"]').count() === 1,
      'Mixed draft with video requires audio-rights acknowledgement');
    await page.locator('#create-live-preview .car-r').click();
    check(await page.locator('#create-live-preview video').count() === 1,
      'Mixed carousel switches to its video while preserving file order');
    await page.locator('#post-media-zone video').evaluate(video => {
      Object.defineProperty(video, 'duration', { configurable:true, value:91 });
      video.dispatchEvent(new Event('loadedmetadata'));
    });
    check(await page.locator('#post-video-duration-status').getAttribute('data-duration-valid') === 'false',
      'Mixed video over 90 seconds must be flagged as invalid');
    await page.locator('#post-media-zone video').evaluate(video => {
      Object.defineProperty(video, 'duration', { configurable:true, value:64 });
      video.dispatchEvent(new Event('loadedmetadata'));
    });
    check(await page.locator('#post-video-duration-status').getAttribute('data-duration-valid') === 'true',
      'Each mixed video must have verified duration at most 90 seconds');
    await page.locator('[data-move-media="1"][data-move-dir="-1"]').click();
    check(await page.locator('#post-media-zone .preview-thumb').first().locator('video').count() === 1,
      'Local mixed draft allows reordering a video before a photo');
    await page.locator('[data-rmidx="0"]').click();
    check(await page.locator('#post-media-zone .preview-thumb').count() === 1 &&
          await page.locator('#post-media-zone img').count() === 1,
      'Removing video leaves the valid photo thumbnail');
    check(await page.locator('#create-form [name="audioRightsAcknowledged"]').count() === 0,
      'Image-only mixed draft must not demand a video-audio declaration');
    await page.evaluate(() => { window.ORIGEN_API.culturalPublishingReady = true; });
    const beforeMixed = await page.evaluate(() => ({ ...window.__postSafetyQA }));
    const mixedAttempt = await page.evaluate(async () => {
      const form = document.getElementById('create-form');
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      return { uploads: window.__postSafetyQA.uploads, writes: window.__postSafetyQA.writes };
    });
    check(mixedAttempt.uploads === beforeMixed.uploads && mixedAttempt.writes === beforeMixed.writes,
      'Mixed preview must stay unpublished even if standard post backend is falsely marked ready');
    await page.evaluate(() => { window.ORIGEN_API.culturalPublishingReady = false; });

    // Signed-in report route must keep the current reporter identity,
    // canonical reason, target and details. This is a mocked server response.
    await page.evaluate(() => {
      const api = window.ORIGEN_API;
      const id = api.cache.session.user.id;
      api.cache.posts = [{
        id: 'qa-cultural-rights-post', authorId: id, type: 'photo', media: [],
        title: 'QA Cultural Story', description: 'A fictional weaving story.',
        timestamp: new Date().toISOString(), category: 'Artesanía', likes: 0
      }];
      window.__reportQA = { writes: 0, payload: null, expectedId: '' };
      api.report = async (payload, expectedId) => {
        window.__reportQA = { writes: 1, payload, expectedId };
        return { id: 'qa-report-id' };
      };
      location.hash = '#explorar';
    });
    await page.waitForSelector('#explore-grid', { timeout: 12000 });
    await page.evaluate(() => { location.hash = '#feed'; });
    const reportPost = page.locator('[data-report="qa-cultural-rights-post"]');
    await reportPost.waitFor({ timeout: 12000 });
    await reportPost.click();
    check(await page.locator('#report-dialog').evaluate(el => el.open),
      'Signed-in reporter can open the report modal from a post');
    await page.locator('#report-reason').selectOption('cultural_rights');
    await page.locator('#report-details').fill('Solicito revisión por conocimientos sensibles.');
    await page.locator('#report-submit').click();
    await page.waitForFunction(() => window.__reportQA.writes === 1, null, { timeout: 8000 });
    const reportQA = await page.evaluate(() => ({
      ...window.__reportQA, uid: window.ORIGEN_API.cache.session.user.id,
      dialogOpen: document.getElementById('report-dialog').open
    }));
    check(reportQA.expectedId === reportQA.uid,
      'Report must pass original signed-in account ID to API');
    check(reportQA.payload?.target_type === 'post' &&
      reportQA.payload?.target_id === 'qa-cultural-rights-post' &&
      reportQA.payload?.reason === 'cultural_rights',
      'Report sends the exact canonical target and reason');
    check(reportQA.payload?.details === 'Solicito revisión por conocimientos sensibles.',
      'Report preserves the submitted complaint context');
    check(reportQA.dialogOpen === false,
      'Report modal should close only after mocked submission succeeds');

    // A registered Agent must also open from the signed-in feed sidebar.
    const qaAgentId = '99999999-9999-4999-8999-999999999999';
    await page.evaluate(id => {
      window.ORIGEN_API.cache.publicProfiles = [{
        id, role: 'creator', display_name: 'QA Artisan',
        location: 'Yaruquí, Ecuador', categories: ['Artesanía y tradición'],
        links: {}, avatar_url: '', created_at: '2026-10-08'
      }];
      location.hash = '#explorar';
    }, qaAgentId);
    await page.locator('#explore-grid .creator-card').filter({ hasText: 'QA Artisan' }).waitFor({ timeout: 12000 });
    await page.evaluate(() => { location.hash = '#feed'; });
    const asideAgent = page.locator('.feed-aside .aside-row').filter({ hasText: 'QA Artisan' });
    await asideAgent.waitFor({ timeout: 12000 });
    const links = await asideAgent.locator('a[href^="#usuario/"]').evaluateAll(items => items.map(el => el.getAttribute('href')));
    check(links.length === 2 && links.every(href => href === '#usuario/' + qaAgentId),
      'Both feed sidebar links must open a registered Agent, not an editorial reference');
    check(await page.locator('.feed-hdr h1').innerText() === 'Feed cultural',
      'Authenticated desktop experience must present the cultural social feed');
    check(await page.locator('.feed-create-button[href="#crear"]').count() === 1,
      'Feed must give a clear, accessible path to the safe publication composer');
    check(await page.locator('.stories-row-heading').innerText().then(t => t.includes('Descubre perfiles culturales')),
      'Profile discovery strip must not pretend to be user-authored disappearing stories');
    check(await page.locator('.stories-row .story-item.is-reference').count() >= 3,
      'Seed reference profiles must be visibly differentiated from real accounts');
    check(await page.locator('.feed-aside .aside-reference-label').count() >= 2,
      'Sidebar must label editorial references instead of offering false follow actions');
    check(await page.locator('.feed-aside .aside-row').filter({ hasText: 'Pakarina' })
      .locator('[data-fuser]').count() === 0,
      'Unclaimed editorial reference must not expose a broken follow action');
    check(await page.locator('.post-card .post-context-chips').count() === 1,
      'Signed-in social post must separate cultural context from author and actions');
  }

  await page.close();
}

async function publicCulturalStoryChecks() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const postId = '11111111-1111-4111-8111-111111111111';
  const creatorId = '22222222-2222-4222-8222-222222222222';
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.addInitScript(({ postId, creatorId }) => {
    window.__storyQA = { reads: [], copied: '', exists: true, logins: 0, writes: 0 };
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true, value: { writeText: async url => { window.__storyQA.copied = url; } }
    });
    let currentApi;
    Object.defineProperty(window, 'ORIGEN_API', {
      configurable: true,
      get() { return currentApi; },
      set(api) {
        currentApi = api;
        api.restoreSession = async () => null;
        api.listPosts = async () => [];
        api.listCulturalProfiles = async () => [];
        api.myFollows = async () => [];
        api.myFavorites = async () => [];
        api.signIn = async () => {
          window.__storyQA.logins += 1;
          const id = '44444444-4444-4444-8444-444444444444';
          api.cache.session = { user: { id } };
          return { id, email: 'reader@qa.invalid', name: 'QA Explorer',
            role: 'explorer', accountType: 'explorer', categories: [], links: {} };
        };
        api.listPublicProfiles = async () => {
          api.cache.publicProfiles = [{
            id: creatorId, role: 'creator', display_name: 'Artesana de prueba',
            country: 'Ecuador', city: 'Yaruquí', bio: '', links: {},
            categories: ['Artesanía']
          }];
          return api.cache.publicProfiles;
        };
        api.listComments = async id => {
          api.cache.comments = [{
            id: 'story-comment-qa', post_id: id, user_id: creatorId,
            body: 'Gracias por compartir esta historia',
            created_at: new Date().toISOString()
          }];
          return api.cache.comments;
        };
        api.getPublicPost = async id => {
          window.__storyQA.reads.push(id);
          if (!window.__storyQA.exists || id !== postId) return null;
          return {
            id: postId, authorId: creatorId, type: 'carousel', title: 'Arte del tejido',
            description: 'Una historia de tejido, narrada con permiso.',
            timestamp: new Date().toISOString(), territory: 'Ecuador',
            media: ['assets/images/embroidery.jpg', 'assets/images/dance.jpg'],
            contentPurpose: 'education', tags: [], likes: 0, category: 'Artesanía'
          };
        };
      }
    });
  }, { postId, creatorId });

  try {
    await page.goto(baseURL + '#publicacion/' + postId, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator('#public-story-content .post-card').waitFor({ timeout: 18000 });
    check(await page.locator('#public-story-content .post-title').innerText() === 'Arte del tejido',
      'Anonymous visitor can read exact public cultural story without logging in');
    check(await page.locator('#public-story-content .post-author-info strong').innerText().then(t => t.includes('Artesana de prueba')),
      'Shared story keeps its Cultural Agent attribution');
    check(await page.locator('#public-story-content .post-desc').innerText().then(t => t.includes('con permiso')),
      'Shared story keeps cultural explanation and context');
    check(await page.locator('#public-story-content .post-author-link').getAttribute('href') === '#usuario/' + creatorId,
      'Shared story links to its creator profile');
    check(await page.locator('#public-story-content .post-title a').getAttribute('href') === '#publicacion/' + postId,
      'Story title links to its own permanent route');

    // The shared post does NOT appear in the paginated feed.
    check((await page.locator('#public-story-content .car-count').innerText()).trim() === '1 / 2',
      'Standalone carousel should start at the first image');
    await page.locator('#public-story-content [data-cdir="1"]').click();
    check((await page.locator('#public-story-content .car-count').innerText()).trim() === '2 / 2',
      'Standalone carousel can advance without loading the feed');
    await page.locator('#public-story-content [data-cdir="-1"]').click();
    check((await page.locator('#public-story-content .car-count').innerText()).trim() === '1 / 2',
      'Standalone carousel retains working buttons after rerender');

    await page.locator('#public-story-content [data-share]').click();
    await page.waitForFunction(() => !!window.__storyQA.copied, null, { timeout: 6000 });
    const copied = await page.evaluate(() => window.__storyQA.copied);
    check(copied.endsWith('#publicacion/' + postId) && !copied.includes('#feed'),
      'Share action copies URL for the exact post, not generic feed');

    await page.locator('#public-story-content [data-tcoms]').click();
    await page.locator('#public-story-content .com-bubble').waitFor({ timeout: 7000 });
    check((await page.locator('#public-story-content .com-bubble').innerText()).includes('Gracias por compartir'),
      'Comments can be opened on a permalink not present in the paginated feed cache');

    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      'Public story must not overflow mobile viewport');

    await page.evaluate(() => { document.getElementById('language-toggle').click(); });
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    check((await page.locator('#main-content h1').innerText()).includes('A story to discover'),
      'Public story works in English');

    const storyCTA = page.locator('#public-story-content [data-story-login]');
    check(await storyCTA.count() === 1,
      'Anonymous cultural story should offer optional sign-in after attribution and context');
    check((await page.locator('.public-story-join').innerText()).includes('Reading does not require an account.'),
      'Shared stories clearly remain readable without registration');
    await storyCTA.click();
    await page.waitForFunction(() => location.hash === '#login');
    await page.locator('#login-form [name="email"]').fill('reader@qa.invalid');
    await page.locator('#login-form [name="password"]').fill('ExamplePassword2026!');
    await page.locator('#login-form button[type="submit"]').click();
    await page.waitForFunction(id => location.hash === '#publicacion/' + id, postId, { timeout: 12000 });
    await page.locator('#public-story-content .post-card').waitFor({ timeout: 12000 });
    check((await page.locator('#public-story-content .post-title').innerText()) === 'Arte del tejido',
      'Signing in from an exact shared story returns to that same story, not the generic feed');
    check(await page.locator('#public-story-content [data-save]').count() === 1,
      'Authenticated visitors can choose whether to save the shared story');
    check(await page.locator('#public-story-content [data-fuser]').count() === 1,
      'Authenticated visitors can choose whether to follow the Cultural Agent');
    const authCheck = await page.evaluate(() => ({...window.__storyQA}));
    check(authCheck.logins === 1 && authCheck.writes === 0,
      'Signing in from a cultural permalink does not automatically follow, save or write post interactions');
    check(await page.locator('#public-story-content [data-story-login]').count() === 0,
      'Guest-only sign-in prompt disappears for signed-in readers');

    await page.evaluate(() => { window.__storyQA.exists = false; location.hash = '#publicacion/33333333-3333-4333-8333-333333333333'; });
    await page.locator('#public-story-content .empty-feed').waitFor({ timeout: 10000 });
    check((await page.locator('#public-story-content').innerText()).includes('Story unavailable'),
      'Missing/unpublished post route does not show previous story');
    check(!await page.locator('#public-story-content .post-card').count(),
      'No stale story remains visible after post becomes unavailable');

    await page.evaluate(() => { location.hash = '#publicacion/javascript:alert(1)'; });
    await page.waitForFunction(() => (document.querySelector('#public-story-content')?.innerText || '').includes('Story unavailable'));
    check(!await page.locator('#public-story-content .post-card').count(),
      'Malformed permalink does not display cultural content');
    check(pageErrors.length === 0, 'Public cultural story has no uncaught browser errors: ' + pageErrors.join(' | '));
  } catch (error) {
    failures.push('Public cultural story regression: ' + (error?.message || error));
  } finally {
    await page.close();
  }
}

async function publicRightsReviewChecks() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  try {
    await page.goto(baseURL + '#solicitar-revision/post/qa-culture-post', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator('#rights-review-form').waitFor({ timeout: 15000 });
    check((await page.locator('#main-content h1').innerText()).includes('Solicitar revisión'),
      'Unauthenticated visitor should see public review request form');
    check((await page.locator('#rights-reference').inputValue()) === 'post: qa-culture-post',
      'Linked post ID should prefill the human support reference');
    check(await page.locator('#rights-email-ready').isHidden(),
      'Review request must not falsely claim email was sent');
    check(!await page.locator('#rights-email-link').getAttribute('href'),
      'No active email sending action exists until user prepares their request');

    await page.locator('#rights-reason').selectOption('cultural_knowledge');
    await page.locator('#rights-description').fill('Este contenido comparte un conocimiento comunitario sin autorización.');
    await page.locator('#rights-review-form button[type="submit"]').click();
    await page.locator('#rights-email-ready:visible').waitFor({ timeout: 5000 });
    const link = await page.locator('#rights-email-link').getAttribute('href');
    const email = new URL(link);
    const body = email.searchParams.get('body') || '';
    check(link.startsWith('mailto:info.origencultural@gmail.com?'),
      'Prepared review request must use only the official ORIGEN contact address');
    check(body.includes('qa-culture-post') && body.includes('Cultural knowledge') && body.includes('comunitario sin autorización'),
      'Prepared email should contain selected reason, accurate reference, and complaint details');
    check((await page.locator('#rights-email-ready').innerText()).includes('NO se ha enviado'),
      'Prepared email must clearly say that it has not been submitted');

    await page.locator('#rights-description').fill('Contenido actualizado con información corregida.');
    check(await page.locator('#rights-email-ready').isHidden(),
      'Editing details must hide outdated prepared email');
    check(!await page.locator('#rights-email-link').getAttribute('href'),
      'Editing complaint must clear outdated email body link');

    await page.evaluate(() => document.getElementById('language-toggle').click());
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    check((await page.locator('#main-content h1').innerText()).includes('Request a content review'),
      'Public rights review form should support English');
    check((await page.locator('#main-content').innerText()).includes('does not guarantee automatic removal'),
      'Public rights review should not promise automatic takedown');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      'Public request flow must not overflow a 390px mobile viewport');
    check(pageErrors.length === 0, 'Public review page should not throw JavaScript errors: ' + pageErrors.join(' | '));

    await page.evaluate(() => { location.hash = '#perfil/pakarina'; });
    await page.locator('.profile-trust-notice').waitFor({ timeout: 10000 });
    check(await page.locator('.profile-trust-notice a[href="#solicitar-revision/perfil/pakarina"]').count() === 1,
      'Editorial reference must offer direct correction route with profile context');
  } catch (error) {
    failures.push('Public rights review regression: ' + (error?.message || error));
  } finally {
    await page.close();
  }
}

async function publicProfileStatusChecks() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  try {
    await page.goto(baseURL + '#explorar', { waitUntil: 'domcontentloaded' });
    await page.locator('#explore-grid .creator-card').first().waitFor({ timeout: 15000 });
    check(await page.locator('label[for="explore-search"]').count() === 1,
      'Cultural directory must show a visible label for name, origin and culture search');
    check((await page.locator('#explore-results-count').innerText()).includes('referencias editoriales'),
      'Discovery count must make editorial references distinguishable from registered Agents');
    check(await page.locator('[data-category="Todos"]').getAttribute('aria-pressed') === 'true',
      'Cultural filters must expose selected state to assistive technology');
    await page.locator('#explore-search').fill('zz-no-such-culture-qa-zz');
    check((await page.locator('#explore-results-count').innerText()).startsWith('0 perfiles'),
      'Empty search must announce zero matches rather than inventing cultural accounts');
    await page.locator('#clear-filters').click();
    await page.locator('#explore-grid .creator-card').first().waitFor({ timeout: 12000 });
    check(await page.locator('#explore-grid .profile-trust-reference').count() >= 4,
      'Editorial references need visible status on directory cards');
    check(await page.locator('#explore-grid .creator-card-footer').allInnerTexts().then(texts =>
      texts.filter(t => t.includes('Perfil editorial')).length >= 4),
      'Editorial directory cards must identify themselves instead of implying active follower counts');
    check(await page.locator('#explore-grid .creator-card-footer').allInnerTexts().then(texts =>
      texts.every(t => !t.includes('0 seguidores'))),
      'Editorial references must not display zero followers as real social metrics');
    await page.evaluate(() => { location.hash = '#perfil/pakarina'; });
    await page.locator('.profile-trust-notice.profile-trust-reference').waitFor({ timeout: 12000 });
    check((await page.locator('.profile-trust-notice').innerText()).includes('no oficial'),
      'Editorial reference should disclose non-official status');
    check(await page.locator('.profile-trust-notice a[href="#reclamar/pakarina"]').count() === 1,
      'Reference should expose a controlled claim route');
    check((await page.locator('.profile-aside').innerText()).includes('Perfil de referencia · no oficial'),
      'Reference metadata must match its explicit status');
    check(!(await page.locator('.profile-aside').innerText()).includes('En proceso'),
      'Reference cannot imply a verification process');
    check((await page.locator('.profile-title').innerText()).includes('Referencia editorial · no oficial'),
      'Reference profile title must clearly state its editorial status, not a follower count');
    check(await page.locator('.profile-actions [data-fuser]').count() === 0,
      'Unclaimed editorial reference must not expose a follow action implying a live account');
    check(await page.locator('.profile-actions a[href="#solicitar-revision/perfil/pakarina"]').count() === 1,
      'Editorial reference should provide a correction path instead of fake engagement');
    check((await page.locator('.profile-posts-empty').innerText()).includes('no hay publicaciones'),
      'Unclaimed reference must show an honest no-posts message instead of fabricated content');

    const publicId = '99999999-9999-4999-8999-999999999999';
    await page.evaluate(id => {
      window.ORIGEN_API.cache.publicProfiles = [{
        id, role: 'creator', display_name: 'QA Artisan',
        location: 'Yaruquí, Ecuador', categories: ['Artesanía y tradición'],
        links: {}, avatar_url: '', created_at: '2026-10-08'
      }];
      location.hash = '#explorar';
    }, publicId);
    const card = page.locator('#explore-grid .creator-card').filter({ hasText: 'QA Artisan' });
    await card.waitFor({ timeout: 12000 });
    check((await card.innerText()).includes('Cuenta sin verificar'),
      'Registered Cultural Agent should not be described as verified');
    check(await card.locator('h3 a').getAttribute('href') === '#usuario/' + publicId,
      'Cultural directory must link real Agents to the public user profile');

    // Homepage features can contain real registered Agents alongside editorial
    // references. Clicking one must open the registered account, never a 404.
    await page.evaluate(() => { location.hash = '#inicio'; });
    const homeCard = page.locator('.story-grid .story-card').filter({ hasText: 'QA Artisan' });
    await homeCard.waitFor({ timeout: 12000 });
    check(await homeCard.getAttribute('href') === '#usuario/' + publicId,
      'Homepage real-Agent feature must not link to the editorial-reference route');
    await homeCard.click();
    await page.locator('.profile-trust-notice.profile-trust-unverified').waitFor({ timeout: 12000 });
    check((await page.locator('.profile-title h1').innerText()).includes('QA Artisan'),
      'Homepage real-Agent card should open the actual public account detail');

    await page.evaluate(id => { location.hash = '#usuario/' + id; }, publicId);
    await page.locator('.profile-trust-notice.profile-trust-unverified').waitFor({ timeout: 12000 });
    check(await page.locator('.profile-trust-notice a[href^="#reclamar/"]').count() === 0,
      'Registered profile must not inherit a reference claim action');
    await page.evaluate(() => document.getElementById('language-toggle').click());
    await page.waitForFunction(() => document.documentElement.lang === 'en');
    check((await page.locator('.profile-trust-notice').innerText()).includes('Self-managed account'),
      'Self-managed disclosure needs English translation');
    await page.evaluate(() => { location.hash = '#explorar'; });
    await page.locator('#explore-grid .creator-card').first().waitFor();
    check((await page.locator('#explore-grid .creator-card-footer').allInnerTexts()).filter(t => t.includes('Editorial profile')).length >= 4,
      'English directory must retain editorial reference distinctions in four seed profiles');
  } catch (error) {
    failures.push('Public reference trust QA: ' + (error?.message || error));
  } finally {
    await page.close();
  }
}

async function profileMediaRollbackChecks() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addInitScript(() => {
    const user = {
      id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      email: 'profile-qa@example.invalid',
      name: 'Profile QA Creator', accountType: 'creator', role: 'creator',
      location: 'QA Territory', story: '', avatar: '', cover: '', links: {},
      categories: [], services: []
    };
    Object.assign(user, JSON.parse(localStorage.getItem('origen-synthetic-profile-media') || '{}'));
    window.__origenProfileQA = { uploads: [], removed: [], saved: 0, failCover: true };
    let currentApi;
    Object.defineProperty(window, 'ORIGEN_API', {
      configurable: true,
      get() { return currentApi; },
      set(api) {
        currentApi = api;
        api.cache.session = { user: { id: user.id, email: user.email } };
        api.cache.profile = { id: user.id, role: 'creator', display_name: user.name };
        api.restoreSession = async () => user;
        api.ensureCreatorCulturalProfile = async () => null;
        api.listCulturalProfiles = async () => [];
        api.listPublicProfiles = async () => [];
        api.listPosts = async () => [];
        api.myFollows = async () => [];
        api.myFavorites = async () => [];
        api.loadPostInteractions = async () => null;
        api.upload = async (bucket) => {
          window.__origenProfileQA.uploads.push(bucket);
          if (bucket === 'covers' && window.__origenProfileQA.failCover) throw new Error('Simulated cover upload failure');
          return 'https://synthetic-profile-qa.supabase.co/storage/v1/object/public/' + bucket + '/' + user.id + '/qa-image.webp';
        };
        api.removeOwnMedia = async url => {
          window.__origenProfileQA.removed.push(url);
          return true;
        };
        api.updateMyProfile = async (changes, expectedUserId) => {
          if (expectedUserId !== user.id) throw new Error('Unexpected account');
          Object.assign(user, changes);
          localStorage.setItem('origen-synthetic-profile-media', JSON.stringify({ avatar: user.avatar, cover: user.cover }));
          window.__origenProfileQA.saved++;
          return user;
        };
      }
    });
  });

  await page.route('https://synthetic-profile-qa.supabase.co/**', route => route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1cAAAAASUVORK5CYII=', 'base64') }));
  try {
    await page.goto(baseURL + '#feed', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator('.profile-media-notice a[href="#editar-perfil"]').click();
    await page.locator('#edit-form').waitFor({ timeout: 12000 });
    await page.locator('#edit-avatar-input').setInputFiles({
      name: 'avatar.webp', mimeType: 'image/webp',
      buffer: Buffer.from([0x52, 0x49, 0x46, 0x46, 0x01, 0, 0, 0])
    });
    await page.locator('#edit-cover-input').setInputFiles({
      name: 'cover.webp', mimeType: 'image/webp',
      buffer: Buffer.from([0x52, 0x49, 0x46, 0x46, 0x01, 0, 0, 0])
    });
    await page.locator('#edit-form button[type="submit"]').click();
    await page.waitForFunction(() => window.__origenProfileQA.removed.length === 1, null, { timeout: 12000 });
    const result = await page.evaluate(() => window.__origenProfileQA);
    check(result.uploads.join(',') === 'avatars,covers', 'Profile QA must attempt both media uploads');
    check(result.saved === 0, 'Failed cover upload must not save an incomplete profile');
    check(result.removed.length === 1 && result.removed[0].includes('/avatars/'),
      'Failed cover upload must remove previously uploaded avatar');
    check(await page.locator('#edit-form').count() === 1,
      'Failed profile media upload should keep edit form available for retry');
    await page.evaluate(() => { window.__origenProfileQA.failCover = false; });
    await page.locator('#edit-form button[type="submit"]').click();
    await page.waitForFunction(() => location.hash === '#mi-perfil');
    const avatarPath = '/avatars/dddddddd-dddd-4ddd-8ddd-dddddddddddd/qa-image.webp';
    const hasAvatar = () => page.locator('.profile-hero img[data-avatar-fallback]').getAttribute('src');
    check((await hasAvatar()).includes(avatarPath), 'Saved avatar must appear on the profile');
    check((await page.locator('#profile-button').evaluate(el => el.style.backgroundImage)).includes(avatarPath), 'Saved avatar must appear in navigation');
    await page.evaluate(() => { location.hash = '#feed'; });
    await page.locator('.story-ring.own img').waitFor();
    check(await page.locator('.profile-media-notice').count() === 0, 'Saved avatar must remove the missing-photo reminder');
    await page.evaluate(() => { location.hash = '#pasaporte'; });
    await page.locator('.passport-person img').waitFor();
    check((await page.locator('.passport-person img').getAttribute('src')).includes(avatarPath), 'Passport must use saved profile photo');
    await page.goto(baseURL + '#mi-perfil', { waitUntil: 'domcontentloaded' });
    await page.locator('.profile-hero img[data-avatar-fallback]').waitFor();
    check((await hasAvatar()).includes(avatarPath), 'Restored profile must retain avatar after reload');

  } catch (error) {
    failures.push('Profile media rollback regression: ' + (error?.message || error));
  } finally {
    await page.close();
  }
}

async function sessionDraftIsolationChecks() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  await page.addInitScript(() => {
    const creator = (id, name) => ({
      id, email: id + '@qa.invalid', name, accountType: 'creator', role: 'creator',
      location: 'QA', story: '', categories: [], links: {}, avatar: '', cover: '',
      services: [], providerHeadline: '', serviceDescription: ''
    });
    const userA = creator('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'First Cultural Agent');
    const userB = creator('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'Second Cultural Agent');
    let activeUser = userA;

    window.__origenPrivacyQA = { revokedPreviews: 0, signOuts: 0 };
    const originalRevoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = url => {
      window.__origenPrivacyQA.revokedPreviews++;
      return originalRevoke(url);
    };

    let currentApi;
    Object.defineProperty(window, 'ORIGEN_API', {
      configurable: true,
      get() { return currentApi; },
      set(api) {
        currentApi = api;
        function prime() {
          api.cache.session = activeUser ? { user: { id: activeUser.id, email: activeUser.email } } : null;
          api.cache.profile = activeUser ? { id: activeUser.id, role: 'creator', display_name: activeUser.name } : null;
          api.cache.culturalProfiles = [];
          api.cache.publicProfiles = [];
          api.cache.posts = [];
          api.cache.follows = [];
          api.cache.favorites = [];
          api.cache.likes = [];
          api.cache.saves = [];
          api.cache.comments = [];
        }
        api.restoreSession = async () => { prime(); return activeUser; };
        api.signOut = async () => {
          window.__origenPrivacyQA.signOuts++;
          activeUser = null;
          prime();
        };
        api.signIn = async () => {
          activeUser = userB;
          prime();
          return userB;
        };
        api.listCulturalProfiles = async () => [];
        api.listPublicProfiles = async () => [];
        api.ensureCreatorCulturalProfile = async () => null;
        api.myFollows = async () => [];
        api.myFavorites = async () => [];
        api.listPosts = async () => [];
        api.loadPostInteractions = async () => null;
        prime();
      }
    });
  });

  try {
    await page.goto(baseURL + '#crear', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator('#create-form').waitFor({ timeout: 15000 });
    await page.locator('#create-form [name="title"]').fill('CONFIDENTIAL DRAFT FROM ACCOUNT A');
    await page.waitForTimeout(500); // allow preview debounce to finish

    await page.locator('#post-media-input').setInputFiles({
      name: 'private-a.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    });
    await page.waitForFunction(() => document.querySelectorAll('#post-media-zone img').length > 0, null, { timeout: 8000 });
    await page.evaluate(() => { window.location.hash = '#editar-perfil'; });
    await page.locator('#logout-btn').waitFor({ timeout: 12000 });
    await page.locator('#logout-btn').click();
    await page.waitForFunction(() => location.hash === '#inicio', null, { timeout: 12000 });

    const qaAfterLogout = await page.evaluate(() => window.__origenPrivacyQA);
    check(qaAfterLogout.signOuts === 1, 'Log-out should invoke Auth signOut exactly once');
    check(qaAfterLogout.revokedPreviews >= 1, 'Log-out should revoke a private unsaved blob preview');

    await page.evaluate(() => { window.location.hash = '#login'; });
    await page.locator('#login-form [name="email"]').fill('second@qa.invalid');
    await page.locator('#login-form [name="password"]').fill('not-a-real-password');
    await page.locator('#login-form button[type="submit"]').click();
    await page.waitForFunction(() => location.hash === '#feed', null, { timeout: 12000 });

    await page.evaluate(() => { window.location.hash = '#crear'; });
    await page.locator('#create-form [name="title"]').waitFor({ timeout: 12000 });
    const title = await page.locator('#create-form [name="title"]').inputValue();
    check(title === '', 'Account B must not inherit account A unpublished post title');
    check(await page.locator('#post-media-zone img').count() === 0, 'Account B must not inherit account A media preview');

    // Simulate a cross-tab SIGNED_OUT event while a privileged route is open.
    await page.evaluate(() => {
      const api = window.ORIGEN_API;
      api.restoreSession = async () => {
        api.cache.session = null;
        api.cache.profile = null;
        return null;
      };
      window.dispatchEvent(new CustomEvent('origen-auth-change'));
    });
    await page.waitForFunction(() => location.hash === '#inicio', null, { timeout: 12000 });
    check(await page.locator('#create-form').count() === 0, 'External sign-out must remove the privileged post form');

    // Two overlapping Auth events: a very slow A response must not overwrite
    // a newer B response after both have been dispatched.
    await page.evaluate(() => {
      window.ORIGEN_API.restoreSession = () => new Promise(resolve => {
        window.__resolveStaleAuth = resolve;
      });
      window.dispatchEvent(new CustomEvent('origen-auth-change'));
    });
    await page.waitForFunction(() => typeof window.__resolveStaleAuth === 'function', null, { timeout: 8000 });
    await page.evaluate(() => {
      const userB = {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        email: 'second@qa.invalid',
        name: 'Second Cultural Agent',
        accountType: 'creator',
        role: 'creator',
        links: {},
        categories: [],
        services: []
      };
      window.ORIGEN_API.restoreSession = async () => userB;
      window.ORIGEN_API.cache.session = { user: { id: userB.id } };
      window.dispatchEvent(new CustomEvent('origen-auth-change'));
    });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      window.__resolveStaleAuth({
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        name: 'Stale Cultural Agent',
        accountType: 'creator',
        role: 'creator',
        links: {},
        categories: [],
        services: []
      });
    });
    await page.waitForTimeout(120);
    await page.evaluate(() => { window.location.hash = '#mi-perfil'; });
    await page.waitForFunction(() => document.querySelector('#main-content')?.innerText?.includes('Second Cultural Agent'), null, { timeout: 12000 });
    check(!(await page.locator('#main-content').innerText()).includes('Stale Cultural Agent'), 'Older Auth event must not restore the previous user');
  } catch (error) {
    failures.push('Account draft/session privacy regression: ' + (error?.message || error));
  } finally {
    await page.close();
  }
}

async function moderationInboxBrowserChecks() {
  // Uses synthetic sessions and mocked reads, never user reports or live
  // Supabase. The real DOM route and event binder execute in Chromium.
  for (const role of ['explorer', 'admin']) {
    const page = await browser.newPage({ viewport: { width: 1260, height: 840 } });
    await page.addInitScript(({ role }) => {
      const id = '77777777-7777-4777-8777-777777777777';
      const fakeUser = {
        id, email: 'moderation-qa@qa.invalid',
        role, accountType: 'explorer', name: 'Synthetic Reviewer',
        categories: [], links: [], location: 'Synthetic Territory'
      };
      window.__moderationBrowserQA = { reads: 0, expected: null, injected: 0 };
      let currentApi;
      Object.defineProperty(window, 'ORIGEN_API', {
        configurable: true,
        get() { return currentApi; },
        set(api) {
          currentApi = api;
          api.cache.session = { user: { id, email: fakeUser.email } };
          api.cache.profile = { id, role, display_name: fakeUser.name };
          api.restoreSession = async () => fakeUser;
          api.listCulturalProfiles = async () => [];
          api.listPublicProfiles = async () => [];
          api.listPosts = async () => [];
          api.myFollows = async () => [];
          api.myFavorites = async () => [];
          api.loadPostInteractions = async () => [];
          api.listModerationReports = async expected => {
            window.__moderationBrowserQA.reads++;
            window.__moderationBrowserQA.expected = expected;
            return [{
              id: 'synthetic-moderation-id',
              target_type: 'post',
              target_id: 'synthetic-post-reference',
              reason: '<img src=x onerror=window.__moderationBrowserQA.injected++>',
              details: '<script>window.__moderationBrowserQA.injected++</script>',
              status: 'open',
              created_at: '2026-10-13T00:00:00Z',
              reporter_user_id: 'PRIVATE-ID-MUST-NOT-BE-RENDERED'
            }];
          };
        }
      });
    }, { role });

    try {
      await page.goto(baseURL + '#moderacion', { waitUntil: 'domcontentloaded', timeout: 30000 });
      if (role === 'admin') {
        await page.locator('#moderation-queue article').waitFor({ timeout: 15000 });
        const html = await page.locator('#moderation-queue').innerHTML();
        const content = await page.locator('#moderation-queue').innerText();
        const details = page.locator('#moderation-queue details');
        check(await details.count() === 1, 'Admin should see expandable report context without resolution actions');
        check(await page.locator('#moderation-queue button, #moderation-queue form').count() === 0,
          'Read-only moderation queue must not expose report resolution or deletion controls');
        check(html.indexOf('<img ') < 0 && html.indexOf('<script>') < 0,
          'Untrusted cultural report must be rendered as text, not executable HTML');
        check(content.includes('synthetic-post-reference') && content.includes('open'),
          'Admin can inspect the report target and status');
        check(!html.includes('PRIVATE-ID-MUST-NOT-BE-RENDERED'),
          'Moderator inbox must not reveal reporting account IDs');
        const state = await page.evaluate(() => window.__moderationBrowserQA);
        check(state.reads === 1 && state.expected === '77777777-7777-4777-8777-777777777777',
          'Admin inbox must request reports with the exact signed-in account identity');
        check(state.injected === 0, 'Malicious complaint markup must not execute');

        // Same account ID, revoked admin role: previously the Auth event only
        // updated navigation, leaving report text in the old DOM. The private
        // panel must disappear as soon as the changed role is restored.
        await page.evaluate(() => {
          const api = window.ORIGEN_API;
          const oldRestore = api.restoreSession;
          // Auth restore can clear the cached profile between setup and this
          // event; the test must explicitly seed the simulated downgraded role
          // instead of dereferencing a nullable browser cache.
          api.cache.profile = {
            id:'77777777-7777-4777-8777-777777777777',
            role:'explorer', display_name:'Synthetic Reviewer'
          };
          api.restoreSession = async () => ({ ...(await oldRestore()), role:'explorer' });
          window.dispatchEvent(new Event('origen-auth-change'));
        });
        await page.waitForFunction(() =>
          (document.querySelector('#main-content h1')?.textContent || '').includes('Acceso restringido') &&
          !document.querySelector('#moderation-queue'),
          null, {timeout: 12000});
        const afterDemotion = await page.locator('#main-content').innerText();
        check(!afterDemotion.includes('synthetic-post-reference') &&
              !afterDemotion.includes('Review requested'),
          'Revoking admin privilege on same account must immediately erase private report DOM');
        check((await page.evaluate(() => window.__moderationBrowserQA.reads)) === 1,
          'Role demotion must never issue another private moderation query');
      } else {
        await page.locator('#main-content h1').waitFor({ timeout: 15000 });
        check((await page.locator('#main-content h1').innerText()).includes('Acceso restringido'),
          'Non-admin visiting moderator route must see a restricted-access message');
        check(await page.locator('#moderation-queue').count() === 0,
          'Ordinary explorers must never mount private moderation inbox');
        check((await page.evaluate(() => window.__moderationBrowserQA.reads)) === 0,
          'Ordinary explorers must not request moderation records');
      }
    } catch (error) {
      failures.push('Moderation browser role ' + role + ': ' + (error?.message || error));
    } finally {
      await page.close();
    }
  }
}

async function registrationUploadFailureChecks() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

  await page.addInitScript(() => {
    const fakeUser = {
      id: '33333333-3333-4333-8333-333333333333',
      email: 'pilot-qa@example.invalid',
      name: 'QA Cultural Agent',
      accountType: 'creator',
      role: 'creator',
      avatar: '',
      cover: '',
      location: 'Yaruquí, Ecuador',
      links: {},
      categories: [],
      services: []
    };
    let created = false;
    let currentApi;
    window.__origenRegistrationQA = { signups: 0, uploads: 0 };

    Object.defineProperty(window, 'ORIGEN_API', {
      configurable: true,
      get() { return currentApi; },
      set(api) {
        currentApi = api;
        api.restoreSession = async () => created ? fakeUser : null;
        api.signUp = async () => {
          window.__origenRegistrationQA.signups += 1;
          created = true;
          return {
            user: { id: fakeUser.id },
            session: { user: { id: fakeUser.id } },
            requiresEmailConfirmation: false
          };
        };
        api.upload = async () => {
          window.__origenRegistrationQA.uploads += 1;
          throw new Error('Simulated storage rejection');
        };
        api.listCulturalProfiles = async () => [];
        api.listPublicProfiles = async () => [];
        api.ensureCreatorCulturalProfile = async () => null;
        api.myFollows = async () => [];
        api.myFavorites = async () => [];
        api.listPosts = async () => [];
        api.loadPostInteractions = async () => null;
      }
    });
  });

  try {
    await page.goto(baseURL + '#registro', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator('[data-atype="creator"]').click();
    await page.locator('#reg-next').click();
    await page.locator('#reg-basic [name="name"]').fill('QA Cultural Agent');
    await page.locator('#reg-basic [name="email"]').fill('pilot-qa@example.invalid');
    await page.locator('#reg-basic [name="password"]').fill('TestPassword2026!');
    await page.locator('#reg-basic [name="passwordConfirm"]').fill('TestPassword2026!');
    await page.waitForFunction(() => window.ORIGEN_LOCATIONS?.ready === true, null, { timeout: 20000 });
    const country = page.locator('#reg-basic [name="country"]');
    const city = page.locator('#reg-basic [name="cityGeonameId"]');
    await page.locator('#location-country-search').fill('Australia');
    await page.getByRole('option', { name: 'Australia', exact: true }).click();
    await page.locator('#location-city-search').fill('Brisbane');
    const brisbaneOption = page.locator('#location-city-options [role="option"]').filter({ hasText: /^Brisbane/ }).first();
    if (!(await brisbaneOption.count())) throw new Error('Brisbane is missing from Australia city search results');
    await brisbaneOption.click();
    check(await country.inputValue() === 'Australia' && Boolean(await city.inputValue()),
      'Searchable location fields should set country and city values');
    await page.locator('#reg-next').click();

    await page.locator('#reg-avatar-input').setInputFiles({
      name: 'qa-avatar.jpg',
      mimeType: 'image/jpeg',
      buffer: Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    });
    await page.locator('#reg-next').click(); // Story
    await page.locator('#reg-next').click(); // Social / legal consent
    await page.locator('#reg-social [name="acceptedLegal"]').check();
    await page.locator('#reg-next').click();

    await page.waitForFunction(() => window.location.hash === '#feed', null, { timeout: 15000 });
    const counts = await page.evaluate(() => window.__origenRegistrationQA);
    check(counts.signups === 1, 'Optional media failure must not restart account creation');
    check(counts.uploads === 1, 'Simulated avatar upload failure should be exercised');
    check((await page.locator('#toast').innerText()).includes('Cuenta creada'), 'Optional media failure should show account created, not signup failed');
  } catch (error) {
    failures.push('Registration optional-media regression: ' + (error?.message || error));
  } finally {
    await page.close();
  }
}

async function passwordRecoveryRoutingChecks() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  const authOrigin = 'https://synthetic-callback-qa.supabase.co';
  let redirectTo = null, userLookups = 0, updates = 0, tokenForLogin = '';
  let savedPassword = 'Synthetic-Old-Password42!';
  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS' };
  const user = { id: '11111111-1111-4111-8111-111111111111', email: 'recovery@qa.invalid', role: 'authenticated', app_metadata: { provider: 'email' }, user_metadata: {} };
  // Run the real pinned Supabase SDK and adapter, intercepting ALL synthetic
  // backend traffic. No email, credentials or real account is used.
  await page.route(authOrigin + '/**', async route => {
    const url = new URL(route.request().url());
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === '/auth/v1/recover') {
      redirectTo = url.searchParams.get('redirect_to');
      return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: '{}' });
    }
    if (url.pathname === '/auth/v1/user') {
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON();
        savedPassword = body.password;
        updates++;
        return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(user) });
      }
      if (route.request().method() !== 'GET') return route.abort();
      userLookups++;
      return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(user) });
    }
    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const valid = route.request().postDataJSON().password === savedPassword;
      return route.fulfill({ status: valid ? 200 : 400, headers: cors, contentType: 'application/json', body: JSON.stringify(valid
        ? { user, access_token: tokenForLogin, refresh_token: 'synthetic-login-refresh', token_type: 'bearer', expires_in: 3600 }
        : { code: 'invalid_credentials', msg: 'Invalid login credentials' }) });
    }
    if (url.pathname.startsWith('/rest/v1/')) {
      return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: url.pathname === '/rest/v1/profiles' ? 'null' : '[]' });
    }
    return route.abort();
  });
  await page.route('**/supabase-client.js', async route => {
    const response = await route.fetch();
    const source = (await response.text())
      .replace(/const PROJECT_URL = ["'][^"']+["'];/, `const PROJECT_URL = '${authOrigin}';`)
      .replace(/const PUBLISHABLE_KEY = ["'][^"']+["'];/, "const PUBLISHABLE_KEY = 'sb_publishable_synthetic_browser_qa';");
    await route.fulfill({ response, body: source });
  });
  try {
    await page.goto(baseURL + '#recuperar', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator('#recover-form').waitFor();
    await page.evaluate(() => window.ORIGEN_API.resetPassword('recovery@qa.invalid'));
    check(!!redirectTo && new URL(redirectTo).hash === '', 'Outgoing recovery URL must not already contain a fragment');
    const now = Math.floor(Date.now() / 1000);
    const jwtPart = value => Buffer.from(JSON.stringify(value)).toString('base64url');
    const accessToken = jwtPart({ alg: 'HS256', typ: 'JWT' }) + '.'
      + jwtPart({ sub: user.id, aud: 'authenticated', role: 'authenticated', iat: now, exp: now + 3600 })
      + '.synthetic-not-a-real-signature';
    tokenForLogin = accessToken;
    const tokenParams = new URLSearchParams({ access_token: accessToken, refresh_token: 'synthetic-refresh-token', type: 'recovery', token_type: 'bearer', expires_in: '3600', expires_at: String(now + 3600), sb: '' });
    // Mirror Supabase Auth AsRedirectURL: redirectURL + '#' + encoded params.
    // Preserve the outgoing fragment so the old #restablecer implementation
    // reproduces the actual malformed callback rather than mocking an event.
    const callback = baseURL + new URL(redirectTo).hash + '#' + tokenParams.toString();
    // A mail link opens a document, not merely an SPA hashchange.
    await page.goto('about:blank');
    await page.goto(callback, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.locator('#reset-password-form').waitFor({ timeout: 15000 });
    check(await page.evaluate(() => location.hash === '#restablecer'), 'Real SDK recovery callback must open reset form');
    check(await page.evaluate(() => window.ORIGEN_API.hasPasswordRecoverySession()), 'Real SDK must establish a verified recovery state');
    check(userLookups > 0, 'SDK must validate the callback user against the synthetic Auth API');
    check(updates === 0, 'Opening recovery must not change a password');
    check(await page.locator('#reset-password').getAttribute('type') === 'password', 'Recovery new-password field must be masked');
    check(!(await page.url()).includes('access_token'), 'SDK must remove callback tokens from the address bar');
    await page.locator('#reset-password').evaluate(input => { input.value = 'Synthetic-New-Password42!'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#reset-password-confirm').evaluate(input => { input.value = 'Synthetic-New-Password42!'; input.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#reset-password-form').evaluate(form => { form.requestSubmit(); form.requestSubmit(); });
    await page.locator('.password-success-login').waitFor();
    await page.waitForTimeout(1200);
    check(await page.evaluate(() => location.hash === '#restablecer'), 'Success remains visible without timed navigation');
    check(await page.locator('.password-success-notice').evaluate(node => node === document.activeElement), 'Success confirmation receives focus');
    check(updates === 1 && savedPassword === 'Synthetic-New-Password42!', 'Reset form must submit the new password exactly once');
    check(await page.evaluate(() => !window.ORIGEN_API.hasPasswordRecoverySession()), 'Saving must consume the recovery state');
    await page.locator('.password-success-login').click();
    await page.waitForFunction(() => !window.ORIGEN_API.cache.session);
    await page.locator('#login-form').waitFor();
    check(await page.locator('.password-success-notice').count() === 1, 'Sign-in page retains new-password instructions');
    await page.locator('#login-form [name="email"]').evaluate((input, email) => { input.value = email; }, user.email);
    await page.locator('#login-form [name="password"]').evaluate(input => { input.value = 'Synthetic-Old-Password42!'; });
    await page.locator('#login-form').evaluate(form => form.requestSubmit());
    await page.locator('#login-error').waitFor();
    check(await page.evaluate(() => !window.ORIGEN_API.cache.session), 'Synthetic old password must not start a session');
    await page.locator('#login-form button[type="submit"]').waitFor({ state: 'visible' });
    await page.locator('#login-form [name="password"]').evaluate(input => { input.value = 'Synthetic-New-Password42!'; });
    await page.locator('#login-form').evaluate(form => form.requestSubmit());
    await page.waitForFunction(() => location.hash === '#feed', null, { timeout: 10000 });
    check(await page.evaluate(id => window.ORIGEN_API.cache.session?.user?.id === id, user.id), 'Real login form and SDK must accept the new synthetic password');
  } finally {
    await page.close();
  }
}

async function passwordVisibilityChecks() {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  try {
    await page.goto(baseURL + '#login', { waitUntil: 'domcontentloaded', timeout: 30000 });
    const loginPassword = page.locator('#login-password');
    const loginEye = page.locator('[aria-controls="login-password"]');
    await loginEye.waitFor();
    check(await loginPassword.getAttribute('type') === 'password', 'Login password must be masked by default');
    check(await loginEye.getAttribute('aria-label') === 'Mostrar contraseña', 'Eye control needs an accessible Spanish label');
    await loginPassword.fill('NotAnActualUserPassword42!');
    await loginEye.click();
    check(await loginPassword.getAttribute('type') === 'text', 'Login eye should reveal its field');
    check(await loginEye.getAttribute('aria-pressed') === 'true', 'Eye should expose the visible state to accessibility tools');
    check(await loginPassword.inputValue() === 'NotAnActualUserPassword42!', 'Toggling must preserve password text');
    await loginEye.click();
    check(await loginPassword.getAttribute('type') === 'password', 'Login eye should mask its field again');
    check(await loginEye.getAttribute('aria-label') === 'Mostrar contraseña', 'Login eye should restore original accessible label');

    await page.evaluate(() => { location.hash = '#restablecer'; });
    await page.locator('#reset-password-form').waitFor();
    const resetPass = page.locator('#reset-password');
    const resetConfirm = page.locator('#reset-password-confirm');
    check(await resetPass.getAttribute('type') === 'password' && await resetConfirm.getAttribute('type') === 'password',
      'Reset password and confirmation must both be masked');
    await resetPass.fill('NewSamplePassword2026!');
    await resetConfirm.fill('NotMatching2026!');
    check(await resetConfirm.evaluate(el => !el.checkValidity()), 'Reset confirmation mismatch must be rejected');
    await resetConfirm.fill('NewSamplePassword2026!');
    check(await resetConfirm.evaluate(el => el.checkValidity()), 'Matching reset confirmation must be accepted');
    await page.locator('[aria-controls="reset-password-confirm"]').click();
    check(await resetConfirm.getAttribute('type') === 'text' && await resetPass.getAttribute('type') === 'password',
      'Reset confirmation eye reveals only its own field');
    await page.locator('[aria-controls="reset-password-confirm"]').click();

    await page.evaluate(() => { location.hash = '#registro'; });
    await page.locator('[data-atype="explorer"]').click();
    await page.locator('#reg-next').click();
    await page.locator('#register-password').waitFor();
    check(await page.locator('[data-password-toggle]').count() === 2,
      'Signup requires independent eye controls for password and confirmation');
    await page.locator('[aria-controls="register-password"]').click();
    check(await page.locator('#register-password').getAttribute('type') === 'text' &&
      await page.locator('#register-password-confirm').getAttribute('type') === 'password',
      'Signup eye must not reveal the confirmation field automatically');
    await page.locator('[aria-controls="register-password"]').click();

    // Mobile navigation can hide the desktop language toggle. Verify English
    // by loading the saved preference in a new route, not clicking hidden UI.
    await page.evaluate(() => {
      localStorage.setItem('origen-lang', 'en');
      location.hash = '#login';
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('[aria-controls="login-password"]').waitFor();
    check(await page.locator('[aria-controls="login-password"]').getAttribute('aria-label') === 'Show password',
      'Password visibility control must translate into English');

    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      'Mobile password eye must not overflow viewport');
  } catch (error) {
    failures.push('Password visibility regression: ' + (error?.message || error));
  } finally {
    await page.close();
  }
}


async function brandBGlobeChecks() {
  // Real DOM/UI with synthetic browsing only: no Auth, storage or database writes.
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    await page.goto(baseURL + '#inicio', { waitUntil: 'domcontentloaded' });
    await page.locator('.hero-main-title').waitFor({ timeout: 15000 });
    check((await page.locator('.hero-main-title').innerText()).includes('Conectando al mundo'),
      'Brand B hero must have modern Spanish cultural mission');
    check(await page.locator('.hero-wordmark').count() === 0,
      'Do not duplicate the official brand lockup with a giant text imitation');
    check(await page.locator('.brand img[src="assets/logo-lockup.svg"]').count() === 1,
      'Official logo SVG must remain unchanged in the header');
    check(await page.locator('#hero-country-search-form').count() === 1,
      'Find a country control must be present on the homepage');
    const brandLayout = await page.evaluate(() => {
      const header = document.querySelector('.topbar');
      const switcher = document.querySelector('#language-toggle');
      const searchHeader = document.querySelector('#search-button');
      const toolbar = document.querySelector('.hero-globe-toolbar');
      const stage = document.querySelector('.hero-globe-stage');
      const form = document.querySelector('.hero-globe-search');
      const rect = el => el.getBoundingClientRect();
      return {
        switchColor: getComputedStyle(switcher).color,
        searchColor: getComputedStyle(searchHeader).color,
        toolbarBottom: rect(toolbar).bottom,
        toolbarRight: rect(toolbar).right,
        stageTop: rect(stage).top,
        formRight: rect(form).right,
        globeWidth: rect(stage).width,
        switchVisible: rect(switcher).width >= 88,
        hasLogo: !!header.querySelector('img[src="assets/logo-lockup.svg"]')
      };
    });
    check(brandLayout.hasLogo && brandLayout.switchVisible,
      'Brand B must preserve the official SVG and expose a visible ES/EN selector');
    check(brandLayout.toolbarBottom <= brandLayout.stageTop + 2,
      'Country search must be outside the interactive globe');
    check(brandLayout.formRight <= brandLayout.toolbarRight + 2,
      'Country search must fit inside its own toolbar');
    check(brandLayout.globeWidth > 480,
      'Planet must remain the hero instead of losing space to the controls');
    check(brandLayout.switchColor !== 'rgb(14, 14, 14)' &&
      brandLayout.searchColor !== 'rgb(14, 14, 14)',
      'Language selector and topbar search must have light contrast on dark header');
    check(await page.locator('.globe-light-box, [data-globe-light], [data-globe-light-status]').count() === 0,
      'Brand direction: remove all Auto/Day/Night controls and descriptions');
    check(await page.locator('#hero-country-search').isVisible(),
      'Country search remains available when day/night switch is removed');
    check(await page.locator('#hero-globe-container').isVisible(),
      'Interactive globe remains available regardless of local time');
    check(await page.locator('script[src="solar-globe.js"]').count() === 0,
      'Deprecated sunlight simulation code must not load on the homepage');

    await page.locator('[data-hgt="ecuador"]').click();
    const popup = page.locator('#hero-globe-popup');
    await page.waitForFunction(() => !document.getElementById('hero-globe-popup')?.hidden, null, { timeout: 14000 });
    check((await popup.locator('.hpop-name').innerText()) === 'Ecuador',
      'Clicking Ecuador must select its country card on the homepage');
    check(await page.evaluate(() => {
      const popup = document.querySelector('#hero-globe-popup').getBoundingClientRect();
      const world = document.querySelector('.hero-globe-right').getBoundingClientRect();
      const source = document.querySelector('#hero-globe-popup .hpop-source-link');
      const c = getComputedStyle(source);
      return popup.width / world.width <= 0.4 && popup.height <= 445 &&
        parseFloat(c.fontSize) >= 13;
    }), 'Country card must stay compact while keeping the source link readable');
    check((await popup.locator('.hpop-fact').innerText()).includes('Quito'),
      'Visible Ecuador fact must use the curated UNESCO story, not an unsourced legacy claim');
    check(await page.evaluate(() => {
      const card = document.querySelector('#hero-globe-popup');
      const tooltip = document.querySelector('.hero-globe-container .scene-tooltip');
      return !tooltip || getComputedStyle(tooltip).display === 'none' ||
        !tooltip.textContent?.trim();
    }), 'An open Ecuador card must suppress other-country hover labels');
    check((await popup.locator('.hpop-source-link').getAttribute('href')).includes('whc.unesco.org/en/list/2'),
      'Ecuador fact must link directly to the original UNESCO record');
    check((await popup.locator('.hpop-source-link').getAttribute('target')) === '_blank' &&
      (await popup.locator('.hpop-source-link').getAttribute('rel')).includes('noopener'),
      'Institutional source must open safely without giving tab access');
    check(await page.evaluate(() => location.hash) === '#inicio',
      'Tapping a country must not unexpectedly leave the landing globe');
    check(await page.locator('[data-hgt="ecuador"]').getAttribute('aria-pressed') === 'true',
      'Selected country chip must expose its selected state');

    await page.locator('#hero-country-search').fill('Japón');
    await page.locator('#hero-country-search-form button[type="submit"]').click();
    check((await popup.locator('.hpop-name').innerText()) === 'Japón',
      'Accent-aware country search must select Japan in Spanish');
    check((await popup.locator('.hpop-source-link').getAttribute('href')).includes('japan.travel'),
      'Japan card must link to the official JNTO source');

    await page.goto(baseURL + '#mundo', { waitUntil: 'domcontentloaded' });
    await page.locator('#globe-container').waitFor();
    check(await page.locator('.mundo-globe-light, [data-globe-light]').count() === 0,
      'Full Cultural World must show the same permanent daylight globe without solar controls');
    await page.goto(baseURL + '#inicio', { waitUntil: 'domcontentloaded' });
    await page.locator('.hero-main-title').waitFor();

    await page.evaluate(() => localStorage.setItem('origen-lang', 'en'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.hero-main-title').waitFor();
    check((await page.locator('.hero-main-title').innerText()).includes('Connecting the world'),
      'Homepage Brand B wording must translate into English');
    await page.locator('[data-hgt="japan"]').click();
    await page.waitForFunction(() => !document.getElementById('hero-globe-popup')?.hidden);
    check((await popup.locator('.hpop-fact').innerText()).includes('Japanese tea ceremony'),
      'Official fact body must translate into English');
    check((await popup.locator('.hpop-source-link').innerText()).includes('View original source'),
      'Original source action must translate into English');
  } catch (error) {
    failures.push('Brand B globe and sourced culture: ' + (error?.message || error));
  } finally {
    await page.close();
  }

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
  try {
    await mobile.goto(baseURL + '#inicio', { waitUntil: 'domcontentloaded' });
    await mobile.locator('.hero-main-title').waitFor();
    check(await mobile.locator('#hero-country-search').isVisible(),
      'Mobile globe must expose country search');
    check(await mobile.locator('.hero-globe-toolbar').isVisible(),
      'Mobile globe must offer a separate, readable exploration toolbar');
    check(await mobile.locator('#language-toggle .lang-active').count() === 1,
      'Mobile must have a visible selected-language label');
    await mobile.locator('[data-hgt="ecuador"]').click();
    await mobile.waitForFunction(() => !document.querySelector('#hero-globe-popup')?.hidden);
    check(await mobile.evaluate(() => {
      const card = document.querySelector('#hero-globe-popup').getBoundingClientRect();
      const stage = document.querySelector('.hero-globe-stage').getBoundingClientRect();
      return card.top >= stage.bottom - 2 && card.width < innerWidth;
    }), 'Mobile cultural card must appear BELOW globe instead of obscuring the planet');
    check(await mobile.locator('.hero-globe-light, [data-globe-light]').count() === 0,
      'Mobile globe must have no unnecessary solar controls');
    check(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2),
      'Modern ORIGEN home should not have horizontal overflow on a 390px phone');
  } catch (error) {
    failures.push('Brand B mobile: ' + (error?.message || error));
  } finally {
    await mobile.close();
  }
}


async function typographyPass2Checks() {
  // Read-only automated checks on desktop, tablet and mobile.
  for (const width of [390, 768, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    try {
      await page.goto(baseURL + '#inicio', { waitUntil: 'domcontentloaded' });
      await page.locator('.hero-main-title').waitFor({ timeout: 15000 });
      const sizing = await page.evaluate(() => {
        const value = selector => {
          const el = document.querySelector(selector);
          return el ? parseFloat(getComputedStyle(el).fontSize) : -1;
        };
        const rect = selector => document.querySelector(selector)?.getBoundingClientRect();
        const globalSearch = document.querySelector('#search-button');
        return {
          eyebrow:value('.hero-globe-copy .eyebrow'),
          body:value('.hero-globe-copy .hero-desc'),
          stats:value('.hero-gstat span'),
          globeSearch:value('.hero-globe-search-input input'),
          globeLabel:value('.hero-globe-search label'),
          story:value('.story-card p'),
          metadata:value('.story-card .meta'),
          creator:value('.creator-card-body p'),
          creatorMeta:value('.creator-meta'),
          footer:value('.footer-links'),
          footerBottom:value('.footer-bottom'),
          nav:value('.desktop-nav a'),
          selectedLangVisible: !!rect('#language-toggle') && rect('#language-toggle').width > 60 &&
            getComputedStyle(document.querySelector('#language-toggle')).display !== 'none',
          searchVisible: !!rect('#search-button') && rect('#search-button').width >= 38 &&
             getComputedStyle(globalSearch).display !== 'none',
          pageWidth:document.documentElement.scrollWidth,
          viewport:window.innerWidth,
          heading:value('.hero-main-title')
        };
      });
      const pass = (condition, label) => check(condition,
        'Typography pass 2 · ' + width + 'px: ' + label);
      pass(sizing.eyebrow >= 12, 'eyebrow readability');
      pass(sizing.body >= 16, 'hero description readability');
      pass(sizing.stats >= 12, 'stats captions readability');
      pass(sizing.globeSearch >= 14 && sizing.globeLabel >= 12, 'country search readability');
      pass(sizing.story >= 15 && sizing.metadata >= 12, 'cultural story readability');
      pass(sizing.creator >= 16 && sizing.creatorMeta >= 13, 'creator cards readability');
      pass(sizing.footer >= 14 && sizing.footerBottom >= 13, 'footer readability');
      pass(sizing.selectedLangVisible && sizing.searchVisible, 'language and search visible');
      pass(sizing.pageWidth <= sizing.viewport + 2, 'no horizontal overflow');
      if (width === 1440) pass(sizing.nav >= 14, 'desktop navigation readability');
      else pass(sizing.heading >= 36, 'mobile and tablet main heading hierarchy');
    } catch (error) {
      failures.push('Typography pass 2 at ' + width + 'px: ' + (error?.message || error));
    } finally {
      await page.close();
    }
  }
}

try {
  await desktopChecks();
  await typographyPass2Checks();
  await brandBGlobeChecks();
  await passwordVisibilityChecks();
  await passwordRecoveryRoutingChecks();
  await stagingAuthRedirectChecks();
  await mobileChecks();
  await publicCulturalStoryChecks();
  await publicRightsReviewChecks();
  await publicProfileStatusChecks();
  await roleChecks('explorer');
  await roleChecks('creator');
  await moderationInboxBrowserChecks();
  await registrationUploadFailureChecks();
  await profileMediaRollbackChecks();
  await sessionDraftIsolationChecks();
} finally {
  await browser.close();
}

if (failures.length) {
  console.error('\nORIGEN Browser QA failed:');
  failures.forEach((failure, index) => console.error(`${index + 1}. ${failure}`));
  process.exit(1);
}

note('PASS — desktop + mobile anonymous + beta role browser checks completed.');
