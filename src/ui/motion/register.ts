/**
 * The motion register (docs/design/LOOK.md §7 on top of docs/design/ULTRANOTE-1.0.md §4). Every animation in Ultranote
 * belongs to exactly one tier, and the tier sets its budget. register.test.ts enforces the budgets against this table
 * and scans every stylesheet and every TS/TSX file in src/ for durations that are not registered.
 *
 *   C0 instant    typing, caret, selection, scrolling, keyboard navigation in lists, tabs and their panels, hover (it
 *                 leaves in 160), the keyboard-opened palette, editor menus opened by typing
 *                                                                  0ms; content present at frame 1
 *   C1 micro      press .985 (keys and cards, 90), caret rotation (120), expand / collapse (160 grid rows + opacity),
 *                 checkbox tick (fill 100, mark 150), strike-through (160), row insert / remove (160 fade + 4px),
 *                 menus / popovers / tooltips (3px, .985 → 1 + fade, 140)
 *                                                                  90–160ms; ease-out; opacity / transform only
 *   C2 small      sidebar hide / show (200), dialogs and the pointer-opened palette (140, .985 → 1 + fade), toasts
 *                 (200 slide-up), route change (120 content crossfade), skeleton → content (120), the page icon and
 *                 title morph from the sidebar to the page header (200)                          ≤ 240ms; no overshoot
 *   C3 signature  exactly four: vault unlock, app build (its length is the real work), reconcile success, and the day
 *                 catching up (the now line on Home travels from the last close to now, once per launch)
 *                                                                  ≤ 600ms including delays; skippable
 *
 * Reduced motion: everything, signatures included, is instant or a ≤ 80ms opacity fade (REDUCED_FADE_MS). CSS gets
 * this from the global clamp in theme.css, motion's animations from MotionGlobalConfig.instantAnimations
 * (MotionProvider), and WAAPI call sites from motionSeconds(name, true) / reducedMs().
 *
 * Numbers roll only after the user's own edit (markUserEdit()). Nothing animates when nothing changes: no idle loops.
 * Input never waits on motion: nothing here delays focus, typing or a click target.
 */

export type MotionClass = "C0" | "C1" | "C2" | "C3";

export interface ClassBudget {
  label: string;
  /**
   * Shortest allowed entrance, ms, for an entry that animates in at all (in > 0). The micro tier is 90–160ms
   * (press included); its small tier names 120ms crossfades (route change, skeleton) next to 180–240ms.
   */
  minIn: number;
  /** Longest allowed entrance, ms (for C3: including any delay). */
  maxIn: number;
  /** Longest allowed exit, ms (for C3: including any delay). */
  maxOut: number;
  /** Overshooting springs allowed. */
  overshoot: boolean;
}

export const CLASSES: Record<MotionClass, ClassBudget> = {
  C0: { label: "instant", minIn: 0, maxIn: 0, maxOut: 160, overshoot: false },
  C1: { label: "micro", minIn: 90, maxIn: 160, maxOut: 160, overshoot: false },
  C2: { label: "small", minIn: 120, maxIn: 240, maxOut: 240, overshoot: false },
  C3: { label: "signature", minIn: 0, maxIn: 600, maxOut: 600, overshoot: false },
};

/** The longest any non-signature animation may take (ms): the top of the brief's "small" tier. */
export const MAX_NON_SIGNATURE_MS = CLASSES.C2.maxIn;

/** Under reduced motion every animation is instant or an opacity fade of at most this long (brief §4). */
export const REDUCED_FADE_MS = 80;

/** Press scale on keys and cards (LOOK.md §7; CSS mirror: --press-scale in tokens.css). */
export const PRESS_SCALE = 0.985;

export interface MotionEntry {
  cls: MotionClass;
  /** Entrance duration, ms. */
  in: number;
  /** Exit duration, ms. */
  out: number;
  /** Where it lives. */
  where: string;
}

/** Every named animation, with its tier. Add an entry before adding an animation. */
export const REGISTER = {
  // ── C0 instant
  typing: { cls: "C0", in: 0, out: 0, where: "everywhere: typing, caret, selection, scrolling" },
  rowSelect: { cls: "C0", in: 0, out: 0, where: "selection and keyboard highlight in lists, tables, menus, the sidebar ([aria-selected], [aria-current], [data-highlighted])" },
  tabSwitch: { cls: "C0", in: 0, out: 0, where: "tabs and tab panels (ui/Tabs.tsx, databases/ViewTabs.tsx): the raised key and the content change at once" },
  segmented: { cls: "C0", in: 0, out: 0, where: "ui/Segmented.tsx" },
  keyboardOverlay: { cls: "C0", in: 0, out: 80, where: "the palette opened with ⌘K (CommandPalette.tsx); editor menus opened by typing / or @ (editor/menus/Floating.tsx); the formula autocomplete (sheets/FormulaAssist.tsx)" },
  highlightPlate: { cls: "C0", in: 0, out: 0, where: "ui/GlideHighlight.tsx" },
  themeSwitch: { cls: "C0", in: 0, out: 0, where: "theme and accent changes apply at once (lib/bootPrefs.ts, motion/themeTransition.ts)" },
  // ── C1 micro
  hover: { cls: "C0", in: 0, out: 160, where: "--dur-hover in every :hover rule (components.css, material.css, editor.css, grid.css, shell.css, finance.css, markets.css); --dur-hover-out on the base rule" },
  shellHover: { cls: "C1", in: 100, out: 100, where: "shell.css .emp-sb-row / .emp-sb-new, projects.css rows (background fade on :hover only)" },
  keyPress: { cls: "C1", in: 90, out: 90, where: "scale(var(--press-scale)) .985 and the light goes: material.css .slab:active, .keycap[data-down], .panel[data-raise]:active, components.css .emp-pressable / .emp-choice / .emp-card[data-interactive], databases.css .edb-card, home.css .hm-start-tile, calendar.css .cal-chip / .cal-block / .cal-add / .cal-src" },
  kbdPress: { cls: "C1", in: 100, out: 120, where: "motion/keycaps.ts (full-chord matches only)" },
  checkboxTick: { cls: "C1", in: 150, out: 80, where: "components.css .emp-check-tick (kit checkbox ui/Checkbox.tsx: Home to-dos, editor to-dos, board cards, Habits; and its grid twin databases/properties/CellView.tsx MiniCheck: database checkbox cells, row selection); the fill comes in over 100ms and leaves in 80ms" },
  strikeThrough: { cls: "C1", in: 160, out: 160, where: "components.css [data-celebrate] .emp-check-label::after, editor.css .emp-todo-inline, home.css .hm-todo-title (drawn left to right)" },
  switchThumb: { cls: "C1", in: 140, out: 140, where: ".emp-switch-thumb" },
  menuOpen: { cls: "C1", in: 140, out: 80, where: ".emp-pop (menus, popovers, selects; pointer or keyboard; its first painted frame held to the start by steadyFade.ts installEntranceGuard), editor/menus/Floating.tsx (slash, mention, link, format bar) when opened with the pointer" },
  tooltip: { cls: "C1", in: 140, out: 60, where: ".emp-tip (3px, .985 → 1 + fade)" },
  disclosureCaret: { cls: "C1", in: 120, out: 120, where: ".emp-caret (ui/Disclosure.tsx), shell.css sidebar carets, settings.css .st-more, editor.css .emp-chevron, database group carets" },
  sectionExpand: { cls: "C1", in: 160, out: 160, where: ".emp-collapse (ui/Disclosure.tsx Collapse: grid rows 0fr ↔ 1fr + opacity): sidebar sections, Settings 'More options', editor toggles, database groups, row properties" },
  rowInsert: { cls: "C1", in: 160, out: 0, where: "shell.css .emp-sb-row[data-fresh] (fade + 4px); motion/useHeldOrder.ts: a row that comes into view after a re-sort" },
  rowRemove: { cls: "C1", in: 0, out: 160, where: "shell.css .emp-sb-row[data-leaving]; stores/tree.ts trash(); Tasks rows after completion; Home's To do (motion/heldOrder.ts: hold for the tick and strike, fade + 4px, the rows that move glide 160ms)" },
  showSidebarButton: { cls: "C1", in: 160, out: 0, where: "shell.css .emp-sb-show (emp-sub-in)" },
  favoritesDropZone: { cls: "C1", in: 120, out: 0, where: "shell.css .emp-sb-favdrop (fades in while a row is dragged and there are no favourites)" },
  iconSwap: { cls: "C1", in: 120, out: 120, where: "an icon replaced in place crossfades: ui/SecretField.tsx and vault/PasswordField.tsx show / hide" },
  // Tasks (lifeapps lane, 1.0 MOT-06): completing a task ticks and strikes (in), then the row fades and lifts 4px (out).
  taskComplete: { cls: "C1", in: 160, out: 160, where: "lifeapps.css .lo-check tick + .lo-task-text::after strike (in); .lo-task[data-leaving] fade + 4px, rows below glide (out)" },
  // ── C2 small
  routeChange: { cls: "C2", in: 120, out: 0, where: "app/routes.tsx RouteOutlet: .emp-route fades in once it shows real content (motion/steadyFade.ts; content only; the old route leaves at once); calendar period and view changes" },
  skeletonSwap: { cls: "C2", in: 120, out: 0, where: "ui/Skeleton.tsx SkeletonSwap; .emp-route-skeleton" },
  dialog: { cls: "C2", in: 140, out: 100, where: "ui/Dialog.tsx OriginPanel (.985 → 1 + fade, pointer or keyboard)" },
  palette: { cls: "C2", in: 140, out: 100, where: "search/CommandPalette.tsx when opened with the pointer (.985 → 1 + fade, steadyFade: first frame at its start); ⌘K is keyboardOverlay" },
  toast: { cls: "C2", in: 200, out: 100, where: "ui/Toast.tsx (slide up 8px + fade)" },
  sheet: { cls: "C2", in: 200, out: 140, where: "ui/Sheet.tsx via OriginPanel (slide from the right); drag snap-back" },
  sidePeek: { cls: "C2", in: 200, out: 140, where: "shell side peek" },
  sidebarToggle: { cls: "C2", in: 200, out: 200, where: "shell.css .emp-sidebar[data-motion] (show and hide 200); shellMotion.ts FLIP of the main column / top bar" },
  pageMorph: { cls: "C2", in: 200, out: 0, where: "motion/pageMorph.ts: the page icon and title fly from the sidebar row to the header of a document or a full-page database (a wrapping title crossfades to its wrapped copy mid-flight)" },
  firstRunStep: { cls: "C2", in: 180, out: 160, where: "vault/Onboarding: the two first-run screens crossfade; the step body settles 8px" },
  scrollbarFade: { cls: "C2", in: 200, out: 200, where: "components.css .emp-scrollbar: overlay scrollbars fade in while scrolling and out after" },
  dragDrop: { cls: "C2", in: 200, out: 120, where: "spring.drag; calendar drag ghost (no tilt, scale ≤ 1.02)" },
  reorder: { cls: "C2", in: 220, out: 0, where: "spring.morph (FLIP)" },
  chartMorph: { cls: "C2", in: 200, out: 0, where: "charts: range change" },
  chartFirstDraw: { cls: "C2", in: 220, out: 0, where: "charts: first data load only" },
  numberRoll: { cls: "C2", in: 200, out: 0, where: "RollingNumber, only after markUserEdit() from an edit handler (NumberField / MoneyField, Checkbox, database cell commits, GridController.commitEdit, Budget, Goals, Tasks, Habits); sheets/GridCanvas.ts cell roll (every changed digit together, ease-out, no stagger)" },
  confirmation: { cls: "C2", in: 180, out: 180, where: "motion/Celebrate.tsx celebrate(); settings/JobProgress.tsx done check" },
  shake: { cls: "C2", in: 240, out: 0, where: "presets.shake (wrong password: x only, no rotation), components.css .emp-shake" },
  blockFlash: { cls: "C2", in: 0, out: 240, where: "editor.css .emp-block.emp-flash, components.css .emp-flash (the highlight after a jump fades out); shell.css .emp-main.emp-here (the main view's ring when the peek asked for is already open)" },
  // iPhone (docs/design/IPHONE.md §3): only `in`/`out` for what the app moves by itself; a finger moves things with no duration.
  phonePush: { cls: "C2", in: 240, out: 200, where: "mobile/nav/Stack.tsx: a screen slides in from the right over the one below (−28%), and back" },
  phoneSheet: { cls: "C2", in: 240, out: 200, where: "mobile/kit/Sheet.tsx and ActionSheet.tsx: up from the bottom, back down, between detents, with the keyboard" },
  phoneSwipe: { cls: "C1", in: 160, out: 160, where: "mobile: what a screen or a row does by itself after the finger lifts (back, row actions, pull to search): at most this, less when flicked" },
  phoneTab: { cls: "C0", in: 0, out: 0, where: "mobile/nav/TabBar.tsx: switching tabs" },
  // ALMANAC §8: a ticked thing inks one stroke in the day band; a welcome tile fills with its area ink from the pointer.
  dayStroke: { cls: "C1", in: 160, out: 160, where: "ui/day DayBand (one stroke per thing ticked off; transform only)" },
  tileFill: { cls: "C2", in: 240, out: 160, where: "features/vault Onboarding/Tile.tsx (solid ink spreads from the pointer: transform only)" },
  // ── C3 signature
  vaultUnlock: { cls: "C3", in: 600, out: 440, where: "features/vault LockScreen (signature; exit card 240 + stage 200, no blur)" },
  lifeAppBuild: { cls: "C3", in: 600, out: 200, where: "features/lifeapps BuildStage and handoff.ts (per step; length = real work)" },
  reconcileSuccess: { cls: "C3", in: 600, out: 200, where: "finance reconcile (signature)" },
  dayCatchUp: { cls: "C3", in: 600, out: 0, where: "ui/day DayBand (signature): the now line travels from when the app was last closed to now and inks the hours missed; once per launch" },
} as const satisfies Record<string, MotionEntry>;

export type MotionName = keyof typeof REGISTER;

/** The register entry for a named animation. */
export function motionFor(name: MotionName): MotionEntry {
  return REGISTER[name];
}

/**
 * Entrance duration in seconds for motion's `transition.duration`. Under reduced motion every tier is instant except
 * the signatures, which keep a ≤ 80ms opacity crossfade.
 */
export function motionSeconds(name: MotionName, reduced = false): number {
  return motionMs(name, reduced) / 1000;
}

/** Entrance duration in ms (WAAPI, CSS variables), reduced-motion aware like motionSeconds. */
export function motionMs(name: MotionName, reduced = false): number {
  const e = REGISTER[name];
  if (reduced) return e.cls === "C3" ? REDUCED_FADE_MS : 0;
  return e.in;
}

/** Exit duration in ms, reduced-motion aware. */
export function motionOutMs(name: MotionName, reduced = false): number {
  const e = REGISTER[name];
  if (reduced) return e.cls === "C3" ? REDUCED_FADE_MS : 0;
  return e.out;
}

/** The four signature moments (C3; ALMANAC §8). Nothing else may claim C3. */
export const SIGNATURE_MOMENTS: MotionName[] = ["vaultUnlock", "lifeAppBuild", "reconcileSuccess", "dayCatchUp"];

/**
 * Playbacks: content the person asks to watch with a Replay button, outside the tiers because the app never starts
 * them. Each is skippable by a click or any key, shows its finished state on arrival and under reduced motion, and
 * stays registered with its longest run (`maxMs`, delay included) so the scanners can hold it to that.
 */
export const PLAYBACKS = {
  debtRace: { maxMs: 600, where: "finance/DebtRace.tsx: avalanche vs snowball, on Replay only (one 600ms sweep, no delay; a click or any key finishes it; instant under reduced motion)" },
} as const satisfies Record<string, { maxMs: number; where: string }>;

