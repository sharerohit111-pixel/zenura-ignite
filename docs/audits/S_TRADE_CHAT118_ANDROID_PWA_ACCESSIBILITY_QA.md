# S-TRADE Chat 118 — Android/PWA & Accessibility QA

Date: 2026-11-29  
Repository: sharerohit111-pixel/zenura-ignite  
Audit base: fix/s-trade-android-bottom-dock-viewport-2026-11-28  
Scope: read-only runtime/source inspection and release-gate tracking. No production changes.

## Safety boundaries

- No merge or deployment.
- No hosted Supabase writes/migrations, production data access, broker orders, or credential changes.
- Crypto source/configuration is not part of this audit.
- Existing Paper Trading, Demo, navigation, and account/session behavior must remain intact.

## Source inspection

### Manifest

- `markets/manifest.webmanifest` parses as strict JSON in the inspected source.
- `start_url` is `./stocks/`; `scope` is `./`, keeping the launch destination within the Markets app scope.
- Standalone display and minimal-ui fallback are declared.
- Manifest currently lists SVG app icons (`icon-192.svg`, `icon-512.svg`) only. Confirm actual Android launcher/install icon behavior on physical Chrome; provide raster PNG fallbacks if device evidence shows SVG-only icons are insufficient.
- Shortcut points to `./stocks/`.

### Service worker / cache

- Inspected `markets/service-worker.js`: cache generation is `zenura-markets-shell-v28`.
- Install pre-caches the declared Markets shell and four canonical Demo fixture JSON files, then calls `skipWaiting()`.
- Activate deletes older `zenura-markets-*` caches and claims clients.
- Static shell fetches are network-first with CacheStorage fallback; navigation is network-first with offline fallback only for explicitly allowlisted shell documents.
- Non-GET and requests carrying an Authorization header are bypassed; token-query requests are also bypassed. This avoids intentionally caching authenticated API responses and POST stream traffic.
- The shell includes Demo modules, shared Demo adapter/ledger modules, and the four fixture files. Verify every transitive local dependency remains in the allowlist whenever modules change.

### Registration / update

- `markets/pwa-register.js` registers `service-worker.js` with scope derived from its own script URL and `updateViaCache: "none"`.
- It requests an update on load and when the document becomes visible.
- A controller change after an existing controller triggers one page reload so the new shell is used.
- Browser-level waiting-worker/update/reload behavior has not been executed in this audit environment.

### Demo and session boundary

- `markets/stocks/demo.html` exposes 15 labelled Demo destinations and an aria-live status region.
- `markets/stocks/demo.js` loads the four canonical fixture files with `credentials: "omit"`, validates them through the existing shared Demo adapter, and displays a fail-closed unavailable state if fixtures cannot load. It does not fall back to live data.
- Demo fixture and browser-memory simulation boundaries are retained; do not represent session-only Demo state as durable account persistence.
- Full reload, tab close/reopen, offline reload, authenticated account-switch, and private-session leakage tests were not executed here.

### Language / accessibility / mobile

- The Hindi/English toggle script is loaded by the Markets landing page and Demo page. The Demo toggle has an accessible label and the screen navigation has an aria-label; dynamic fixture status uses `role="status"` and `aria-live="polite"`.
- Static source inspection alone does not establish complete translation coverage, persisted language restoration, keyboard operability, contrast, screen-reader announcements, or touch target sizing.
- The Android bottom-dock candidate includes a dedicated dock guard and responsive shell modules in the service-worker allowlist. Actual safe-area, dynamic viewport, scroll clipping, and device touch behavior remain physical-device checks.

## Evidence and limitations

- Earlier Draft QA work (Chat 60 / PR #243) defines Chromium desktop/mobile/small-mobile, 15-screen, offline-fixture, axe, keyboard and cache-lifecycle coverage. Its own description explicitly leaves physical Android install/update/offline/reconnect and TalkBack as external device blockers.
- Earlier accessibility work (PR #221) records Chromium viewport and contrast checks, but does not replace device screen-reader testing.
- PWA release preparation (PR #302) records that the preview remained SSO-protected and public unauthenticated manifest/service-worker/install verification was not established.
- Android bottom-dock PR #310 explicitly requested exact-branch CI and physical Android verification.
- This audit used GitHub source inspection only. No Playwright/browser execution, GitHub Actions run, physical Android install, TalkBack session, or cross-browser run is claimed as PASS.

## Required exact-head regression gates

1. Strict manifest parse; icon URL/status/dimensions and installability metadata.
2. Service-worker registration scope, install failure behavior, activation, v28 cache cleanup, and update from prior cache.
3. Every local shell dependency resolves; no duplicate/missing precache entries.
4. Offline first install/reload and all four Demo fixtures; reconnect refresh and no stale shell after update.
5. Authorization-bearing requests, POST/SSE, token query strings, and private navigation are never persisted in CacheStorage.
6. Demo screen navigation (all 15), session watchlist behavior, fixture isolation, and no live-data fallback.
7. Hindi/English translation and preference restoration across reload/navigation.
8. Keyboard-only operation, visible focus, accessible names/roles, axe WCAG 2.1 A/AA, and contrast checks in both languages.
9. Desktop, 390px Android-sized, and 360px small-mobile layouts; dock visibility, overflow, safe-area and dynamic viewport.
10. Browser compatibility smoke on Chromium, Firefox and WebKit where CI runners support them.
11. Physical Android Chrome: install, launch, update, offline/reconnect, portrait/landscape, safe-area, touch, and TalkBack.

## Current result

- Source review: completed for the files listed above.
- Static concerns: SVG-only manifest icon declarations require physical Android install confirmation; translation/session and private-cache isolation need executable regression evidence on this exact head.
- Automated exact-head regression: NOT RUN in this source-inspection environment; do not infer PASS from older PRs.
- Physical Android/TalkBack and external public-host install: NOT RUN / BLOCKED pending a reachable non-SSO install URL and device.
- Recommendation: keep this QA PR Draft. Do not merge or deploy until exact-head CI and physical-device release gates are independently recorded.

## Additional static accessibility findings (review follow-up)

The following are source-level findings from the current audit base; they are not axe/browser failures:

- The Demo screen navigation is built from buttons whose selected state is represented by the CSS class `active`; the inspected `demo.js` click handler does not set `aria-current` or `aria-pressed`. Add a programmatic selected-state contract and test it for all 15 screens.
- The five-item Demo quick-navigation buttons in `demo-premium.js` toggle only the `active` class. They do not expose `aria-current` / `aria-pressed`; assistive-technology users may not be told which destination is selected.
- Demo data tables are created in `demo.js` with `th` elements but without explicit `scope="col"`; add column scope and test table header associations.
- The language toggle persists `zenura-language-v1` in localStorage and updates `document.documentElement.lang`, button accessible name and observed dynamic text/attributes. Translation falls back to the English source string when a dictionary key is missing; complete bilingual coverage needs a key-coverage regression.
- The Demo theme switch exposes `aria-pressed`; language toggle exposes a changing `aria-label`. The main terminal navigation uses `aria-current="page"` for its active link and the sidebar includes Escape handling and a keyboard focus loop.
- The bottom-dock guard hides failed image elements only when their bounding boxes intersect the lower 210px of a touch viewport. Its side effects and false-positive behavior must be tested on device before release.

These findings are documentation-only. No application runtime source was changed in this follow-up.

## CI trigger audit (2026-11-29)

- Inspected the workflow definitions on this audit branch: `.github/workflows/s-trade-demo-screen-wiring.yml`, `.github/workflows/markets-pwa-artifact.yml`, and `.github/workflows/indian-market-checks.yml`.
- The Demo screen-wiring workflow has a `pull_request` trigger with path filters for application/test files. This audit PR changes only the Markdown audit record, so the path filter does not match.
- The PWA artifact workflow's `pull_request` trigger is restricted to base branch `release/s-trade-mainline-integration-2026-11-25`; this PR targets `fix/s-trade-android-bottom-dock-viewport-2026-11-28`, so that trigger does not match either. It has `workflow_dispatch`, but no dispatch was issued.
- The Indian-market checks workflow targets `main` for pull requests and does not target this PR's base branch.
- Exact-head workflow lookup for commit `420d70c622fda0717572af0cb1212ff783bf2d96` returned no associated PR workflow runs at the time checked.
- Result: absence of a run is explained by workflow trigger scope/path filters; it is NOT a passing test result. No workflow was dispatched, no runtime source was changed, and no CI status is represented as PASS.
- Safe next step: run the existing Demo/PWA validation workflow against an appropriate QA branch through an authorized Actions dispatch or add a narrowly scoped, non-deploying QA workflow after reviewing repository workflow policy. Keep all release/deploy workflows out of scope.


## Isolated QA workflow added (2026-11-29)

- Added `.github/workflows/s-trade-chat118-qa.yml` on this QA branch.
- It is restricted to push events on this exact QA branch and changes to this audit document/workflow file; it grants only `contents: read`.
- It runs relevant JavaScript syntax checks, parses the four canonical Demo fixtures, runs the existing Demo/PWA regression test set, installs isolated Playwright/axe dependencies, and executes the existing Chromium desktop/mobile, keyboard/reconnect and terminal-page browser smoke scripts.
- The workflow contains no deploy, publish, Supabase, broker, credential, or Crypto steps.
- The workflow file was added in commit `8b53fbcc33936ccf1daf947cc4ff9ab9aeac41c6`. The available workflow-run lookup helper only reports pull-request-triggered runs, so it cannot confirm this push-triggered run. Until a run and its job logs are visible in GitHub Actions, execution remains NOT VERIFIED and no tests are marked PASS.
- Physical Android Chrome installation, hardware safe-area/touch validation and TalkBack still require an actual Android device and are not covered by hosted Chromium.
