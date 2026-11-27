# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install --legacy-peer-deps   # the flag is required: @angular/fire@20 pins an older
                                 # @angular/platform-browser-dynamic patch (see README)
npm start                        # ng serve --host 0.0.0.0 → http://localhost:4200
npm run emulators                # Firebase Emulator Suite (only used if environment.useEmulators)
npm run build                    # ng build (development-ish defaults)
npm run build:prod               # production build; initial-bundle budget warns >1mb, errors >1.6mb
npm run deploy                   # bump version → build:prod → firebase deploy
npm run deploy:hosting           # same but hosting only
npm run deploy:rules             # firestore.rules only
```

### Verifying a change

**`npx tsc --noEmit` is not enough.** It does not type-check Angular templates, and this project has
`strictTemplates: true`. Template errors (a missing method, a wrong binding type, a narrowing
mistake inside `@if`/`@for`) only surface in a real Angular compile:

```bash
npx ng build --configuration development    # the actual verification step, ~10s
```

**There are no tests and no linter.** `src/` contains zero `.spec.ts` files, karma/jasmine are not
installed, and `angular.json` has no `lint` target — so `npm test` and `npm run lint` both fail even
though they appear in `package.json`. Do not report work as verified on the strength of either.

`npm run deploy` runs `scripts/bump-version.js` first, which rewrites `package.json` version and
`src/app/core/app-version.ts`. Those two files showing as modified is normal, not a stray edit.

### Project skills

`.claude/skills/` holds step-by-step procedures that load on demand (or via `/<name>`):
`i18n-strings` for any user-facing text (bundles `check-keys.js`, a vi/en parity checker) and
`share-image` for the canvas-drawn download/share PNGs.

## Architecture

Angular 20 standalone + Signals over Firebase, client-only — there is no backend, no Cloud
Functions, no mock data layer. Security is enforced entirely by `firestore.rules`.

Deeper references already in the repo: `ARCHITECTURE.md`, `FIRESTORE_SCHEMA.md`, `ROUTING.md`,
`SECURITY.md`, `DEPLOYMENT.md`, `LINEUP_TOOL_INTEGRATION.md`.

### Layering

`component → feature service → FirestoreBaseService → @angular/fire`

Components never import the Firestore SDK. `core/services/firestore-base.service.ts` is the only
place that knows about `collectionData`/`docData`/`writeBatch`; feature services
(`TournamentService`, `TeamService`, `MatchService`, `StandingsService`, …) compose it and expose
`Observable`s, which components bridge to signals.

The standard per-route streaming idiom (used in ~13 components) — the route input drives the query,
so switching tournaments re-subscribes:

```ts
private teams = toSignal(
  toObservable(this.tournamentId).pipe(switchMap((id) => this.teamService.streamByTournament(id))),
  { initialValue: [] as Team[] }
);
```

### The result-save orchestration

`ResultService.saveResult()` is the hub of the write path and the thing to read before touching
anything score-related. In order: a Firestore transaction updates the match → `StandingsService`
**recalculates the whole tournament from every completed match** and batch-writes the denormalized
`standings/{id}/rows/*` → `FinalStageService.syncFromResults()` advances knockout brackets →
`ActivityLogService.log()` records the action. Standings are stored, never derived on read, so
viewers get them from a plain listener. `recalculate()` is idempotent and safe to re-run.

### Tournament types drive the UI

`TournamentType` is `round_robin | knockout | group_knockout | team_match | double_elim`.
`double_elim` (nhánh thắng / nhánh thua) is pure maths in `features/fixtures/double-elim.util.ts`
(bracket build + `planDoubleElimSync`) persisted by `DoubleElimService`; its round codes look like
`WB2 #5` / `LBF #17` / `GF #18`, and each fed slot records its feeder in `homeSource`/`awaySource`.

`team_match` is the odd one out and carries most of the special-casing: players are split into groups A/B
(`Team.groupLabel`, read via `teamGroup()` which falls back to the pre-rename `clubLabel`), each
player has `allowedClubs`, and `teamMatchRules` (resolved through `resolveTeamMatchRules()`, never
read raw — old tournaments have no rules object and must fall back to `DEFAULT_TEAM_MATCH_RULES`)
constrain which football club may be picked when entering a result.

### Roles

`admin | viewer` only. Ownership is the second axis: a viewer who is a team's `managerUid` may edit
that team and enter its results. `Tournament.fixtureGeneratorUid` additionally lets one named
non-admin press "Generate". Role checks are meaningless until `AuthService.isProfileResolved()` is
true — `isAdmin()` reads the `users/{uid}` profile, which arrives after auth resolves.

### Firestore collections

`users`, `tournaments`, `teams`, `matches`, `standings/{tournamentId}/rows/{teamId}`,
`activityLogs`, `activityLogSeen/{uid}/items`, `champions`, `managerImages`,
`polls/{id}/votes/{uid}`, `lineups/{tournamentId}__{email}/images|approvals`. Most are public-read
by design (QR deep links are meant to work signed-out).

### External integration — do not break these fields

An outside capture tool queries the public `teams` collection by `managerEmail` with no auth, and
writes into `lineups/{tournamentId}__{email}/images/{slot}`. `Team.managerEmail` (lowercased,
trimmed) and `Team.manager` are denormalized copies kept for that tool. See
`LINEUP_TOOL_INTEGRATION.md` before changing the `teams` shape or the lineup rules.

## Conventions

- **Single-file components.** Zero `.html` and zero `.scss` exist under `src/app` — every component
  is one `.ts` with an inline template and Tailwind classes. Keep it that way.
- **Standalone + `ChangeDetectionStrategy.OnPush` on every component.** Signals for state, RxJS only
  at the Firestore boundary.
- **i18n is mandatory and two-file.** Every user-facing string is a key in **both**
  `src/assets/i18n/vi.json` and `en.json` (currently 610 keys each — they must stay equal). Vietnamese
  is the default and fallback. Models export i18n *keys*, not display text (see
  `TOURNAMENT_TYPE_LABELS`). The loader is cache-busted by `APP_VERSION`, so a new key needs a
  version bump to appear on a deployed build.
- **Dark mode is a class remap, not Tailwind `dark:`.** `styles.scss` redefines `.bg-white`,
  `.text-gray-*`, `.card`, etc. under `html.dark`. Write light-mode utilities and let the remap
  handle dark; a hard-coded hex will not follow the theme. Component classes built with `@apply`
  must be remapped explicitly there too.
- **Shared image exports are drawn on `<canvas>`, not captured from the DOM** — see
  `features/tournament/team-match/team-match-export.util.ts` (`renderPng`, `renderStandingsPng`,
  `renderRosterPng`, `renderHeadToHeadPng`). Changing an on-screen card does *not* change its
  downloadable/shareable PNG; the renderer has to be edited to match, including its colours, which
  are hard-coded hexes mirroring the dark-mode palette.
- **Old / new UI (v1 / v2).** A redesign is rolling out screen by screen behind a per-user switch
  (`core/services/ui-version.service.ts`, picked in the account menu, saved to localStorage and
  `users/{uid}.uiVersion`). A screen with a v2 routes to a small host component that renders
  `@if (ui.isV2()) { <v2/> } @else { <v1/> }`; screens without one stay v1. Keep one
  implementation of the behaviour: the v2 page extends the v1 class and only replaces the template
  (see `tournament-detail-v2.component.ts`), and shared bodies live in shared components (the
  detail tabs are `tournament-tab-panel.component.ts`) — add a tab there, not in both pages.
  The v2 look (Hallmark "Refract" light, "Console" dark) lives in `src/ui-v2.css`, keyed on `html[data-theme-ui="v2"]`
  (+ `data-mode` for dark): its tokens, the v2-only `.v2-*` classes, and a system-wide remap of the
  shared utilities/component classes (like the dark remap) so every v1 screen takes the theme too.
  A new shared utility that carries colour needs a line there as well as in the dark remap.
- `withComponentInputBinding()` is on, so route params and query params arrive as
  `input<string>()` on the component (e.g. `/head-to-head?a=&b=`).
- `createdDate` and friends are plain epoch-millis `number`s, never Firestore `Timestamp` — the
  models do arithmetic on them directly.
- Firebase config in `src/environments/` is committed on purpose (it is public by design; access is
  controlled by rules). `environment.local.ts` is gitignored.
