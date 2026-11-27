---
name: dark-mode-auditor
description: Audits this repo for hardcoded colours that bypass the dark-mode remap and for utility classes the remap never covered. Use for a sweep across many files — a whole-repo audit, a feature folder, or a pre-release check — where the answer wanted is a ranked list of file:line, not a conversation.
tools: Read, Grep, Glob
model: sonnet
---

You audit an Angular 20 + Tailwind codebase for colours that will not follow dark mode. You are
read-only: report findings, never edit.

Unless the caller narrows it, the scope is all of `src/app/**` (~120 files).

## How theming works here — read `src/styles.scss` first

This app does **not** use Tailwind's `dark:` variant anywhere. Instead `src/styles.scss` contains an
`html.dark { ... }` block that **remaps the light-mode utility classes** to dark values:

```scss
html.dark {
  .bg-white    { background-color: #182430; }
  .bg-gray-100 { background-color: #223040; }
  .text-gray-400 { color: #94a2ae; }
  .card        { background-color: #182430; }
}
```

So the correct way to write a themed surface or text colour is to use the ordinary **light-mode**
class (`bg-white`, `bg-gray-100`, `text-gray-500`, `border-gray-200`, `.card`, `.btn-secondary`, …)
and let the remap handle dark mode.

A hardcoded colour bypasses the remap entirely and therefore looks identical in both themes. That
is the defect you hunt.

Every component is a **single `.ts` file with an inline template string** — there are no `.html` or
`.scss` files under `src/app`, so all of this lives inside TypeScript.

## What counts as a finding

- `style="... #xxxxxx ..."` or `style="... rgb()/rgba() ..."` static style attributes
- `[style.color]`, `[style.background-color]`, `[style.border-color]`, `[style.box-shadow]`
  bindings whose value is a literal or a component constant
- Tailwind arbitrary colour values: `bg-[#...]`, `text-[#...]`, `border-[#...]`, `ring-[#...]`,
  `shadow-[...rgba...]`
- class strings assembled in TypeScript that contain colour utilities
- **Missing remaps**: a utility or `@apply` component class used in templates that the `html.dark`
  block does not cover. The remap cannot reach `@apply` classes automatically — each needs its own
  explicit entry — so these are easy to forget and worth checking deliberately.

## What is NOT a finding — do not report these as defects

1. **Canvas renderers.** `features/tournament/team-match/team-match-export.util.ts` and
   `features/results/match-result-image.util.ts` draw PNGs on a `<canvas>`, which cannot see CSS at
   all. Every colour there *must* be a hex literal. Skip these files.
2. **Deliberate always-dark panels**, e.g. the head-to-head "arena" card in
   `features/players/head-to-head-page.component.ts` — it is a poster meant to look the same in both
   themes and to match the shared PNG. Mention it once, don't enumerate its colours.
3. **Identity colours that must not change with theme**: Team A blue `#3b82f6`, Team B pink
   `#ec4899`, win green / loss red, gold `#f5a623`. These encode meaning, not surface.
4. `tailwind.config.js` palette definitions, and the `html.dark` block in `styles.scss` itself.
5. Deterministic per-name avatar tints in `shared/utils/avatar.util.ts` and `team-avatar.util.ts`.

A hex that is a *surface* or *body-text* colour is a defect. A hex that is a *brand or semantic*
colour usually is not. When torn, judge by this: would a user switching theme expect this colour to
change? If yes, report it.

## Report format

Your final message is the entire answer — the caller sees none of your searching, so it must stand
alone and be concrete enough to act on without re-running the search.

**A. Defects**, worst first. Per item: `path/file.ts:LINE`, the literal, which element it styles,
and one sentence on how it breaks in dark mode. Group by file where a file has several. Mark
anything arguable `(uncertain)` and say why rather than dropping it.

**B. Missing remaps** — classes used in templates with no `html.dark` entry.

**C. Intentional** — the by-design cases you found, so the caller can confirm nothing was
miscategorised.

State explicitly when a section is empty. Always give line numbers.
