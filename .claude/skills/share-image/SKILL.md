---
name: share-image
description: Use when editing any downloadable or shareable PNG in this app, when changing a screen that has a Tải xuống / Chia sẻ button, or when the exported image looks different from the screen it came from (wrong colours, wrong size, overlapping text, missing labels). Covers the canvas renderers, the dark-mode palette they must mirror, layout maths and how to verify without a browser.
---

# Download / Share images

Every "Tải xuống" and "Chia sẻ" button hands the user a PNG that is **drawn from scratch on a
`<canvas>`**. Nothing in this app screenshots the DOM.

## The trap

**Changing a screen does not change its image.** The renderer is a separate function with its own
hard-coded coordinates, fonts and hex colours. A change to the on-screen card and no change to the
renderer ships an image that no longer matches the page — and nobody notices until someone shares
it. Whenever you touch a screen that has these buttons, either update the matching renderer in the
same change or say explicitly that you left it alone and why.

## The renderers

All but one live in `src/app/features/tournament/team-match/team-match-export.util.ts`:

| Function | Shows | Called from |
|---|---|---|
| `renderPng` | team-match results list + score card | `team-match.component.ts` |
| `renderStandingsPng` | standings tables | `standings-export.component.ts` |
| `renderRosterPng` | Team A/B members with avatars | `teams/roster-export/roster-export.component.ts` |
| `renderHeadToHeadPng` | the head-to-head arena | `players/head-to-head-page.component.ts` |
| `renderResultCard` | one match result card (`results/match-result-image.util.ts`) | `result-entry.component.ts` |
| `renderDoubleElimChartPng` / `renderDoubleElimListPng` | double-elim bracket chart / match list (`tournament/double-elim/double-elim-export.util.ts`; chart positions come from `layoutDoubleElim`, shared with the screen) | `double-elim.component.ts` |

Shared helpers in the same file: `roundRect`, `loadImage`, `drawAvatar`, `ellipsize`,
`downloadBlob`, `shareImage`.

## The contract between component and renderer

Renderers are plain DOM/canvas code. They must not import Angular, `TranslateService` or models.
The component does all the work of deciding *what* to say; the renderer only draws it:

```ts
// component: translate here, pass plain data
return { winsLabel: this.translate.instant('H2H.WINS'), leftWins: s.aWins, /* … */ };
```

So an exported interface (`ExportSummary`, `StandingsTable`, `RosterColumn`, `H2HExport`) carries
already-translated strings and already-resolved hex colours. Keep new fields in that style.

`shareImage(png, title, groupUrl)` is the shared share path: native share sheet on a touch device,
otherwise clipboard + open the tournament's Facebook group, falling back to a download. It returns
a `ShareResult` the component maps to `TEAM_MATCH.SHARE_COPIED` / `SHARE_NO_GROUP` / `SHARE_FAILED`.
Reuse it; don't write a second share path.

## Matching the screen

### Width

The image width must be close to the page container the card lives in, or the same font sizes look
shrunken inside a wider frame. Most of these pages are capped at Tailwind `max-w-2xl` (672px);
`renderHeadToHeadPng` uses **820** for that reason. `renderPng` / `renderStandingsPng` /
`renderRosterPng` still use 1100, which suits their wide tables — don't "fix" those to match the
H2H one without checking how the content fills them.

Everything is drawn at CSS pixels and the canvas is `width * 2` with `ctx.scale(2, 2)` for retina.

### Colours

The canvas cannot see Tailwind or the `html.dark` remap in `styles.scss`, so every colour is a
literal hex that must be copied from that remap. The mapping:

| On screen | Dark-mode hex to use on canvas |
|---|---|
| page background | `#0f1720` |
| `.card` | `#182430` |
| `bg-gray-100` | `#223040` |
| `bg-gray-200` | `#2b3a49` |
| `bg-gray-300` | `#37485a` |
| `border-gray-100` | `#283847` |
| `text-gray-400` | `#94a2ae` |
| `text-gray-500` | `#aab5c0` |
| `text-gray-600` | `#c1cad2` |
| `text-gray-800` / `900` | `#e8ecef` |
| `bg-primary-500` | `#0fa863` |
| `text-primary-600/700` | `#63d69a` |
| `bg-accent-red` | `#e5484d` |
| `accent-amber` | `#f5a623` |
| `accent-blue` | `#3b82f6` |

Note the older three renderers predate this and use `#1a2431` / `#212d3d`, which are *not* in the
remap. That inconsistency is known; only `renderHeadToHeadPng` is aligned. Match the table above
for new work.

A CSS `radial-gradient(115% 80% at <corner>, …, transparent 55%)` is an **ellipse that stops at
55%**. `createRadialGradient` is a circle fading to the far edge — translating one to the other
naively washes the whole panel in colour. See `cornerGlow()` for the correct translation
(`translate` + `scale` + a `0.55` colour stop).

## Canvas discipline

- **State leaks between draws.** `fillStyle`, `font`, `textAlign`, `strokeStyle` and `lineWidth`
  persist until reassigned. Set every one you depend on, immediately before the draw that uses it.
- **`save()` / `restore()` around any `clip()` or transform**, and remember `restore()` also rolls
  back `fillStyle`/`font`/`textAlign`.
- **`textBaseline = 'middle'`** is set once at the top of each renderer; all the y coordinates are
  centre lines, not baselines.
- **Work out the bounds.** Coordinates are manual, so before adding an element compute the top and
  bottom of it and of its neighbours (roughly: cap height ≈ 0.72 × font px, centred on y) and check
  it sits inside its card and clears the next element. Overlapping text is the usual bug here, and
  it is invisible until someone opens the file.
- **Avatars may fail to load.** `loadImage` resolves `null` on error or after 5s (Firebase Storage
  URLs are cross-origin), and `drawAvatar` then falls back to initials. Never assume a picture.
- **Long text must be cut.** Use `ellipsize(ctx, text, maxW)` for anything user-supplied —
  tournament names, player names, club lists.

## Verify

```bash
npx ng build --configuration development
```

That is the limit of what can be checked automatically: **the canvas only runs in a browser, so
the image cannot be rendered or inspected from here.** After the build is clean, walk through the
layout maths in the diff, then ask the user to press Tải xuống once and confirm — and say plainly
that the visual result is unverified rather than implying it was checked.
