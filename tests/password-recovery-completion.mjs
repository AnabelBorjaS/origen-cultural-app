import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const start = source.indexOf('  function bindResetPassword() {');
const end = source.indexOf('\n  // Preserve unfinished registration', start);
assert.ok(start > 0 && end > start);
const binder = source.slice(start, end);
function setup(lang = 'es', verified = true) {
  let handler, resolveVerify, resolveUpdate, rejectUpdate;
  let verifies = 0, updates = 0, resets = 0;
  const timers = [], routes = [];
  const button = { disabled: false }, status = { textContent: '' }, attrs = {};
  const user = { id: 'synthetic-account-A' };
  const verification = new Promise(resolve => { resolveVerify = resolve; });
  const update = new Promise((resolve, reject) => { resolveUpdate = resolve; rejectUpdate = reject; });
  const form = {
    isConnected: true, elements: { password: { value: 'Synthetic-New-Password42!' } },
    reportValidity: () => true, querySelector: () => button,
    addEventListener: (_type, fn) => { handler = fn; },
    setAttribute: (key, value) => { attrs[key] = value; },
    removeAttribute: key => { delete attrs[key]; }, reset: () => { resets++; }
  };
  const api = {
    cache: { session: { user } }, hasPasswordRecoverySession: () => verified,
    client: { auth: { getUser: () => { verifies++; return verification; } } },
    updatePassword(password, current, expected) {
      assert.equal(password, form.elements.password.value);
      assert.equal(current, null); assert.equal(expected, user.id);
      updates++; return update;
    }
  };
  vm.runInNewContext(binder + '\nbindResetPassword();', {
    state: { lang }, window: { ORIGEN_API: api },
    document: { getElementById: id => id === 'reset-password-form' ? form : status },
    showPasswordUpdateSuccess(_form, target) { target.textContent = lang === 'es' ? 'Contraseña actualizada' : 'Password updated'; },
    bindPasswordConfirmation() {}, setTimeout: fn => timers.push(fn), go: route => routes.push(route)
  });
  return { form, button, status, attrs, api, routes,
    submit: () => handler({ preventDefault() {} }),
    verify: result => resolveVerify(result || { data: { user }, error: null }),
    finish: resolveUpdate, fail: rejectUpdate, tick: () => timers.forEach(fn => fn()),
    counts: () => ({ verifies, updates, resets }) };
}
for (const lang of ['es', 'en']) {
  const t = setup(lang);
  const first = t.submit(); await t.submit();
  assert.equal(t.counts().verifies, 1, 'Double submit cannot queue another verification');
  t.verify(); await Promise.resolve(); await t.submit();
  assert.equal(t.counts().updates, 1, 'Double submit cannot update a password twice');
  assert.equal(t.attrs['aria-busy'], 'true');
  t.finish(); await first;
  assert.equal(t.counts().resets, 1);
  assert.equal(t.button.disabled, true, 'Success stays disabled until navigation');
  assert.match(t.status.textContent, lang === 'es' ? /actualizada/ : /updated/);
  t.tick(); assert.deepEqual(t.routes, [], 'Success remains visible until the user chooses to sign in');

  const switched = setup(lang);
  const checking = switched.submit();
  switched.api.cache.session = { user: { id: 'synthetic-account-B' } };
  switched.verify(); await checking;
  assert.equal(switched.counts().updates, 0, 'Account change before verification prevents update');
  assert.equal(switched.button.disabled, false);

  const invalid = setup(lang, false);
  const attempt = invalid.submit(); invalid.verify(); await attempt;
  assert.equal(invalid.counts().updates, 0, 'Manual reset route cannot authorise an update');

  for (const error of [{ code: 'weak_password', message: 'Private backend detail' }, new Error('Private backend detail')]) {
    const retry = setup(lang); const request = retry.submit(); retry.verify();
    await Promise.resolve(); retry.fail(error); await request;
    assert.doesNotMatch(retry.status.textContent, /Private backend detail/);
    assert.equal(retry.button.disabled, false);
    assert.equal(retry.attrs['aria-busy'], undefined);
  }
  const navigated = setup(lang);
  const saving = navigated.submit(); navigated.verify(); await Promise.resolve();
  navigated.api.cache.session = null; navigated.finish(); await saving; navigated.tick();
  assert.equal(navigated.counts().resets, 0);
  assert.deepEqual(navigated.routes, [], 'Late save response must not navigate a different session');
}
console.log('PASS Real reset binder: duplicate prevention, verified account binding, ES/EN safe retry, success and late-session navigation isolation.');

// Execute the actual shared success panel for both recovery and account settings.
const panelStart = source.indexOf('  function showPasswordUpdateSuccess(');
const panelEnd = source.indexOf('  function bindChangePassword()', panelStart);
for (const lang of ['es', 'en']) {
  let click, focused = false, scrolled = false, signouts = 0;
  let failSignout = true;
  const routes = [], button = { disabled: false, addEventListener: (_type, fn) => { click = fn; } };
  const error = { textContent: '' };
  const status = { innerHTML: '', classList: { add() {} }, setAttribute() {}, focus() { focused = true; }, scrollIntoView() { scrolled = true; }, querySelector: selector => selector === 'button' ? button : error };
  const form = { isConnected: true, classList: { add() {} } };
  const state = { lang, user: { id: 'synthetic' } };
  vm.runInNewContext(source.slice(panelStart, panelEnd) + '\nshowPasswordUpdateSuccess(form, status);', {
    form, status, state,
    window: { ORIGEN_API: { async signOut() { signouts++; if (failSignout) throw Error('synthetic failure'); } } },
    clearAccountDrafts() {}, updateShell() {}, go: route => routes.push(route)
  });
  assert.ok(focused && scrolled);
  assert.match(status.innerHTML, lang === 'es' ? /nueva contraseña/ : /new password/);
  assert.equal(signouts, 0, 'Confirmation does not sign out before user action');
  await click(); assert.equal(button.disabled, false); assert.ok(error.textContent);
  assert.deepEqual(routes, [], 'Failed sign-out keeps the confirmation available');
  failSignout = false; await click();
  assert.deepEqual(routes, ['login']); assert.equal(state.passwordUpdatedNotice, true);
  assert.equal(state.user, null);
}
console.log('PASS ES/EN persistent focused success panel, explicit reauthentication and sign-out retry.');
