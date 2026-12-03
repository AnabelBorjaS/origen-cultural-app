import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../supabase-client.js', import.meta.url), 'utf8');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const makeSession = id => ({ user: { id, email: id + '@qa.invalid' } });

let authListener;
let activeSession = null;
let profileReads = 0;
let failSignOut = false;
let deferredProfile = null;
let deferredSession = null;
let signupCalls = 0;
let lastSignupRequest = null;
let lastRecoveryOptions = null;
let passwordUpdates = 0;
const deferredPrivateQueries = new Map();
const events = [];
const queued = [];

const client = {
  auth: {
    onAuthStateChange(fn) { authListener = fn; },
    async resetPasswordForEmail(_email, options) {
      lastRecoveryOptions = options;
      return { error: null };
    },
    async updateUser() { passwordUpdates++; return { data: {}, error: null }; },
    async signUp(request) {
      signupCalls++;
      lastSignupRequest = request;
      return { data: { user: { id: A }, session: null }, error: null };
    },
    async getSession() { return deferredSession ? deferredSession.promise : { data: { session: activeSession }, error: null }; },
    async signOut() {
      if (failSignOut) return { error: new Error('Auth unavailable') };
      activeSession = null;
      authListener('SIGNED_OUT', null);
      return { error: null };
    }
  },
  from(table) {
    assert.ok(['profiles', 'follows', 'favorites', 'post_likes', 'post_saves'].includes(table),
      'Unexpected Auth test table: ' + table);
    return {
      select() { return this; },
      eq(key, value) { this[key] = value; return this; },
      async maybeSingle() {
        assert.equal(table, 'profiles');
        profileReads++;
        if (deferredProfile) return deferredProfile.promise;
        return { data: { id: this.id, display_name: 'QA user', role: 'explorer' }, error: null };
      },
      then(resolve, reject) {
        assert.notEqual(table, 'profiles');
        const pending = deferredPrivateQueries.get(table);
        const result = pending || Promise.resolve({ data: [], error: null });
        return result.then(resolve, reject);
      }
    };
  }
};

class CustomEvent {
  constructor(type) { this.type = type; }
}
const window = {
  supabase: { createClient: () => client },
  location: { href: 'https://staging.example/' },
  dispatchEvent(event) { events.push(event.type); }
};
vm.runInNewContext(source, {
  window, URL, CustomEvent, console,
  setTimeout(fn, delay) { assert.equal(delay, 0); queued.push(fn); return queued.length; }
}, { filename: 'supabase-client.js' });
const api = window.ORIGEN_API;
assert.ok(api, 'Supabase browser adapter must be created');
assert.equal(typeof authListener, 'function');

function seedPrivateData() {
  api.cache.profile = { id: A };
  api.cache.follows = ['following-A'];
  api.cache.favorites = ['favorite-A'];
  api.cache.likes = ['liked-A'];
  api.cache.saves = ['saved-A'];
  api.cache.comments = [{ body: 'private session content' }];
}
function assertPrivateEmpty() {
  assert.equal(api.cache.profile, null);
  for (const key of ['follows', 'favorites', 'likes', 'saves', 'comments']) {
    assert.equal(api.cache[key].length, 0, key + ' should not carry across accounts');
  }
}
function flushEvents() {
  while (queued.length) queued.shift()();
}

// No asynchronous Supabase requests may run inside onAuthStateChange.
api.cache.session = makeSession(A);
seedPrivateData();
const priorQueries = profileReads;
const result = authListener('SIGNED_OUT', null);
assert.equal(result, undefined, 'Auth callback must be synchronous');
assert.equal(profileReads, priorQueries, 'Auth callback must not query Supabase');
assert.equal(api.cache.session, null);
assertPrivateEmpty();
assert.equal(events.length, 0, 'UI events must be deferred until after Auth lock releases');
flushEvents();
assert.deepEqual(events, ['origen-auth-change']);

// New-account login must evict the prior account's private in-memory state.
api.cache.session = makeSession(A);
seedPrivateData();
authListener('SIGNED_IN', makeSession(B));
assert.equal(api.cache.session.user.id, B);
assertPrivateEmpty();
flushEvents();

// Token refresh should not trigger expensive full UI/database reloads.
const scheduledBeforeRefresh = queued.length;
authListener('TOKEN_REFRESHED', makeSession(B));
assert.equal(queued.length, scheduledBeforeRefresh);

// A fresh session must load the right account profile.
activeSession = makeSession(B);
const userB = await api.restoreSession();
assert.equal(userB.id, B);
assert.equal(api.cache.profile.id, B);

// A failed network logout must preserve the authenticated session/cache.
failSignOut = true;
seedPrivateData();
await assert.rejects(api.signOut(), /Auth unavailable/);
assert.equal(api.cache.session.user.id, B);
assert.equal(api.cache.likes[0], 'liked-A');
failSignOut = false;

// A successful logout clears all user-scoped state.
await api.signOut();
assert.equal(api.cache.session, null);
assertPrivateEmpty();
flushEvents();

// getSession returning null must also evict any stale profile / interaction state.
api.cache.session = makeSession(A);
seedPrivateData();
activeSession = null;
assert.equal(await api.restoreSession(), null);
assertPrivateEmpty();

// An older in-flight profile read cannot write back after sign-out.
let release;
deferredProfile = { promise: new Promise(resolve => { release = resolve; }) };
activeSession = makeSession(A);
const pending = api.restoreSession();
await new Promise(resolve => setImmediate(resolve)); // allow profile request to start
authListener('SIGNED_OUT', null);
release({ data: { id: A, role: 'creator', display_name: 'Old user' }, error: null });
assert.equal(await pending, null);
assertPrivateEmpty();
flushEvents();
deferredProfile = null;

// In-flight private queries for account A must not restore private rows
// after a cross-tab account switch to B or sign-out.
async function testStalePrivateRead(method, table, testData, cacheKey) {
  let releaseRead;
  deferredPrivateQueries.set(table, new Promise(resolve => { releaseRead = resolve; }));
  api.cache.session = makeSession(A);
  activeSession = makeSession(A);
  const pendingRead = api[method]();
  await new Promise(resolve => setImmediate(resolve));
  authListener('SIGNED_IN', makeSession(B));
  releaseRead({ data: testData, error: null });
  await pendingRead;
  assert.equal(api.cache[cacheKey].length, 0, method + ' must not leak A into B');
  deferredPrivateQueries.delete(table);
  flushEvents();
}
await testStalePrivateRead('myFollows', 'follows', [{ cultural_profile_id: 'secret-A-follow' }], 'follows');
await testStalePrivateRead('myFavorites', 'favorites', [{ cultural_profile_id: 'secret-A-favorite' }], 'favorites');

// Likes and saved post IDs are queried concurrently in a shared method.
let releaseLikes;
let releaseSaves;
deferredPrivateQueries.set('post_likes', new Promise(resolve => { releaseLikes = resolve; }));
deferredPrivateQueries.set('post_saves', new Promise(resolve => { releaseSaves = resolve; }));
api.cache.session = makeSession(A);
activeSession = makeSession(A);
const pendingInteractions = api.loadPostInteractions();
await new Promise(resolve => setImmediate(resolve));
authListener('SIGNED_OUT', null);
releaseLikes({ data: [{ post_id: 'old-account-liked-post' }], error: null });
releaseSaves({ data: [{ post_id: 'old-account-saved-post' }], error: null });
await pendingInteractions;
assertPrivateEmpty();
deferredPrivateQueries.clear();
flushEvents();
console.log('✓ Account-switch guard rejects late follows, favorites, likes and saves');

// A stale getSession result from an older tab must not resurrect a user
// after SIGNED_OUT has already fired.
let releaseSession;
deferredSession = { promise: new Promise(resolve => { releaseSession = resolve; }) };
api.cache.session = makeSession(A);
const oldRestore = api.restoreSession();
await new Promise(resolve => setImmediate(resolve));
authListener('SIGNED_OUT', null);
releaseSession({ data: { session: makeSession(A) }, error: null });
assert.equal(await oldRestore, null);
assert.equal(api.cache.session, null, 'Late getSession must never revive signed-out account');
assertPrivateEmpty();
deferredSession = null;
flushEvents();

// Two overlapping getSession calls: the first must not replace the second.
let finishFirst;
deferredSession = { promise: new Promise(resolve => { finishFirst = resolve; }) };
const firstRestore = api.restoreSession();
await new Promise(resolve => setImmediate(resolve));
deferredSession = null;
activeSession = makeSession(B);
const secondRestore = await api.restoreSession();
assert.equal(secondRestore.id, B);
finishFirst({ data: { session: makeSession(A) }, error: null });
assert.equal(await firstRestore, null);
assert.equal(api.cache.session.user.id, B);
assert.equal(api.cache.profile.id, B);
flushEvents();
// A token refresh for the SAME account is not a sign-out and must not
// invalidate a normal in-flight restoration.
let finishRefresh;
deferredSession = { promise: new Promise(resolve => { finishRefresh = resolve; }) };
api.cache.session = makeSession(B);
const duringRefresh = api.restoreSession();
await new Promise(resolve => setImmediate(resolve));
authListener('TOKEN_REFRESHED', makeSession(B));
finishRefresh({ data: { session: makeSession(B) }, error: null });
assert.equal((await duringRefresh).id, B);
assert.equal(api.cache.session.user.id, B);
deferredSession = null;
console.log('✓ Auth restore rejects stale session responses and overlapping requests');

// The browser client only accepts a real boolean consent, not truthy strings.
// These checks mock signUp and never create Supabase Production accounts.
for (const acceptedLegal of [undefined, null, false, 0, 'true', 'yes', 1, {}]) {
  await assert.rejects(
    api.signUp({ email: 'qa@example.invalid', password: 'QA!notreal2026', acceptedLegal }),
    /aceptar los documentos/i
  );
}
assert.equal(signupCalls, 0, 'Invalid consent must never reach the Auth backend');

const registered = await api.signUp({
  email: 'qa@example.invalid',
  password: 'QA!notreal2026',
  acceptedLegal: true,
  accountType: 'creator',
  name: 'Pilot QA'
});
assert.equal(signupCalls, 1);
assert.equal(registered.requiresEmailConfirmation, true);
assert.equal(lastSignupRequest.options.data.accepted_legal, true);
assert.equal(new URL(lastSignupRequest.options.emailRedirectTo).hash, '',
  'Confirmation must reserve the fragment for Supabase Auth callback tokens');
await api.resetPassword('qa@example.invalid');
assert.equal(new URL(lastRecoveryOptions.redirectTo).hash, '',
  'Recovery must reserve the fragment for Supabase Auth callback tokens');
// Supabase Auth AsRedirectURL appends #params; its SDK parses everything
// after the first # as URLSearchParams. An existing SPA hash corrupts the
// access_token key, so testing only a mocked PASSWORD_RECOVERY event missed it.
for (const redirect of [lastSignupRequest.options.emailRedirectTo, lastRecoveryOptions.redirectTo]) {
  const callback = new URL(redirect + '#access_token=synthetic&refresh_token=synthetic&type=recovery');
  const params = new URLSearchParams(callback.hash.substring(1));
  assert.equal(params.get('access_token'), 'synthetic');
  assert.equal(params.get('type'), 'recovery');
}
for (const name of ['terms_version', 'privacy_version', 'community_guidelines_version', 'cultural_rights_version']) {
  assert.equal(lastSignupRequest.options.data[name], 'v1.2', name + ' should use approved version');
}
console.log('✓ ORIGEN client consent requires explicit true and sends canonical legal versions');
authListener('PASSWORD_RECOVERY', makeSession(B));
assert.equal(api.hasPasswordRecoverySession(), true);
await assert.rejects(api.updatePassword('Synthetic-New-Password42!', null, A), /sesión cambió/);
assert.equal(passwordUpdates, 0, 'Mismatched initiating user cannot call Auth update');
await api.updatePassword('Synthetic-New-Password42!', null, B);
assert.equal(passwordUpdates, 1);
assert.equal(api.hasPasswordRecoverySession(), false, 'Successful update consumes recovery UI state');
await assert.rejects(api.updatePassword('Synthetic-New-Password43!'), /enlace válido/);
assert.equal(passwordUpdates, 1, 'Consumed recovery cannot submit again');
console.log('✓ ORIGEN Auth callback isolation, cross-user cache clearing, sign-out failure and stale-request checks passed');
