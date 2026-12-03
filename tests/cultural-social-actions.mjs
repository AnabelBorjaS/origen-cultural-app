import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync('supabase-client.js', 'utf8');
const queries = [];
let writes = [];
class Query {
  constructor(table) { this.table = table; this.filters = {}; }
  insert(row) { this.operation = 'insert'; this.row = row; return this; }
  delete() { this.operation = 'delete'; return this; }
  eq(key, value) { this.filters[key] = value; return this; }
  then(resolve, reject) {
    writes.push(this);
    return new Promise(done => queries.push({ query: this, done })).then(resolve, reject);
  }
}
const client = { auth: { onAuthStateChange() {} }, from: table => new Query(table) };
const window = { supabase: { createClient: () => client }, location: { href: 'https://example.test/' } };
vm.runInNewContext(source, { window, URL, console, setTimeout() {}, CustomEvent: class {} });
const api = window.ORIGEN_API;
const account = id => { api.cache.session = { user: { id } }; api.cache.follows = []; api.cache.favorites = []; };
const tick = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
for (const [method, field] of [['toggleFollow', 'follows'], ['toggleFavorite', 'favorites']]) {
  account('A'); writes = [];
  await assert.rejects(api[method]('p', 'B'), /sesión/);
  assert.equal(writes.length, 0);
  const first = api[method]('p', 'A'), duplicate = api[method]('p', 'A');
  await tick(); assert.equal(writes.length, 1, 'Rapid duplicate actions share one database mutation');
  assert.equal(writes[0].row.user_id, 'A');
  queries.shift().done({ error: null });
  assert.equal(await first, true); assert.equal(await duplicate, true);
  assert.equal(api.cache[field].join(','), 'p');
  const removal = api[method]('p', 'A'); await tick();
  assert.equal(writes.at(-1).operation, 'delete');
  assert.equal(writes.at(-1).filters.user_id, 'A');
  assert.equal(writes.at(-1).filters.cultural_profile_id, 'p');
  queries.shift().done({ error: null }); assert.equal(await removal, false);
  assert.equal(api.cache[field].length, 0);
  const failed = api[method]('p', 'A'); const rejection = assert.rejects(failed, /denied/);
  await tick(); queries.shift().done({ error: new Error('denied') }); await rejection;
  assert.equal(api.cache[field].length, 0, 'Failed writes never claim a saved relationship');
  const old = api[method]('p', 'A'); const stale = assert.rejects(old, /sesión/);
  await tick(); account('B');
  const current = api[method]('p', 'B'); await tick();
  const oldQuery = queries.shift(), newQuery = queries.shift();
  newQuery.done({ error: null }); assert.equal(await current, true);
  oldQuery.done({ error: null }); await stale;
  assert.equal(api.cache.session.user.id, 'B');
  assert.equal(api.cache[field].join(','), 'p', 'Old response cannot overwrite the new account cache');
}

const app = fs.readFileSync('app.js', 'utf8');
const start = app.indexOf('  function bindCulturalRelationButtons('), end = app.indexOf('  /* Logout */', start);
function ui(kind, lang = 'es') {
  let handler, finishLookup, finishWrite, calls = 0, lookups = 0, renders = 0, user = { id: 'A' };
  const messages = [], attrs = {};
  const button = { dataset: { favorite: 'p', fuser: 'p' }, disabled: false, isConnected: true, classList: { toggle() {} },
    setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; },
    addEventListener: (_event, fn) => { handler = fn; } };
  const api = { cache: { session: { user } }, toggleFavorite: write, toggleFollow: write };
  function write(id, expected) { calls++; assert.equal(id, 'p'); assert.equal(expected, 'A'); return new Promise((resolve, reject) => { finishWrite = { resolve, reject }; }); }
  const lookup = new Promise(resolve => { finishLookup = resolve; });
  vm.runInNewContext(app.slice(start, end) + `\nbindCulturalRelationButtons(document, '${kind}');`, {
    state: { lang }, document: { querySelectorAll: () => [button] }, window: { ORIGEN_API: api },
    me: () => user, isAuth: () => !!user, remoteFollowRefs: () => [], remoteFavoriteRefs: () => [],
    culturalProfileId: () => { lookups++; return lookup; }, showToast: message => messages.push(message),
    currentRoute: () => 'explorar', render: () => { renders++; }, go() {}
  });
  return { button, attrs, messages, click: () => handler({ preventDefault() {}, stopPropagation() {} }), lookup: () => finishLookup('p'),
    write: () => finishWrite, counts: () => ({ calls, lookups, renders }), switch: () => { user = { id: 'B' }; api.cache.session = { user }; } };
}
for (const kind of ['favorite', 'follow']) for (const lang of ['es', 'en']) {
  const t = ui(kind, lang); const pending = t.click(); await t.click();
  assert.deepEqual(t.counts(), { calls: 0, lookups: 1, renders: 0 });
  assert.equal(t.button.disabled, true); assert.equal(t.attrs['aria-busy'], 'true');
  t.lookup(); await tick(); t.write().resolve(true); await pending;
  assert.equal(t.attrs['aria-pressed'], 'true'); assert.equal(t.button.disabled, false);
  assert.equal(t.counts().renders, kind === 'favorite' ? 1 : 0); assert.equal(t.messages.length, 1);
  const before = ui(kind, lang); const finding = before.click(); before.switch(); before.lookup(); await finding;
  assert.equal(before.counts().calls, 0, 'Account change during profile lookup prevents the write');
  assert.equal(before.messages.length, 0);
  const after = ui(kind, lang); const saving = after.click(); after.lookup(); await tick(); after.switch(); after.write().resolve(true); await saving;
  assert.equal(after.messages.length, 0); assert.equal(after.counts().renders, 0);
  const error = ui(kind, lang); const retry = error.click(); error.lookup(); await tick(); error.write().reject(new Error('Private database detail')); await retry;
  assert.equal(error.button.disabled, false); assert.equal(error.attrs['aria-busy'], undefined);
  assert.doesNotMatch(error.messages.join(''), /Private database detail/);
}
console.log('PASS social actions: duplicate prevention, confirmed membership, failed retry, cross-account isolation and ES/EN UI. Synthetic queries only.');
