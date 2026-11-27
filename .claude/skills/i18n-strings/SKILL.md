---
name: i18n-strings
description: Use when adding, renaming, removing or translating any user-facing string in this app — new labels, buttons, headings, toasts, empty states, dialog text, error messages — or when a screen renders a raw key like "H2H.TITLE" instead of text. Covers the two-file vi/en rule, where keys live, interpolation, and the cache-busting gotcha.
---

# User-facing strings

Every string the user reads is an i18n key. There is no hard-coded Vietnamese or English in
templates. Vietnamese is the default **and** the fallback language; English is optional.

## The two-file rule

Keys live in **both** files and must stay in lockstep:

- `src/assets/i18n/vi.json`
- `src/assets/i18n/en.json`

A key present in only one file is a bug: in the other language it renders as the raw key name
(`H2H.TITLE`) or silently falls back to Vietnamese inside an English UI. Run the bundled checker
after every edit (see Verify).

## Procedure

1. **Find the right group.** The files are a flat map of ~47 top-level groups, one per screen or
   domain area — `NAV`, `COMMON`, `HOME`, `TEAM_MATCH`, `TOURNAMENT_FORM`, `RESULT_ENTRY`, `H2H`,
   `STANDINGS_VIEW`, `PLAYER`, `ERRORS`, … Read the file and reuse the existing group for that
   screen. Only create a new group for a genuinely new screen.
2. **Add the key in the same position in both files**, so the two stay diffable side by side.
   Key names are `SCREAMING_SNAKE_CASE`, value is the display text.
3. **Use it through the pipe** in templates: `{{ 'H2H.MEETINGS' | translate }}`. In TypeScript
   (building a string for canvas, a filename, a toast) use `this.translate.instant('H2H.MEETINGS')`
   with `TranslateService` injected.
4. **Verify** (below).

## Rules that bite

- **Models export keys, not text.** Look at `TOURNAMENT_TYPE_LABELS` / `TOURNAMENT_STATUS_LABELS`
  in `src/app/models/tournament.model.ts`: they map a union member to an i18n *key*, and the call
  site pipes it through `| translate`. Follow that shape for any new label map.
- **Interpolation params must match across both files.** `"DRAWS": "{{count}} trận hoà"` and
  `"DRAWS": "{{count}} draw(s)"` — same `{{name}}` placeholders, or one language renders an empty
  gap. The checker flags this.
- **A new key needs a version bump to show up on a deployed build.** The translate loader is
  `/assets/i18n/{lang}.json?v=${APP_VERSION}` (`src/app/app.config.ts`) specifically so a cached
  old `vi.json` can't pair with new code. Locally this is a non-issue; after `npm run deploy` the
  bump happens automatically via `scripts/bump-version.js`.
- **Reuse before you add.** `COMMON` already holds Save/Cancel/Close/Delete-style words, and
  `TEAM_MATCH.DOWNLOAD` / `TEAM_MATCH.SHARE` / `TEAM_MATCH.SHARE_COPIED` / `SHARE_NO_GROUP` /
  `SHARE_FAILED` are the shared vocabulary for every download/share button in the app, including
  ones outside the team-match screens. Adding a near-duplicate key is how the two files drift.
- **Short vs long variants are deliberate.** e.g. `H2H.TITLE` ("Lịch sử đối đầu") is the page
  heading while `H2H.SHORT` ("Đối đầu" / "H2H") is a compact button label on the ranking page.
  Don't collapse them — widening the short one breaks the button layout.
- **Casing is a template concern.** Values are stored in natural case; uppercase at the usage site
  with the `uppercase` pipe or Tailwind's `uppercase` class, not by storing SHOUTED text.

## Verify

```bash
node .claude/skills/i18n-strings/check-keys.js     # key parity + placeholder parity
npx ng build --configuration development           # templates are type-checked here, not by tsc
```

The checker exits non-zero and prints every offending key path. Both commands must be clean before
reporting the work done.
