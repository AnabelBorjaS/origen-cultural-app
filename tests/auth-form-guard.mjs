import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('auth-form-guard.js', 'utf8');
function run(href, brokenHistory = false) {
  let handler, replacement;
  vm.runInNewContext(source, {
    URL, Set,
    document: { addEventListener(type, fn, capture) {
      assert.equal(type, 'submit'); assert.equal(capture, true); handler = fn;
    } },
    window: { location: { href }, history: { state: null, replaceState(state, title, url) {
      if (brokenHistory) throw new Error('unavailable');
      replacement = url;
    } } }
  });
  return { handler, replacement };
}
const base = 'https://example.test/';
assert.equal(run(base + '?email=synthetic%40example.test&password=dummy&lang=es#feed').replacement, '/?lang=es#feed');
const callback = '#access_token=synthetic&type=recovery';
assert.equal(run(base + '?password=dummy' + callback).replacement, '/' + callback);
assert.equal(run(base + '?code=synthetic' + callback).replacement, undefined);
assert.equal(run(base + '?email=synthetic%40example.test').replacement, undefined);
for (const id of ['login-form', 'recover-form', 'reset-password-form', 'change-password-form', 'reg-basic']) {
  let prevented = false;
  run(base).handler({ target: { tagName: 'FORM', id }, preventDefault() { prevented = true; } });
  assert.ok(prevented, id);
  const app = fs.readFileSync('app.js', 'utf8');
  assert.ok(app.includes(`id="${id}" method="post"`), `${id} has safe native fallback`);
}
for (const brokenHistory of [false, true]) {
  let prevented = false;
  run(base + '?password=dummy', brokenHistory).handler({
    target: { tagName: 'FORM', id: 'future-form', querySelector() { return {}; } },
    preventDefault() { prevented = true; }
  });
  assert.ok(prevented);
}
let ordinaryPrevented = false;
run(base).handler({ target: { tagName: 'FORM', id: 'search', querySelector() { return null; } }, preventDefault() { ordinaryPrevented = true; } });
assert.equal(ordinaryPrevented, false);
const index = fs.readFileSync('index.html', 'utf8');
assert.ok(index.indexOf('src="auth-form-guard.js"') < index.indexOf('href="styles.css"'));
assert.ok(index.includes('name="referrer" content="no-referrer"'));
console.log('Credential URL cleanup, callback preservation, and fail-closed submit guard passed.');
