# Email callback regression — 2 December 2026

## Reproduced cause
The deployed client supplied a SPA fragment in its confirmation/recovery redirectTo. Supabase Auth builds the implicit response as redirectURL + '#' + encoded session parameters. With #restablecer already present, the SDK cannot find the access_token key when parsing the first fragment. Restoring the UI route on PASSWORD_RECOVERY alone cannot fix a callback the SDK never recognises.

Primary implementation references inspected:
- https://github.com/supabase/auth/blob/master/internal/tokens/service.go (AsRedirectURL).
- https://github.com/supabase/supabase-js/blob/v2.117.2/packages/core/auth-js/src/lib/helpers.ts (parseParametersFromURL).
- https://github.com/supabase/supabase-js/blob/v2.117.2/packages/core/auth-js/src/GoTrueClient.ts.

## Change
Confirmation and recovery now return to the same HTTPS origin/path with no query or fragment. Supabase owns the session fragment. The existing verified PASSWORD_RECOVERY handler opens #restablecer afterwards. The Staging root already configured as Site URL is the intended destination; no wildcard, new domain or permission change is introduced.

## Evidence
- npm run check:release: PASS locally.
- Chromium 140 with the real pinned Supabase SDK 2.117.2, actual adapter and app, a synthetic Auth origin and intercepted requests: old outgoing fragment reproduces the missing reset form and zero user validation requests; corrected callback validates the synthetic user, opens the masked reset form, removes URL tokens and performs zero password updates.
- The regression is integrated in Browser QA, replacing the prior mocked verified-event-only scenario.
- All accounts, session parameters and API responses in this test are synthetic. SDK code was served under its original pinned CDN URL locally because the local browser cannot fetch that CDN directly; no application logic was substituted.
- No real recovery link, password or token was collected. No real account/password was modified.
- Actual inbox-to-new-password-to-login completion still requires a fresh email after deployment. Do not mark that end-to-end gate complete before the user's result.


## Extended completion QA — 2 December 2026

The callback regression now continues through the real form binders and pinned SDK: submit a synthetic new password twice, assert one intercepted Auth update, consume recovery state, sign out, reject the synthetic old password, and sign in with the new one. Input values and form-submit events are supplied programmatically to the DOM. All Auth responses are synthetic; this verifies application/SDK wiring, not real server password enforcement or inbox delivery.

Additional fixes: keep the mounted reset form for repeated same-account Auth notifications and queued SDK hash cleanup; suppress concurrent submissions; bind validation to the initiating account; do not show success/navigate another account after a late response; keep successful submission disabled until navigation; show safe ES/EN errors with retry instead of raw backend details. The adapter checks the expected user before invoking Auth. It does not claim to cancel a server write already in flight.

Local validation: npm run check:release PASS; focused Chromium 140/SDK 2.117.2 completion scenario PASS. Real reset binder tests cover duplicate requests, invalid recovery, account change before validation, weak/generic failures, and sign-out while awaiting a response. Adapter tests cover expected user and consumed recovery state. New real-account E2E remains pending; do not mark recovery launch gate complete from synthetic tests.
