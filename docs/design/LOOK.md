# Ultranote's look

**Status:** binding for how everything looks, on the Mac and the iPhone. Chosen by the owner on 2026-12-24 from rendered screens:
"Mix B and C", after "I really like Cursor with the Cursor dark coloring" and "mix in Linear". It wins over DESIGN.md, KIT.md,
ALMANAC.md and the 1.0 brief on looks. **Section 0 of ALMANAC.md (calm surface, full power) and the calm plans decide what is on
a screen; this file decides how it looks.**

It was chosen from two rendered prototypes, called B and C below. They are not in the repository; the app is the reference now.
**From B:** planes, edges, controls, sizes, spacing, icons, motion. **From C:** the six content colours and the rule for them, habit
week marks, the stacked spending chart, soft tags, and the live welcome preview.

## 1. The two rules

1. **Light comes from above.** What you type into is cut in (a well). What you press stands proud (raised). What is done goes back
   down. The page is a raised sheet, 8px inside a slightly darker chassis. No other depth, no decoration, no gradients, no glow.
2. **Colour belongs to the person's own things.** Interface = one ink at fixed strengths on neutral greys, plus one accent for "press
   this", focus and ticks. The six content colours appear only on content: a calendar, a category, a habit, a project icon, a tag.
   The same thing keeps the same colour everywhere (its event block, its list mark, its chart segment, its bar).

Dark is the hero. Light is designed with equal care. Theme default: match the system. Every other old colour, the serif display
face and all engraving go away.

## 2. Tokens (existing names keep working; map them)

| Role (token) | Dark | Light |
|---|---|---|
| floor, welcome only (`--bg-floor`) | `#0D0D0D` | `#E9E9E9` |
| chassis: window, sidebar (`--bg-window`) | `#121212` | `#F0F0F0` |
| well: fields, grooves, slots (`--bg-well`, `--bg-surface-2`) | `#111111` | `#F2F2F2`; text fields `#FFFFFF` |
| sheet: the page (`--bg-canvas`, `--bg-surface-1`) | `#181818` | `#FCFCFC` |
| raised (`--bg-raised`, `--bg-surface-3`) rest / hover / pressed | `#212121` / `#282828` / `#1B1B1B` | `#FFFFFF` / `#F7F7F7` / `#EFEFEF` |
| float: menus, dialogs, palette (`--bg-overlay`) | `#222222` | `#FFFFFF` |
| ink: primary / secondary / quiet / disabled | `240 240 240` at 100 / 74 / 58 / 34% | `20 20 20` at 100 / 77 / 63 / 38% |
| hairline / strong line / table column line | 6 / 11 / 3.5% ink | 7.5 / 14 / 5% ink |
| hover / selected / pressed | 4.5 / 8.5 / 12% ink | 4 / 7 / 10% ink |
| accent rest / hover / pressed | `#87AED6` / `#98BADE` / `#799EC4` | `#2F6EA7` / `#2A649A` / `#25598A` |
| text on accent / accent as text / accent wash | `#0C141C` / `#9ABCDF` / 14% | `#FFFFFF` / `#235F95` / 10% |

"Quiet" is the lowest strength for anything people must read (4.5:1); 34/38% is for disabled and decoration only.
Midnight: the same, on `#000000` chassis and `#0A0A0A` sheet. The accent setting stays; default "Steel" (stored `graphite`).

**Content colours, mark / text** (one lightness, similar low chroma):

| | Dark | Light |
|---|---|---|
| blue | `#7EAACF` / `#9CC3E4` | `#5D95C4` / `#255C87` |
| teal | `#75B1B3` / `#95C9CA` | `#579D9F` / `#1C6466` |
| green | `#7DB38F` / `#9BCBAB` | `#619F78` / `#296642` |
| amber | `#C09F63` / `#D7B984` | `#AC8947` / `#725204` |
| coral | `#DC8B88` / `#F1A7A4` | `#CA7270` / `#953034` |
| rose | `#C992AB` / `#E0ADC4` | `#B97897` / `#7C425F` |
| slate | `#8E9296` / `#BDBFC1` | `#909498` / `#4F5356` |

Strengths: tag 16% dark, 13% light, text of the same hue; current event 100%, later 58% (light 52%), past 26% (light 30%); earlier
chart months 36%; past habit days 58%. **Coral text means late or over, green text means money in, nothing else.** Existing stored
colour names (tags, calendars, highlights) map onto these seven.

## 3. Edges (box-shadow; W = white, K = black, I = ink)

| | Dark | Light |
|---|---|---|
| sheet | inset 0 1px 0 W4.5%, inset 0 0 0 1px W5%, 0 0 0 .5px K70%, 0 1px 3px K35% | 0 0 0 .5px I13%, 0 1px 0 I5%, 0 1px 3px I5% |
| raised | inset 0 1px 0 W7.5%, inset 0 0 0 1px W5.5%, 0 0 0 .5px K65%, 0 1px 1.5px K40% | 0 0 0 .5px I20%, 0 1px 0 I10%, 0 1px 2px I7% |
| pressed | inset 0 1px 2px K50%, inset 0 0 0 1px W4.5%, 0 0 0 .5px K50% | inset 0 1px 1.5px I12%, 0 0 0 .5px I20% |
| well | inset 0 1px 2px K55%, inset 0 0 0 .5px K50%, 0 0 0 1px W5%, 0 1.5px 0 W3.5% | inset 0 1px 1.5px I9%, inset 0 0 0 .5px I13%, 0 1px 0 W |
| accent key | inset 0 1px 0 W32%, inset 0 -1px 0 K12%, 0 0 0 .5px K70%, 0 1px 2px K45% | inset 0 1px 0 W12%, 0 1px 1.5px I14% |
| float | inset 0 1px 0 W8%, inset 0 0 0 1px W7%, 0 0 0 .5px K80%, 0 2px 4px K25%, 0 8px 16px -4px K35%, 0 24px 48px -8px K50% | 0 0 0 .5px I16%, 0 1px 0 I5%, 0 4px 10px -2px I8%, 0 20px 44px -8px I18% |

Scrim 50% black, light 18% ink. No blur.

## 4. Type

`-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI Variable", "IBM Plex Sans Variable", sans-serif`. Load Plex
only when neither system face exists. Weights 400 text, 500 controls and row titles, 600 headings, figures and the current item.

| Use | Size / line | |
|---|---|---|
| captions, axes, section labels in the sidebar | 12/16 | |
| meta, tabs, table cells | 13/20 | |
| base: rows, sidebar, buttons | 14/20 | -0.003em |
| document text, capture, phone rows | 16/26 (rows 16/22) | -0.006em |
| section head | 15/20 600 | -0.01em |
| page title, document H2 | 20/28 600 | -0.014em |
| Home headline, document title, small figure | 28/36 600 | -0.018em |
| the one headline figure of a screen | 40/44 600 | -0.026em |

Tabular figures everywhere except stand-alone headline figures. True minus. Sentence case. No serif anywhere in the interface (the
per-page serif choice for a person's own document stays).

## 5. Sizes and spacing (4px grid)

- Sidebar 240, rows 28. Sheet inset 8 (top, right, bottom). Page margin 44, content max 1180, documents 720. Top bar 44. Title, tabs
  and actions share one 60px band. Two columns: 1fr + 316, gap 64. Between sections 28 to 36.
- Rows: Today 40, table 36 (header 32), transactions 40, budget 36, menu 32, palette 40, welcome choice 52, phone 50.
- Controls: button 32 (small 28, welcome 44), capture 52, tabs 32 in a 3px groove, day strip 40 (phone 36), habit key 48 (phone 56),
  progress 6, tag 20.
- Radii: progress 3, event and tag 5, small button and sidebar row 6, button, field, list row 8, sheet, callout 10, menu, capture,
  grouped list, habit key 12, palette and dialogs 14, phone keys 15. Circles only for ticks and people.
- Highlights reach past the text (12px) so text always stays on the margin.

## 6. Pieces

- **Buttons:** one accent key per screen; others raised neutral or plain text with hover. **Tabs:** a well groove with a raised key.
  **Fields:** wells; focus is a 1.5px accent ring plus a soft wash. **Focus elsewhere:** 2px accent, 2px offset, always visible.
- **Lists:** even rows, no line under every row at rest unless it is a table; the current item is the one raised row. Meta quiet, at the
  right. Row actions on hover and on keyboard focus.
- **Status circles:** dotted, quarter, half, three quarters, full with a tick. Task circle 18 (phone 22).
- **Habits (Home):** one row each, name plus seven small week marks in the habit's colour, tick at the left; raised keys on the phone.
- **Tables:** header 32, hairlines, column lines at 3.5%, selected cell 1.5px accent inset, selected row accent wash, totals in a footer
  that stays. Tags are soft tints of one hue.
- **Money:** one 40px figure, one sentence, then the stacked months (earlier months at 36%, this month in full, an outline for what is
  left) beside the category list that doubles as its legend. Budget bars take the category's colour; amber near the limit, coral over.
- **Charts:** 2.25px accent line, 9% flat fill, 5px end dot ringed in sheet colour, comparison 1.5px at 34% ink, at most 3 gridlines at
  6%, labels at line ends, crosshair and tooltip on hover.
- **Day strip:** a well; events in their calendar's colour; a 2px full-ink line for now with the time under it; longer events show
  their name.
- **Welcome:** two questions at the left; at the right the real Home, building itself as you type your name and tick what you want.
- **Icons:** Lucide outlines, 16px, 1.75 stroke in a 24 grid; an opaque quiet ink at rest (never translucent, crossings show knots);
  filled with the detail cut out when selected. Project icons carry the project's colour.

## 7. Motion

`cubic-bezier(.2,0,0,1)`. Hover appears at once and leaves in 160ms. Press 90ms (the light goes, scale .985). Menus and palette 140ms
(opacity, 3px, .985). Tick: fill 100ms, mark drawn 150ms. Palette opened from the keyboard: instant. Nothing loops. Reduced motion
turns all of it off. The register test stays the judge of durations.

## 8. Done means

Side by side with the prototypes at 1440 and 900, dark and light, it looks as good or better; no old colour, serif, engraving or warm
grey is left; every item of the calm plan and the feature inventory holds; contrast, guards and types pass; and it is as fast as before.
