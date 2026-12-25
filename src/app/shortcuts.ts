/**
 * Keymap registry (§8.7, D-10). Bindings match by `KeyboardEvent.code` (layout-independent); labels come from the
 * current platform (⌘ on macOS, Ctrl elsewhere). App-level bindings run palette commands (app/commands.ts).
 *
 * Editors handle their own keys first: they should `preventDefault()` anything they consume (e.g. ⌘K with a text
 * selection opens the link popover). The global listener runs in the bubble phase and skips handled events.
 */
import { isMac, isTauri, shortcutLabel } from '@/lib/platform';
import { useNav } from '@/stores/nav';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { runCommand } from './commands';
import type { AppRoute } from './router';

export type ShortcutScope = 'app' | 'home' | 'lists' | 'formatting' | 'blocks' | 'database' | 'sheets' | 'calendar' | 'tasks' | 'money' | 'invest';

export interface ShortcutDef {
  id: string;
  /** e.g. 'mod+shift+l', 'mod+[', 'f6', 'shift+f6', '?' */
  keys: string | string[];
  /** Other keys on a Mac, where the ones above belong to the system or to another app's habit. */
  mac?: string | string[];
  description: string;
  scope: ShortcutScope;
  /** Palette command to run (app scope). Defaults to `id`. */
  command?: string;
  /** Also fire while typing in an input/editor (default false for unmodified keys, true for mod combos). */
  inEditable?: boolean;
  /** Extra words the shortcut lists are searched by. */
  words?: string[];
}

/**
 * §8.7: the keys that work everywhere, bound below. The keys of each screen are handled by the screen and listed in
 * features/search/shortcutList.ts, which only the shortcut lists load.
 */
export const SHORTCUTS: ShortcutDef[] = [
  { id: 'palette.open', keys: 'mod+k', description: 'Search', scope: 'app', words: ['command palette', 'find anything'] },
  { id: 'palette.pages', keys: 'mod+p', description: 'Find a page', scope: 'app', words: ['quick find', 'go to page'] },
  { id: 'palette.commands', keys: 'mod+shift+p', description: 'Run a command', scope: 'app' },
  { id: 'page.new', keys: 'mod+n', description: 'New document', scope: 'app', words: ['new page', 'new note'] },
  // On a Mac Cmd+Option+D belongs to the Dock and never arrives; Ctrl+Alt+letter types a character on many keyboards.
  { id: 'daily.today', keys: ['mod+j', 'mod+alt+d'], mac: 'mod+j', description: 'Today’s note', scope: 'app', words: ['journal', 'daily note'] },
  { id: 'nav.back', keys: 'mod+[', description: 'Back', scope: 'app' },
  { id: 'nav.forward', keys: 'mod+]', description: 'Forward', scope: 'app' },
  { id: 'nav.parent', keys: 'mod+shift+u', description: 'Go to the page above', scope: 'app', words: ['parent page'] },
  { id: 'hub.tab', keys: 'mod+1', description: 'Switch tab or view (1 to 9)', scope: 'app' },
  { id: 'sidebar.toggle', keys: 'mod+\\', description: 'Hide or show the sidebar', scope: 'app' },
  { id: 'page.copyLink', keys: 'mod+l', description: 'Copy link to this page', scope: 'app' },
  { id: 'app.undo', keys: 'mod+z', description: 'Undo', scope: 'app' },
  { id: 'app.redo', keys: ['mod+shift+z', 'mod+y'], description: 'Redo', scope: 'app' },
  { id: 'privacy.toggle', keys: 'mod+shift+h', description: 'Hide or show numbers', scope: 'app', words: ['privacy', 'amounts'] },
  { id: 'theme.toggle', keys: 'mod+shift+d', description: 'Light or dark', scope: 'app', words: ['theme', 'dark mode', 'night'] },
  { id: 'vault.lock', keys: 'mod+shift+l', description: 'Lock Ultranote', scope: 'app' },
  { id: 'network.offline', keys: 'mod+shift+o', description: 'Offline mode on or off', scope: 'app' },
  { id: 'settings.open', keys: 'mod+,', description: 'Settings', scope: 'app', words: ['preferences'] },
  { id: 'shortcuts.open', keys: ['mod+/', '?'], description: 'Keyboard shortcuts', scope: 'app' },
  { id: 'zoom.in', keys: ['mod+=', 'mod+shift+='], description: 'Zoom in', scope: 'app' },
  { id: 'zoom.out', keys: 'mod+-', description: 'Zoom out', scope: 'app' },
  { id: 'zoom.reset', keys: 'mod+0', description: 'Actual size', scope: 'app' },
  { id: 'region.next', keys: 'f6', description: 'Move between sidebar, page and panel', scope: 'app', inEditable: true, words: ['next region', 'focus'] },
  { id: 'region.prev', keys: 'shift+f6', description: 'The same, backwards', scope: 'app', inEditable: true },
];

// ───────────────────────────────────────────────────────────────────────────── parsing & matching

export interface Combo {
  mod: boolean;
  shift: boolean;
  alt: boolean;
  /** Physical Ctrl on macOS (⌃). On other platforms `mod` already is Ctrl. */
  ctrl: boolean;
  /** KeyboardEvent.code, or '?' which matches by `key`. */
  code: string;
}

const CODE_FOR: Record<string, string> = {
  '[': 'BracketLeft',
  ']': 'BracketRight',
  '\\': 'Backslash',
  ',': 'Comma',
  '.': 'Period',
  '/': 'Slash',
  '=': 'Equal',
  '+': 'Equal',
  '-': 'Minus',
  ';': 'Semicolon',
  "'": 'Quote',
  '`': 'Backquote',
  enter: 'Enter',
  esc: 'Escape',
  escape: 'Escape',
  tab: 'Tab',
  space: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
};

export function parseCombo(spec: string): Combo {
  // Split on '+' but keep a literal '+' / '=' key.
  const parts = spec.toLowerCase().split(/\+(?!$)/);
  const c: Combo = { mod: false, shift: false, alt: false, ctrl: false, code: '' };
  for (const raw of parts) {
    const p = raw.trim();
    if (p === 'mod' || p === 'cmd' || p === 'meta') c.mod = true;
    else if (p === 'shift') c.shift = true;
    else if (p === 'alt' || p === 'option' || p === 'opt') c.alt = true;
    else if (p === 'ctrl' || p === 'control') c.ctrl = true;
    else if (p === '?') c.code = '?';
    else if (/^[a-z]$/.test(p)) c.code = `Key${p.toUpperCase()}`;
    else if (/^[0-9]$/.test(p)) c.code = `Digit${p}`;
    else if (/^f([1-9]|1[0-2])$/.test(p)) c.code = p.toUpperCase();
    else c.code = CODE_FOR[p] ?? p;
  }
  return c;
}

export function matchesCombo(e: KeyboardEvent, c: Combo, mac = isMac): boolean {
  if (c.code === '?') return e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey;
  const mod = mac ? e.metaKey : e.ctrlKey;
  const ctrl = mac ? e.ctrlKey : false;
  if (mod !== c.mod || e.shiftKey !== c.shift || e.altKey !== c.alt || ctrl !== c.ctrl) return false;
  if (!mac && e.metaKey) return false;
  // Plus and minus are where the keyboard's language puts them: on a German one, plus is the key that is "]" here.
  const printed = e.key === '+' || e.key === '=' ? 'Equal' : e.key === '-' ? 'Minus' : e.code;
  if ((c.mod ? printed : e.code) === c.code) return true;
  // Numpad +/− for zoom.
  if (c.code === 'Equal' && e.code === 'NumpadAdd') return true;
  if (c.code === 'Minus' && e.code === 'NumpadSubtract') return true;
  if (c.code === 'Digit0' && e.code === 'Numpad0') return true;
  return false;
}

/** The key combinations of a shortcut on this platform, the one to show first. */
export function keysOf(d: ShortcutDef, mac = isMac): string[] {
  const k = mac && d.mac ? d.mac : d.keys;
  return Array.isArray(k) ? k : [k];
}

/** "⌘⇧L" on macOS, "Ctrl+Shift+L" elsewhere (first binding of the shortcut). */
export function shortcutFor(id: string): string | undefined {
  const def = SHORTCUTS.find((s) => s.id === id || s.command === id);
  return def ? shortcutLabel(keysOf(def)[0]) : undefined;
}

/** Raw spec ('mod+shift+l') for <Kbd> components. */
export function shortcutSpec(id: string): string | undefined {
  const def = SHORTCUTS.find((s) => s.id === id || s.command === id);
  return def ? keysOf(def)[0] : undefined;
}

const APP_KEYS: Record<string, ShortcutScope[]> = { 'money-hq': ['money'], 'tax-organizer': ['money'], portfolio: ['invest'], 'life-os': ['tasks'], habits: ['tasks'], 'spreadsheet-studio': ['sheets'] };

/** The groups that belong to the open screen, for the shortcut lists to show first. */
export function scopesOfScreen(route: AppRoute = useNav.getState().route): ShortcutScope[] {
  if (route.t === 'calendar') return ['calendar'];
  if (route.t === 'home') return ['home'];
  if (route.t === 'markets') return ['invest'];
  if (route.t === 'db') return ['database'];
  if (route.t === 'sheet') return ['sheets'];
  if (route.t === 'row') return ['database', 'formatting', 'blocks'];
  if (route.t === 'page') {
    const kind = useTree.getState().byId.get(route.id)?.kind;
    return kind === 'database' ? ['database'] : kind === 'sheet' ? ['sheets'] : ['formatting', 'blocks'];
  }
  if (route.t === 'app') return APP_KEYS[useWorkspace.getState().lifeapps.find((i) => i.id === route.instanceId)?.appId ?? ''] ?? ['lists'];
  return ['lists'];
}

// ───────────────────────────────────────────────────────────────────────────── global listener

export function isEditableTarget(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  const tag = t.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (t as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file'].includes(type);
  }
  return false;
}

/** Elements that own their own undo history (editor, sheet grid) mark themselves with `data-undo-scope`. */
export function inOwnUndoScope(t: EventTarget | null): boolean {
  return t instanceof Element && !!t.closest('[data-undo-scope], [contenteditable="true"]');
}

interface Bound {
  def: ShortcutDef;
  combos: Combo[];
}

let bound: Bound[] | null = null;
const overrides = new Map<string, (e: KeyboardEvent) => boolean | void>();

/** Let a feature handle an app shortcut contextually (return true to consume). Returns the unregister function. */
export function overrideShortcut(id: string, fn: (e: KeyboardEvent) => boolean | void): () => void {
  overrides.set(id, fn);
  return () => {
    if (overrides.get(id) === fn) overrides.delete(id);
  };
}

/**
 * True while something lies over the page (a dialog, a menu, a list, the palette): keys meant for the page wait. The
 * page open at the side is not one of these.
 */
export function overlayOpen(): boolean {
  if (typeof document === 'undefined') return false;
  return Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]:not(.emp-route *)')).some((el) => !el.closest('.emp-peek, [inert], [aria-hidden="true"]') && el.getClientRects().length > 0);
}

/** The nth view of the open database, in the order of its tabs, also one that sits under "2 more". */
async function openView(databaseId: string, n: number): Promise<void> {
  const { useSchemas } = await import('@/features/databases/store');
  const view = useSchemas.getState().schemas[databaseId]?.views[n - 1];
  if (view) useNav.getState().navigate({ t: 'db', id: databaseId, viewId: view.id }, { replace: true });
}

/**
 * ⌘1–9 (PROGRAMME-v3 N-FL4): the nth tab of the open life app's tab strip, or the nth view of the open database. It
 * presses the tab the way a pointer would (mousedown for the kit `Tabs`, then click for route-driven strips), so the hub
 * keeps owning what a tab does; the open tab gets the click as well (back to its first screen from a detail).
 */
export function switchHubTab(n: number): boolean {
  if (typeof document === 'undefined') return false;
  const route = useNav.getState().route;
  if ((route.t === 'db' || route.t === 'page') && document.querySelector('.emp-route .edb-page')) {
    void openView(route.id, n);
    return true;
  }
  if (route.t !== 'app') return false;
  const list = document.querySelector('.emp-route [role="tablist"]');
  if (!list) return false;
  const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].filter((t) => !t.hasAttribute('disabled') && t.getAttribute('aria-disabled') !== 'true');
  const tab = tabs[n - 1];
  if (!tab) return false;
  if (tab.getAttribute('aria-selected') !== 'true') tab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  tab.click();
  tab.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
  return true;
}

function hubTabDigit(e: KeyboardEvent): number {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (!mod || e.shiftKey || e.altKey || (isMac && e.ctrlKey) || (!isMac && e.metaKey)) return 0;
  const m = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
  return m ? Number(m[1]) : 0;
}

export function handleKeydown(e: KeyboardEvent): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  const digit = hubTabDigit(e);
  if (digit) {
    if (!overlayOpen() && switchHubTab(digit)) {
      e.preventDefault();
      e.stopPropagation();
      return true;
    }
    return false;
  }
  bound ??= SHORTCUTS.map((def) => ({ def, combos: keysOf(def).map(parseCombo) }));
  const editable = isEditableTarget(e.target);
  for (const { def, combos } of bound) {
    const hit = combos.find((c) => matchesCombo(e, c));
    if (!hit) continue;
    // Whether the binding that was pressed has a modifier: '?' types a question mark in a field even though the
    // same shortcut's other binding (mod+/) works there.
    const isModCombo = hit.mod || hit.alt;
    if (editable && !(def.inEditable ?? isModCombo)) continue;
    // A browser zooms the page itself, and better than the page could.
    if (!isTauri && def.id.startsWith('zoom.')) continue;
    if ((def.id === 'app.undo' || def.id === 'app.redo') && (editable || inOwnUndoScope(e.target))) continue;
    const override = overrides.get(def.id);
    if (override && override(e) === true) {
      e.preventDefault();
      return true;
    }
    if (runCommand(def.command ?? def.id)) {
      e.preventDefault();
      e.stopPropagation();
      return true;
    }
  }
  // ⌘A where nothing has an "all" of its own (a list, a sheet and an editor took it before this): left to the browser it
  // paints the whole window, sidebar and labels included, like a web page. The mouse still selects a text.
  if (!editable && e.code === 'KeyA' && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    return true;
  }
  return false;
}

let installed = false;
export function installShortcuts(): () => void {
  if (installed || typeof window === 'undefined') return () => undefined;
  installed = true;
  const onKey = (e: KeyboardEvent) => void handleKeydown(e);
  window.addEventListener('keydown', onKey);
  return () => {
    installed = false;
    window.removeEventListener('keydown', onKey);
  };
}
