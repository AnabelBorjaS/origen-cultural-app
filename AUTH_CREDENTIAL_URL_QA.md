# Credential form URL protection

An observed beta login navigation contained credential query parameters. This is
an exposure even though the resulting session reached the feed. Do not reproduce
real URLs or credentials in issues, fixtures, logs, or this repository.

The earliest self-hosted script now cancels native credential form submission in
capture phase without stopping the SPA submit handler. Auth forms also declare
POST as defense in depth when scripts are unavailable. Legacy credential query
parameters (and associated email/username) are removed with replaceState before
other resources load. Supabase callback fragments are preserved exactly. The
page and HTTP response use no-referrer.

Validation:
- npm run check:release: passed (local/source checks; historical migration metadata,
  not live database verification).
- npm run qa:auth:guard: passed in local Chromium. Synthetic legacy query removed;
  recovery callback preserved; missing SPA binder caused zero submit requests;
  the ordinary submit handler still received the cancelled event.

The affected password must be rotated by its owner. URL cleanup cannot remove
previous requests, browser sync/history, screenshots, or infrastructure logs.
This correction does not establish public-launch readiness or resolve existing
CodeQL findings. Real recovery and login should be repeated with a clean URL.
