# HANDBACK — 031-work-match

- Lane: `codex/plan-m-work-match-acfeb2f784b` @ `/home/codex/repos/ubiquity/work.ubq.fi/.codex-worktrees/plan-m-work-match-acfeb2f784b`
- Base: `26ede76416edbadca4956941e87be69048428943` (clean at start; no commits made)
- Donor: PR #224 head `ce7c8097171fd7eff1d9e30dc353f56523caa302` (via `pr-cleanup-2026/reviews/work.ubq.fi/evidence/pr224.diff`); PR #223 is the same first commit.
- Status: implementation complete, uncommitted, awaiting primary relay of tests/lint/knip/build and UI acceptance.

## Changed files (all within owned writes)

| File                                           | Change                                                                                                                                                                                        |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/home/matching/developer-profile.ts`       | New. Term/repository extraction, bounded (40) ranked terms, defensive owner-scoped localStorage; save/load failures degrade to `null` instead of throwing.                                    |
| `src/home/matching/sort-issues-by-match.ts`    | New. Local weighted scoring (title 4, labels 2.5, body 1, repository 6, price/priority/time opportunity, recency), deterministic `updated_at` tie-break, in-place sort like existing sorters. |
| `tests/developer_profile.test.ts`              | New. Extraction/normalization/cap, empty-profile skip, owner round-trip, storage-write failure, account fence via explicit owner and via cached session, fail-closed malformed data.          |
| `tests/sort_issues_by_match.test.ts`           | New. Term ranking, match beats higher price, null/empty fallback, repository bonus, `updated_at` tie-break.                                                                                   |
| `functions/issue-scraper.ts`                   | +1 line: `repository: issue.payload.repository.full_name` on returned `issues` entries only.                                                                                                  |
| `src/home/scraper/issue-scraper.ts`            | +2 lines: matching import; save profile only in the `status === 200 && success` branch, using the authoritative `username` argument.                                                          |
| `src/home/sorting/generate-sorting-buttons.ts` | `"match"` added first to `SORTING_OPTIONS` (renders in both existing toolbars).                                                                                                               |
| `src/home/sorting/sort-issues-by.ts`           | `case "match": return sortIssuesByMatch(tasks);`                                                                                                                                              |

No package/config/lockfile/AGENTS changes. No unused exports: `DeveloperMatchProfile`, `buildDeveloperMatchProfile`, `saveDeveloperMatchProfile`, `loadDeveloperMatchProfile` and `sortIssuesByMatch` are all consumed by production code; storage key, tokenizer, scoring helpers and label parsers stay module-private (donor knip follow-up).

## Identity fencing (cross-account safety)

- Save key: `devpoolMatchProfile:<login>`, where `<login>` is the normalized (trimmed, lowercased) `username` passed into `startIssueScraper` from `authentication()` / `getGitHubUser().login` — the authoritative identity for the scrape.
- Load key: the same scheme, with the login resolved from the app's exact configured Supabase session key `sb-${SUPABASE_STORAGE_KEY}-auth-token` (same key and convention as `get-github-user.ts`, `get-github-access-token.ts`, `render-github-login-button.ts`) → `user.user_metadata.user_name ?? preferred_username`. No new store, no new dependency, no new package.
- Any resolution/parse failure or missing session returns `null`, so the sort degrades to the documented opportunity score. A later user therefore never reads an earlier user's profile; a logged-out visitor reads nothing.
- Known limitations: a Supabase session stored only in chunked keys (`sb-*-auth-token.N`) or a future session shape without those metadata fields resolves to `null` (fallback only, never a cross-account read).
- If the primary rejects the matching module reading the auth cache, the exact minimal scope expansion is: thread the signed-in login through `fetch-and-display-previews.ts` → `sort-issues-controller.ts` → `sort-issues-by.ts` → `sortIssuesByMatch` (and the `SortingManager` click path), i.e. 3 non-owned files plus the owned switch. Not added silently; current design needs no such plumbing.

## Sorting-manager integration harness

None exists. `SortingManager`/`generateSortingToolbar` require `document`, `window.location`, `MutationObserver` and HTML elements; no jsdom/happy-dom/deno-dom dependency exists in `deno.json`, `deno.lock` or tests. Importing `src/home/sorting/sort-issues-by.ts` in a unit test transitively loads `sorting-manager.ts` → `fetch-and-display-previews.ts`, which throws at module top level without `document.getElementById("view-toggle")`. The closest integration tests (`tests/build_and_server_assets.test.ts`, `tests/server_static_assets.test.ts`) only build/curl assets; they do not execute browser JS. Match visibility/wiring therefore needs real browser UI acceptance (below); a DOM harness would require a new dependency, which is out of scope.

## Validation already run in this worker

- Prettier check on the exact 8 changed files (cached `npm:prettier@3.6.2` with `--no-lock --node-modules-dir=none`, repo `.prettierrc`): **clean**.
- `git diff --check`: clean. No lines >160 chars, no tabs/trailing whitespace in new files.
- Focused Deno tests, ESLint, Knip, build and server runs were **not** executed (per instruction: primary relays under `heavy.lock`).
- Incident (reported for integrity): an attempted `deno check` on the new module unexpectedly began resolving the project's npm import map; the read-only Deno cache blocked the install and it failed, but Deno had created a partial `node_modules/` in the worktree. I removed that artifact; `deno.lock` and `deno.json` are unchanged. The cached Prettier runs later created `node_modules/.cache/prettier` (Prettier's own config cache); that directory is also removed and no `node_modules` remains. No other workspace mutation.

## Exact commands for primary relay

Focused test (type-checks the new modules; no permissions required):

```
deno test --frozen tests/developer_profile.test.ts tests/sort_issues_by_match.test.ts
```

Fast CI-equivalent variant if dependency resolution for `--frozen` type-check is undesirable:

```
deno test --frozen --no-check tests/sort_issues_by_match.test.ts tests/developer_profile.test.ts
```

Required repository validation:

```
deno task lint
deno task knip
SUPABASE_URL=https://example.supabase.co SUPABASE_ANON_KEY=dummy deno task build
deno task format:check
deno task cspell
```

Regression sweep (optional, CI parity): `deno test -A --no-check`.

## Smallest real UI acceptance plan (requires user authorization; no server was started here)

1. `deno task serve` (port 8080, short-lived) on the integrated SHA; open `/` and confirm the `Match` radio appears in both the top and bottom sorting toolbars next to Price/Time/Priority/Activity, with no console errors.
2. Without any profile (fresh/incognito or no `devpoolMatchProfile:*` key), click `Match`: issues render ordered by the existing opportunity score, and Price/Time/Priority/Activity still behave exactly as before (click through each once forward/reverse/clear).
3. Seed a profile without a real scrape. While logged in as `<login>`, in DevTools set `localStorage["devpoolMatchProfile:<login>"] = JSON.stringify({terms:["<word from a visible issue title>"],repositories:["<owner>/<repo>"],updatedAt:Date.now()})`, click `Match`, and confirm the matching task sorts above a higher-priced unrelated task and that a task in the profile repository is boosted. This is the real UI path for scoring + profile load.
4. Fence check: change the seeded key owner to a different login (or log out), click `Match`, and confirm ordering falls back to opportunity score (no error, no cross-account profile).
5. Scraper-wiring check (needs an authorized real scrape session, GitHub + Voyage + Supabase calls): clear `lastFetch_<login>`, reload, confirm a successful scrape writes `devpoolMatchProfile:<login>` with non-empty `terms`, and that `POST /issue-scraper` JSON now contains `repository` on each returned issue. If real scraping is not authorized during acceptance, record steps 1–4 as the UI acceptance and this step as an explicit remaining gap.

## Concerns

- Scoring is the donor's heuristic, including the `Date.now()` recency bonus; a null/empty profile still applies that bonus on top of the opportunity score (donor behavior, REPORT-documented).
- The scraper saves the profile only on a real successful scrape; if the 24h skip path is hit, the previous profile (or fallback) stays.
- Prettier was verified with 3.6.2 because the pinned 3.2.5 is not cached and installing is prohibited; `deno task format:check` (3.2.5) remains the final authority.

## Correction — exact configured session key (resumed worker)

- `getSignedInUsername` no longer scans `sb-*-auth-token` keys. It reads only `sb-${SUPABASE_STORAGE_KEY}-auth-token`, matching the canonical accessor sites, so a stale or foreign project's cached session can no longer select another account's profile. Missing, cleared, or unparseable identity returns `null` (opportunity fallback).
- Save stays keyed by the `username` passed into `startIssueScraper`, so a late response from a previous account is stored under that account's key and can never be presented as the current user's profile.
- Regression added (fails against the previous scan implementation): `loadDeveloperMatchProfile ignores stale and foreign cached sessions` seeds stale (first), foreign, and current session entries with different owners and profiles; load returns only the current profile, and clearing the current session returns `null` instead of the stale entry.
- Tests configure the build-time `SUPABASE_STORAGE_KEY` define via `Object.assign(globalThis, { SUPABASE_STORAGE_KEY: "test-project" })`; explicit `{ storage, username }` injection is unchanged.
- The pre-correction focused run (`45873d114bb71a1ce56897150f725b7ad36fb61066fe306be48427eb24f27cb3` / `b251dc0f-3b4e-4c1b-83e3-dd955bf0f00f`) does not cover the changed resolver; a fresh focused run is required.
