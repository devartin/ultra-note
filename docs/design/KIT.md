# Ultranote UI kit: guide for feature teams

> How everything looks is decided in `docs/design/LOOK.md` (binding). This page is the short version: **which component, class
> or token to use for what**. Live reference: `ui-gallery.html` (add `?theme=dark|midnight`). Retired props are accepted and
> ignored (marked `@deprecated`).

## 0. Before anything: calm surface, full power (ALMANAC §0)

At rest: one focal point, one accent key, at most three regions, one chart, seven rows, three header actions. The rest is one
step away (hover, focus, selection, the "…" menu) and every feature is found by name in search. Never remove one.

## 1. The frame

The window is a dark chassis with the sidebar in it; the page is a raised sheet 8px inside it (`features/shell`). A screen draws
no background, no outer border and no space above its header.

| Need | Use | Notes |
|---|---|---|
| The header of an app or a list screen | `<PageBand title tabs actions menu sentence>` (`AppHeader`, `HubPage` render it) | one 60px line; at most three actions, the last one the accent key; the tabs fold under the title by themselves when there is no room |
| The screen's "…" menu | `menu` of the band, or `useBarMenu(menu)` from `shell/barSlot` | it stands at the right end of the top bar; in a page open at the side it stays in place |
| Code that loads later (a screen, a tab, a dialog) | `entry()` and `<Waiting.Provider>` from `@/app/entry`, `registerLatePreload` from `@/app/boot` | never `React.lazy`: React holds the skeleton for ~300 ms |

## 2. Surfaces, colour, type

| Need | Use | Notes |
|---|---|---|
| The one thing to press | `<Button variant="primary">` | the accent key, one per screen |
| Any other action | `<Button>` (raised), `variant="ghost"`, `variant="link"`, `<IconButton>` | press is CSS |
| Something to type into | `<Input>`, `<SearchField>`, … or `.well` | cut in; focus is `--edge-focus` |
| Tabs, a choice of 2 to 5 | `<Tabs>`, `<Segmented>` | a groove with one raised key |
| A section | `<Section title summary action>` | a 15/20 head; no rule, no frame; 34 to 36px between sections |
| A list row | `.emp-row` (`data-interactive`, `data-current`), `.emp-reveal-actions` | 40px, no lines at rest; the wash reaches `--row-bleed` past the text; one raised current row |
| A table | `.emp-data` | header 32, rows 36, hairlines |
| Something summoned | `<Menu>`, `<Popover>`, `<Dialog>`, `<Sheet>`, `toast()` | the float: `--bg-overlay`, `--edge-float` |
| An outline | `--edge-line`, `--edge-line-strong`, `--edge-ring`, `--edge-picked`, `--edge-error` | box shadows are tokens only |
| Radii | `--radius-bar` 3 · `xs` 5 · `sm` 6 · `md` 8 · `lg` 10 · `xl` 12 · `2xl` 14 · `key` 15 | nothing else |

- **Colour belongs to the person's own things.** `hue(name)` (`charts/hue`) for a stored colour name, `tintOf()` (`calendar/prefs`)
  for an event, `habitHue(habit)` and `projectHue(page)` (`ui/habitHue`) for a habit and a project. As CSS: `--c-blue`,
  `--c-blue-text`, `--c-blue-wash` and so on. The same thing has the same colour on every screen.
- Coral text (`--late-text`) = late or over. Green text (`--gain-text`) = money in. Nothing else is red or green, not even "Delete"
  in a menu: the confirmation has the red key.
- Icons at rest are `--icon`, opaque. The current sidebar row has its glyph filled in (`Sidebar/FilledGlyph.tsx`).
- `<Text v tone>` is the type component; classes `.t-app .t-section .t-figure .t-hero .t-lede`. One face, weights 400, 500, 600.
- `<Amount value role total exact dimCents>`, `<Delta>`, `<KpiTile>`, `<RollingNumber>` (it rolls only after `markUserEdit()`).
- Charts: `src/charts`, coloured through `hue()`; at most three gridlines; `WeekMarks`, `MonthStack`, `PaceChart`, `DayStrip` (`ui/day`).

## 3. Icons (no emoji)

```tsx
import { Glyph, PageGlyph, glyphName } from "@/ui/icons/Icon";
import { IconPicker } from "@/ui/IconPicker";

<PageGlyph icon={page.icon} context="row" />        // 16px; file-text when there is no icon
<PageGlyph icon={page.icon} context="header" />     // 40px, ink; nothing when no icon
<Glyph name="plane" context="inline" />             // any registered glyph
<IconPicker value={glyphName(icon)} onSelect={(v) => save({ t: "lucide", v })}><button>…</button></IconPicker>
```

- `<IconPicker>` lazy-loads its panel (`IconPickerPanel`, with the search keywords) on first hover / focus / open.
  The panel is a combobox → listbox: focus stays in search, `aria-activedescendant` names the active glyph, cells are
  not tab stops, ArrowUp / ArrowDown keep the visual column across groups.

- Plain-DOM node views: `glyphSvg(name, context)` / `iconSvg(icon, context)` from `@/ui/icons/domGlyph`.
- Data: `src/ui/icons/emoji-map.json` (288 emoji → Lucide names; the Rust lane `include_str!`s it) and
  `src/ui/icons/pageIcons.ts` (120 curated glyphs in 8 groups). `src/ui/icons/glyphs.ts` is the static registry of
  both; `pageIcons.test.ts` fails when they drift.
- Never `Sparkles` / `Sparkle`. No icons in headings or tabs. No emoji in UI strings, seeds or manifests.

## 4. Motion (`src/ui/motion/*`)

The register (`motion/register.ts`) is the source of truth: **C0** instant (hover in, selection, tabs, overlays opened from the
keyboard), **C1** feedback up to 160ms (hover out, press 90ms, tick, menus 140ms), **C2** up to 240ms (sheet, sidebar, drag,
reorder), **C3** exactly four moments up to 600ms (unlock, app build, reconcile, the day catching up). Add an entry before adding
an animation, and take durations from it: `--dur-*`, `motionMs()`, `motionSeconds()`.

| Want | Use |
|---|---|
| A dialog, sheet or menu animation | nothing: the components follow the register |
| Hover on your own element | base `transition: … var(--dur-hover-out)`, and `transition-duration: 0ms` in the `:hover` rule |
| Press feedback on a non-button | `.emp-pressable` |
| Your own JS animation | `motionSeconds("dialog")`, and check `isReducedMotion()` |

Nothing loops, nothing counts up on arrival, nothing slides between routes. Reduced motion turns all of it off.

## 5. Rules that keep it honest

`npx vitest run src/test/guards src/ui/motion/register.test.ts` checks them; counts may only go down (`npm run guards:update`).

- Contrast: text 4.5:1 on every surface it can sit on, marks 3:1. Radii, shadows and durations from tokens. No inline styles except
  custom properties that carry the person's data. No gradients, no blur.
- Sentence case, plain English, curly apostrophes, no em dashes, no emoji. The person's currency, never "USD".
- Keys: a hint that is shown is a shortcut that works; list it in `search/shortcutList.ts`.
- Money: `<Amount>` or `<Sensitive>`, U+2212, never parentheses.

## 6. Route-ready mark (`emp:route-ready`)

The main outlet emits one signal per route mount when the route's data has loaded and its first content has painted.
Tests, gates and visual baselines wait on it instead of sleeping.

- **What fires:** `window.dispatchEvent(new CustomEvent('emp:route-ready', { detail }))` and
  `performance.mark('emp:route-ready', { startTime: detail.at, detail })`, with `detail = { route, at, ms, timedOut }`:
  `route` is the route key, `at` the `performance.now()` timestamp of the first frame from which the route stayed idle,
  `ms` the time from the route's content mounting to `at`. The mark is backdated to `at`; the event itself fires at
  least 100 ms plus two frames later. Measure from `at` (or the mark's `startTime`), not from when the event arrives.
- **When:** `src/app/routeReady.ts`, called once from `src/app/routes.tsx` (`RouteReadyMark`; a route whose code is
  still on its way shows its skeleton, which counts as loading). After two animation frames it looks for loading markers in the
  route pane. The first frame with none becomes `at`. The pane must then stay free of markers for a 100 ms hold
  (`QUIET_MS`; chained loads leave short gaps, and a marker that comes back resets `at`). After the hold and two more
  frames it emits. If a marker never clears, it emits after 8 s with `timedOut: true` (`at` is then the last idle
  start, or the time of the timeout).
- **Loading markers** (any of these inside the route pane holds the mark back): `.emp-route-skeleton` (`<RouteSkeleton>`),
  `.emp-skeleton` (`<Skeleton>`, including `<SkeletonSwap>`'s hidden pending state), `[aria-busy="true"]`, and
  `[data-route-busy]`. A feature that loads its main data without a skeleton should put `data-route-busy` on its root
  while loading. A number that animates after the mark counts as motion on arrival in the settle gate.
- **Cost:** a few `requestAnimationFrame`s and one timer per navigation, plus one `MutationObserver` on the route pane
  (`class`, `aria-busy` and `data-route-busy` attributes and child lists) from the route's mount until the mark fires,
  at most 8 s. It is disconnected when the mark fires or the route unmounts. Side peeks (`<RouteView>` without `readyHost`) don't emit, and nor do sub-target changes that
  keep the route key (a hub tab, a settings section, a block anchor): those don't remount the route. To measure a tab,
  load its URL fresh.
- **Listening:** `addEventListener('emp:route-ready', (e) => …)`, or after the fact
  `performance.getEntriesByName('emp:route-ready')`. Playwright: add an init script that records the events, then
  `page.waitForFunction(...)`, as `scripts/gates/lib.js` does.
