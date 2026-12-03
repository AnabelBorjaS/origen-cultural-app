import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

// In-memory fixtures only: no network, live accounts or database writes.
const A = 'explorer-fixture';
const B = 'agent-fixture';
const profile = 'published-profile-fixture';
let listener;
let delayedWrite;
const calls = [];
class Query {
  constructor(table) { this.table = table; this.filters = {}; this.op = 'read'; }
  select() { return this; }
  eq(field, value) { this.filters[field] = value; return this; }
  insert(row) { this.op = 'insert'; this.row = row; return this; }
  delete() { this.op = 'delete'; return this; }
  then(resolve, reject) {
    calls.push({ table: this.table, op: this.op, row: this.row, filters: this.filters });
    return (this.op === 'read'
      ? Promise.resolve({ data: [{ cultural_profile_id: profile }], error: null })
      : new Promise(done => { delayedWrite = done; })).then(resolve, reject);
  }
}
const client = { auth: { onAuthStateChange(fn) { listener = fn; } }, from(table) { return new Query(table); } };
const window = { supabase: { createClient: () => client }, dispatchEvent() {} };
vm.runInNewContext(fs.readFileSync(new URL('../supabase-client.js', import.meta.url), 'utf8'), {
  window, URL, console, CustomEvent: class {}, setTimeout() {}
});
const api = window.ORIGEN_API;
const signIn = id => listener('SIGNED_IN', { user: { id } });
const signOut = () => listener('SIGNED_OUT', null);
const finishQuery = async () => {
  await Promise.resolve();
  assert.equal(typeof delayedWrite, 'function');
  delayedWrite({ error: null });
  delayedWrite = null;
};
for (const [table, method] of [['follows', 'toggleFollow'], ['favorites', 'toggleFavorite']]) {
  signIn(A);
  signIn(B);
  calls.length = 0;
  await assert.rejects(api[method](profile, A), /ORIGEN_SESSION_CHANGED/);
  await assert.rejects(api[method](profile), /ORIGEN_SESSION_CHANGED/);
  signOut();
  await assert.rejects(api[method](profile, A), /ORIGEN_SESSION_CHANGED/);
  assert.equal(calls.length, 0, 'Stale or unauthenticated clicks must not reach the database');

  signIn(A);
  const write = api[method](profile, A);
  await Promise.resolve();
  assert.equal(calls[0].op, 'insert');
  assert.equal(calls[0].table, table);
  assert.equal(calls[0].row.user_id, A);
  assert.equal(calls[0].row.cultural_profile_id, profile);
  signIn(B);
  await finishQuery();
  assert.equal(await write, true);
  assert.equal(calls.length, 1, 'A delayed result must not refresh the new account');
  assert.equal(api.cache[table].length, 0);

  signIn(A);
  const normal = api[method](profile, A);
  await finishQuery();
  assert.equal(await normal, true);
  assert.equal(calls.at(-1).op, 'read');
  assert.equal(calls.at(-1).filters.user_id, A);
  assert.equal(api.cache[table][0], profile);

  const remove = api[method](profile, A);
  await finishQuery();
  assert.equal(await remove, false);
  assert.equal(calls.at(-2).op, 'delete');
  assert.equal(calls.at(-2).filters.user_id, A);
  assert.equal(calls.at(-2).filters.cultural_profile_id, profile);
  console.log('✓ ' + table + ': session switch, sign-out, delayed response, insert and owner-scoped removal');
}
