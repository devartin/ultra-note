> **ON HOLD, 12:45. THE OWNER REJECTED THIS LOOK** ("I don't really like the almanac design. It looks kind of AI generated").
> Do not apply any styling from this file: no display serif, no engraving, no navy-and-red ink, no big date numeral.
> **Section 0 (calm surface, full power) and the structure in sections 3, 4 and 5 (order, budgets, what goes where) stay
> binding.** The new look will be `docs/design/LOOK.md`. If your task is a redesign and that file does not exist yet, wait for
> it (check once a minute); bug fixing goes on as normal and needs no look.

# Ultranote design language v4: "Almanac"

**Status:** binding for all UI work, desktop and iPhone. It wins over `docs/DESIGN.md`, `docs/design/KIT.md` and SPEC where
they disagree. Still in force from DESIGN.md: money typesetting (§6), the motion register (§7) with the changes in §8 here,
no emoji and one glyph family (§8 there), and the copy rules. IPC contracts do not change.

**The idea.** A personal almanac: an app that opens on *today*, beautifully typeset, and always tells you something useful
about now. Prussian ink on clean white. One display serif, used with conviction for dates, titles and headline figures; a
quiet sans for all work. Charts look engraved. Colour says *where* you are and *what needs you*, nothing else.

**The order of priorities when they conflict:** obvious to a newcomer, then calm, then fast, then beautiful. Never the
reverse.

## 0. Calm surface, full power (the owner's rule; it wins over every other section)

"I don't want you to overstimulate or overwhelm the user" **and** "I don't want you to cut features because there's a lot
going on the screen." Both hold. The answer is *layers*, never removal.

**Layer 1, at rest:** what this screen is for, the one thing that matters now, and the main action.
**Layer 2, one step away:** appears where you are working: on hover, on focus, on selection, by opening a row or a
section, in one clearly labelled **More** menu.
**Layer 3, always reachable:** the command palette and keyboard shortcuts reach every feature, by plain names.

Attention budget for what is visible at rest in one window (navigation not counted):
- **One focal point.** One headline figure or title, one primary key. Squint at the screen: one thing stands out.
- **At most 3 regions** (for example: summary, chart, list). A fourth goes behind a tab, a section that opens, or below
  the first screenful with a heading that says what it is.
- **At most 1 chart** in the first screenful. **At most 7 rows** in any list on a summary screen, then "12 more".
- **At most 3 actions** in a header, then More. Row actions appear on hover or focus (on touch: swipe or press and hold).
- **At most 2 pieces of metadata per row**, and none that repeats what the section already says.
- **Counts and badges only when they need the person to act.** Zero, "up to date" and "3 of 6" are not news.
- **Whitespace is part of the design**: 32 to 40px between sections, 24px side to side. Density belongs inside working
  tools (tables, spreadsheets, transactions, budget rows), where people chose to go deep; there the *data* is dense and the
  *controls* are quiet.
- New people see less: options, properties and tabs that need data appear when there is data for them.

**Nothing may be lost.** Every feature reachable today stays reachable, in at most two steps from its screen and by name
from the palette. A list of all of them (1,975) was made before 1.0; a redesign that drops one is a bug. When something moves out
of sight, leave a clear path (a count, a label, a More menu), never a hidden gesture as the only way.

## 1. Colour (tokens keep their existing names)

| Token | Light | Dark | |
|---|---|---|---|
| `--bg-canvas`, `--bg-surface-1` | `#ffffff` | `#0a1a2b` | the page |
| `--bg-window` | `#f1f5f8` | `#071422` | window, sidebar |
| `--bg-surface-2` | `#ecf1f5` | `#0f2337` | beds, wells |
| `--bg-surface-3` | `#dfe7ee` | `#183149` | tracks |
| `--bg-overlay` | `#ffffff` | `#132a41` | menus, dialogs |
| `--bg-inverse`, `--text-primary` | `#0a2036` | `#eaf1f8` | Prussian ink |
| `--text-secondary` | `#40546b` | `#aebdcf` | |
| `--text-tertiary` | `#5a6b83` | `#8596ab` | at least 4.5:1 on canvas |
| `--border-subtle` / `--border` | ink at 9% / 13% | `rgba(190,214,240,.10)` / `.15` | hairlines |
| `--border-strong` | ink at 50% | `rgba(190,214,240,.42)` | checkbox, field edge on focus |
| `--state-hover` / `-active` | ink at 4.5% / 9% | `rgba(190,214,240,.06)` / `.12` | |
| `--now` (new), `--now-text`, `--now-wash` | `#cb2f14`, wash `#fdebe7` | `#ff8066`, wash `#3a2430` | the present moment, late, over budget, today |

Midnight keeps the dark ink values on a true black canvas. Old values had a warm grey cast; none may remain.

**Area inks.** An area is a place. `data-area` on a container sets four roles: `--area` (fills, chart ink), `--area-text`
(text and icons), `--area-wash` (soft bed), `--on-area`. Components use only the roles and never know the area.

| `data-area` | Covers | Light | Dark |
|---|---|---|---|
| `writing` | documents, projects, spreadsheets, databases, Studio, search | `#154f94`, wash `#e8eef8` | `#8dbaf7`, wash `#12304f` |
| `money` | Money, Investments, Markets, Taxes | `#0a604a`, wash `#e5f0ec` | `#5bcfab`, wash `#0c3037` |
| `doing` | Tasks, Habits, Calendar | `#6b2f63`, wash `#f4eaf2` | `#dba3d2`, wash `#33203a` |
| none | Home, settings, dialogs | Prussian ink | |

Where area ink appears: the app title, the block cut through the sidebar's current row, active tab underline, section
figures that are ordinals, chart marks, links inside documents (`writing`), checked fills. Where it never appears: body
text, borders of everything, big tinted panels, more than one area ink on a screen (Home and welcome excepted).
Gain/loss colours stay on deltas only. `--now` is never decoration: if it is red, it is now, today, late or over.
The accent setting stays; the default is called "Ink" (stored value `graphite`), and a chosen accent changes only the
primary key, checked fills, focus and selection.

## 2. Type

- **Display:** Newsreader with optical sizes (`newsreader-latin-opsz-normal.woff2`, already in node_modules), token
  `--font-display`, `font-optical-sizing: auto`, weight 400 to 500, tracking -0.02em at 32px and up. Use: the date, app
  and document titles, section heads (18/24, 500), headline money figures, ordinals in lists, welcome. Never: controls,
  table cells, menus, body UI, figures that must align in columns.
- **Working type:** IBM Plex Sans, tabular figures, 400 by default. Sidebar rows 13/28 at 400, current row 500. Bold is
  for the one thing that matters in a row.
- Sizes: Home date numeral 104, weekday 44, app title 34/40, document title 44/50 (`text-wrap: balance`; wraps well at 3
  lines), money hero 44/48, second figures 24/28, section head 18/24. A document's own body stays Plex 16/26; the serif
  body remains the per-page choice. Document titles use the display face.

## 3. Structure of every screen

1. **No dead space.** Content starts 20px under the top bar. App title, tabs and actions share one band (title left, tabs
   on its baseline, actions right), at most 64px tall. No taglines under titles.
2. **One useful sentence** near the top that answers "so what?" in plain words, computed, never filler: "33 min left, then
   free until 3:30 PM"; "$335 a day for the 4 days to go"; "2 late, 3 due today".
3. **Sections** are a 1px ink rule, a serif head, a quiet count or summary, one text action at the right. Rows 34px.
4. **One primary key per view** (ink). Everything else is a quiet key or text.
5. **Every empty state is an invitation**: what goes here, in one sentence, and the one button that starts it.
6. **Widths:** content max 1180px (documents 720px). At 900px and below: one column, side columns move under, nothing
   overlaps or prints over anything else. Test 800, 900, 1180, 1440 and 1920.

## 4. Sidebar and top bar

Order: workspace name (serif) · Search field and an ink **New** key side by side · Home, Calendar · **Apps** · Favorites
(only when there are any) · Projects · Documents · Spreadsheets · footer (status in words, Trash, Settings).
Apps come right after Home and Calendar because they are what the product does; at 900px tall every app is visible.
- A favourite shows a star in its own section and is not listed twice at the top level while Favorites is open.
- An app row shows a value only when it needs you ("2 late", "12 to review"), quiet, right-aligned; otherwise nothing.
- Projects, Documents and Spreadsheets show at most 5 rows each at rest (most recently used first unless the person has
  ordered them), then "8 more", which opens in place and stays open. Section actions ("+") appear on hover or focus.
- The current row is cut through to the page (page-coloured, no right border) with a 4px block of the area's ink.
- Top bar at the right, on every page except Home and Calendar: the next event today as text ("3:30 PM Website relaunch
  sync"), hidden when there is none, hidden below 1000px.

## 5. Home

Home answers one question: *what now?* At rest it shows four quiet things, with room to breathe:
1. **Date lockup** (at most 110px tall): numeral, weekday over month, and the status sentence, which is the focal point:
   "33 minutes left in Copy review, then free until 3:30". A holiday is named in `--now-text`. No sunset, moon, week or day
   numbers.
2. **Capture**, full width, 44px, directly under the date: a clear field with a Task / Note / Expense choice that switches
   itself while you type (`-12.50 coffee`) and one example in the placeholder. The help text shows only while it has focus.
3. **The day**: the engraved band (64px; hours passed inked in, the now line in `--now`, events as blocks, no names on it,
   names on hover) joined to **one list, Today**: events and tasks together in time order, then tasks without a time, late ones
   first. At most 7 rows, then "6 more". Not separate Agenda and To do sections.
4. **A quiet side column** (below the list under 1000px): **Habits** as one row of circles to tick; **Money** as one
   sentence ("$1,342 left, $335 a day until Dec 1") and, only if something needs action, one line ("12 to review").
   *Recent* is a closed section at the foot of the page; it is also what Search shows first.
Each app's block appears only if that app is set up. People can hide any block from its own menu, and bring it back from
Home's More menu. Ticking something inks one stroke in the band (160ms): by evening the band shows a finished day, and that
is the quiet reason to come back.
A new workspace shows the date, capture and one invitation at a time, not a wall of empty sections.

## 6. Welcome and lock

- **Welcome**, one screen: left, "Welcome to Ultranote", one sentence, the name field, Continue. Right: big tiles, one per
  area, each with name and one-line purpose, engraved pattern in its area ink. Off = paper with an ink outline; on = solid
  ink fill that spreads from the pointer (240ms) with a check. Notes and documents is on and says "Always included".
- **Keep it private?** as in the 1.0 brief, two equal choices in the same language.
- **Lock:** ink ground, the engraved year ring (365 daylight lines, today in `--now`), the date, the password field.

## 7. Charts (engraved)

- Time series with an area: vertical hairline strokes under an ink line, `--area` ink; relative to a start value, strokes
  above are gain and below are loss. Comparison bars (budget, spending) are **solid**, 6px, `--area`, over in `--now`.
- One continuous "today" line runs through all rows of a month chart. Pace is a dotted line labelled in words.
- Habits: day marks as solid cells with day letters; longer history as tally strokes.
- No rings, donuts, gradients or grid boxes. Axis labels Plex 11. Strokes are drawn once per device pixel column (SVG
  pattern or canvas), never one DOM node per stroke.

## 8. Motion

Everything in the register stays. The signatures are: vault unlock; app build; reconcile; and **the day catching up**: on
opening the app, the now line travels from when you last closed it to now, inking the hours you missed, 600ms, once per
launch. Tile fill (240ms) and stroke-on-tick (160ms) are C2/C1. Nothing loops. Reduced motion: all instant.

## 9. Controls

Radius 4 for keys, fields and chips, 6 for menus and callouts, 8 for dialogs, full only for checks and avatars. Keys: ink key
(solid Prussian, white text, 1px darker bottom edge, press .98); quiet key (paper, 1px `--border-field`); text action
(ink, hairline underline on hover). Fields: 1px `--border-strong` at 28% ink, focus 2px `--ring`. Focus is always visible.
Checks are 18px circles for tasks and habits, squares for settings and tables.
Depth: only floating layers and dragged items have a shadow, tinted with ink, never grey.

## 10. iPhone

One thing per screen. At rest a phone screen has one title, one main list or figure, and at most two supporting blocks; it
should make sense at arm's length. Tab bar: four destinations and the capture button. Everything else is one push away, with
its name visible in Browse.

Same language: numeral and weekday lockup, status sentence, the band, then lists. Serif large titles. 44pt targets, 48px
rows, habits as six tappable circles, the ink capture button in the middle of the tab bar. Structure per `IPHONE.md`.

## 11. Check before you call a screen done

1. Someone who has never seen the app can say what the screen is for and what to press, in five seconds.
2. Screenshots at 1440 and 900, light and dark, looked at with fresh eyes next to the previous version. Better, or redo.
3. Nothing overlaps, clips, or wraps badly with long names, zero items, one item and 500 items.
4. No warm grey left, no second area ink, no unexplained number, no word from the "Don't say" list in the 1.0 brief.
5. Guards, contrast and types pass.
6. Calm check (section 0): count the words and controls at rest before and after. At rest a summary screen should show clearly
   fewer words and controls than before, and every item in the feature inventory is still reachable. Both, or redo.
