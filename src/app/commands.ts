/**
 * Palette command registry (§5.9, §12): `{ id, title, keywords, shortcut, run, when }`. The app's built-ins are below.
 * Features add theirs in one of two ways:
 *   - `src/features/<area>/commands.ts` exporting `commands` (and `places`): picked up by the palette's late chunk
 *     (features/search/lateCommands.ts), so they cost the first paint nothing;
 *   - `registerCommand` from a mounted component (returns an unregister function), for commands that need its state.
 *     One with the id of a general command stands in front of it, and leaving the screen brings the general one back.
 */
import { api, hasCode } from '@/backend';
import type { Id } from '@/backend/types';
import { isoDay } from '@/lib/dates';
import { useNav } from '@/stores/nav';
import { usePrivacy } from '@/stores/privacy';
import { useSettings } from '@/stores/settings';
import { notify } from '@/stores/toasts';
import { appIndexOf, isAppOwned, useTree } from '@/stores/tree';
import { isCompactWindow, useUi } from '@/stores/ui';
import { useUndo } from '@/stores/undo';
import { useVault } from '@/stores/vault';
import { useWorkspace } from '@/stores/workspace';
import { switchThemeWithReveal } from '@/ui/motion/themeTransition';
import { askCalendar } from '@/features/calendar/focus';
import { openFinanceImport } from '@/features/finance/ImportWizard/request';
import { holdKeys } from '@/features/search/keyBuffer';
import { askPaletteList, type PaletteList } from '@/features/search/openList';
import { openAddApp, openMoveHere } from '@/features/projects/dialogs';
import { openWorkspaceDialog } from '@/features/shell/workspaces';
import { navigate, routePageId, type AppRoute } from './router';

export type CommandSection = 'Navigation' | 'Create' | 'Page' | 'View' | 'Privacy & security' | 'Go to' | 'Help' | string;

/**
 * Where a command belongs. On that screen it is listed under "This page" and ranked first; it does not hide the command
 * elsewhere (`when` does). `page` is any open page; an app id ("money-hq") is that app's screens.
 */
export type CommandScope =
  | 'page' | 'doc' | 'project' | 'database' | 'row' | 'sheet' | 'home' | 'calendar' | 'markets' | 'apps' | 'trash'
  | 'money-hq' | 'portfolio' | 'tax-organizer' | 'life-os' | 'habits' | 'spreadsheet-studio';

export interface AppCommand {
  id: string;
  /** A function when it changes with the state ("Hide numbers", "Show numbers"). */
  title: string | (() => string);
  section: CommandSection;
  scope?: CommandScope | readonly CommandScope[];
  /** Extra words the palette matches on. */
  keywords?: string[];
  /** Lucide icon name for the palette row. */
  icon?: string;
  /** Shortcut spec for display, e.g. 'mod+shift+l' (see app/shortcuts.ts). */
  shortcut?: string;
  /** Hidden from the palette (still runnable by shortcut). */
  hidden?: boolean;
  /** Found by typing, not in the resting list of all commands. */
  searchOnly?: boolean;
  /** Deletes something: last in its group and never preselected, unless the person typed a word such as "delete". */
  danger?: boolean;
  /** A short reason why it can't run right now (shown greyed with it), or null. `when` is for "does not exist here". */
  disabled?: () => string | null | undefined;
  when?: () => boolean;
  run: () => void | boolean | Promise<void>;
}

/** Every registration by id, oldest first: the last one counts, the ones under it come back when it leaves. */
const registry = new Map<string, AppCommand[]>();
const listeners = new Set<() => void>();
let snapshot: AppCommand[] = [];

const top = (stack: readonly AppCommand[] | undefined): AppCommand | undefined => stack?.[stack.length - 1];

function changed() {
  snapshot = Array.from(registry.values(), (stack) => stack[stack.length - 1]);
  listeners.forEach((l) => l());
}

function add(cmd: AppCommand, general: boolean): () => void {
  // A registration of its own, so the same object registered twice is taken out once each.
  const entry = { ...cmd };
  const stack = registry.get(cmd.id);
  if (!stack) registry.set(cmd.id, [entry]);
  else if (general) stack.unshift(entry);
  else stack.push(entry);
  return () => {
    const now = registry.get(cmd.id);
    const i = now?.indexOf(entry) ?? -1;
    if (!now || i < 0) return;
    now.splice(i, 1);
    if (!now.length) registry.delete(cmd.id);
  };
}

export function registerCommand(cmd: AppCommand): () => void {
  return registerCommands([cmd]);
}

/** `general`: goes under what a screen has registered with the same id already (commands that load late). */
export function registerCommands(cmds: readonly AppCommand[], opts: { general?: boolean } = {}): () => void {
  const offs = cmds.map((c) => add(c, !!opts.general));
  changed();
  return () => {
    offs.forEach((off) => off());
    changed();
  };
}

export function getCommand(id: string): AppCommand | undefined {
  return top(registry.get(id));
}

/** Every registered command (for `useSyncExternalStore`). Filter with `isAvailable`. */
export function getCommands(): AppCommand[] {
  return snapshot;
}

export function subscribeCommands(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function isAvailable(cmd: AppCommand): boolean {
  try {
    return !cmd.when || cmd.when();
  } catch {
    return false;
  }
}

export const commandTitle = (cmd: Pick<AppCommand, 'title'>): string => (typeof cmd.title === 'function' ? cmd.title() : cmd.title);

/** Why the command can't run right now, or null when it can. */
export function disabledReason(cmd: AppCommand): string | null {
  try {
    return cmd.disabled?.() || null;
  } catch {
    return null;
  }
}

/** The scopes of the screen that is open ({@link CommandScope}). */
export function openScopes(route: AppRoute = useNav.getState().route): ReadonlySet<CommandScope> {
  const out = new Set<CommandScope>();
  if (route.t === 'page' || route.t === 'db' || route.t === 'sheet') {
    const meta = useTree.getState().byId.get(route.id);
    out.add('page');
    if (route.t === 'db' || meta?.kind === 'database') out.add('database');
    else if (route.t === 'sheet' || meta?.kind === 'sheet') out.add('sheet');
    else out.add('doc');
    if (meta?.flags.project) out.add('project');
  } else if (route.t === 'row') out.add('row');
  else if (route.t === 'lifeapps') out.add('apps');
  else if (route.t === 'app') {
    const id = useWorkspace.getState().lifeapps.find((i) => i.id === route.instanceId)?.appId;
    if (id) out.add(id as CommandScope);
  } else if (route.t === 'home' || route.t === 'calendar' || route.t === 'markets' || route.t === 'trash') out.add(route.t);
  return out;
}

/** Does the command belong to the open screen? */
export function isHere(cmd: Pick<AppCommand, 'scope'>, scopes: ReadonlySet<CommandScope> = openScopes()): boolean {
  if (!cmd.scope) return false;
  return typeof cmd.scope === 'string' ? scopes.has(cmd.scope) : cmd.scope.some((s) => scopes.has(s));
}

/** Palette-visible commands, in registration order. */
export function listCommands(): AppCommand[] {
  return snapshot.filter((c) => !c.hidden && isAvailable(c));
}

/** The palette's late chunk, which registers the features' commands; a menu may ask for one before it has loaded. */
let late: (() => Promise<unknown>) | null = () => import('@/features/search/useExtras').then((x) => x.loadExtras());
export function lateCommandsLoaded(): void {
  late = null;
}

/** Runs a command if it exists and is available. Returns false otherwise. */
export function runCommand(id: string): boolean {
  const cmd = getCommand(id);
  if (!cmd) {
    if (!late) return false;
    void late().then(() => getCommand(id) && runCommand(id), () => undefined);
    return true;
  }
  if (!isAvailable(cmd)) return false;
  const why = disabledReason(cmd);
  if (why) {
    notify.info(why, { id: 'command-why' });
    return true;
  }
  Promise.resolve()
    .then(() => cmd.run())
    .catch((e) => notify.fromError(e, `Couldn’t ${commandTitle(cmd).toLowerCase()}`));
  return true;
}

// ───────────────────────────────────────────────────────────────────────────── built-ins

const inShell = () => useVault.getState().phase === 'shell';
const currentPageId = (): Id | null => routePageId(useNav.getState().route);
const currentMeta = () => {
  const id = currentPageId();
  return id ? useTree.getState().byId.get(id) : undefined;
};

export async function openTodayNote(): Promise<void> {
  const meta = await api.daily.noteOpen({ date: isoDay() });
  useTree.getState().upsert([meta]);
  useTree.getState().reveal(meta.id);
  navigate({ t: 'page', id: meta.id });
}

export async function createPageAndOpen(parentId: Id | null = null): Promise<void> {
  const meta = await useTree.getState().createPage({ parentId });
  navigate({ t: 'page', id: meta.id });
}

/** A new project (brief §2.2: a document with `flags.project`), opened on its project view. */
export async function createProjectAndOpen(parentId: Id | null = null): Promise<void> {
  const meta = await useTree.getState().createPage({ parentId, flags: { project: true } });
  navigate({ t: 'page', id: meta.id });
  focusWhenReady('.emp-page textarea.emp-title');
}

/** Focus the first element matching `selector` once the new route has rendered it (gives up after 2 s). */
function focusWhenReady(selector: string): void {
  const t0 = performance.now();
  const tick = () => {
    const el = document.querySelector<HTMLElement>(selector);
    if (el) el.focus({ preventScroll: true });
    else if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** A full-page database (at the top level or inside `parentId`), opened with its title focused. */
export async function createDatabaseAndOpen(parentId: Id | null = null): Promise<void> {
  const ws = useWorkspace.getState().workspace;
  if (!ws) return;
  const res = await api.db.create({ workspaceId: ws.id, parentId, title: '', inline: false });
  useTree.getState().upsert([res.page]);
  if (parentId) useTree.getState().setExpanded(parentId, true);
  navigate({ t: 'db', id: res.page.id });
  focusWhenReady('.edb-page-title');
}

/** A new spreadsheet (at the top level or inside `parentId`). */
export async function createSheetAndOpen(parentId: Id | null = null): Promise<void> {
  const ws = useWorkspace.getState().workspace;
  if (!ws) return;
  const res = await api.sheet.workbookCreate({ workspaceId: ws.id, parentId, title: 'Untitled spreadsheet' });
  useTree.getState().upsert([res.page]);
  if (parentId) useTree.getState().setExpanded(parentId, true);
  navigate({ t: 'sheet', id: res.page.id });
}

/**
 * Open the palette, holding any keys typed before its input mounts (0 lost keystrokes). `list` opens one of its own
 * lists straight away ("remind", "typing", "workspace": features/search/nested.tsx).
 */
export function openPaletteHeld(mode: 'all' | 'pages' | 'commands' = 'all', query = '', list?: PaletteList): void {
  const ui = useUi.getState();
  askPaletteList(list ?? null);
  if (!ui.paletteOpen) holdKeys();
  ui.openPalette(mode, query);
}

/** The installed app, if it is there (`installedApp('habits')?.id` is its instance). */
export const installedApp = (appId: string) => useWorkspace.getState().lifeapps.find((i) => i.appId === appId && !i.detached);
export const appInstalled = (appId: string): boolean => !!installedApp(appId);
const app = installedApp;

/**
 * F6 regions (sidebar → top bar → content → panel), in document order. A hidden sidebar is inert and aria-hidden, so
 * it is skipped whether it is collapsed or the window is compact; anything not rendered is skipped too.
 */
export function focusRegions(root: ParentNode = document): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-region]')).filter((el) => {
    if (el.closest('[inert], [aria-hidden="true"]')) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
  });
}

const FOCUSABLE = 'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [contenteditable="true"], [tabindex="0"]';

/** Where focus lands in a region: the region itself when it takes focus (content), else its first enabled control. */
export function regionFocusTarget(region: HTMLElement): HTMLElement {
  if (region.hasAttribute('tabindex')) return region;
  const current = region.querySelector<HTMLElement>('[aria-current="page"][tabindex="0"], [aria-selected="true"][tabindex="0"]');
  if (current) return current;
  const first = Array.from(region.querySelectorAll<HTMLElement>(FOCUSABLE)).find((el) => !el.closest('[inert], [aria-hidden="true"]') && el.getClientRects().length > 0);
  if (first) return first;
  region.setAttribute('tabindex', '-1');
  return region;
}

function cycleRegion(dir: 1 | -1) {
  const list = focusRegions();
  if (!list.length) return;
  const i = list.findIndex((el) => el.contains(document.activeElement));
  const n = list.length;
  const next = i < 0 ? (dir > 0 ? 0 : n - 1) : (i + dir + n) % n;
  regionFocusTarget(list[next]).focus({ preventScroll: true });
}

const go = (route: AppRoute) => () => navigate(route);

/**
 * ⌘\ and the palette command: hides or shows the docked sidebar; in a compact window (< 900px, where the sidebar is
 * only an overlay) it opens or closes the overlay instead.
 */
function toggleSidebarFromAnywhere() {
  const ui = useUi.getState();
  if (isCompactWindow()) ui.setSidebarPeeking(!ui.sidebarPeeking);
  else ui.toggleSidebar();
}

/** The top bar's "Show sidebar": docks it again (never a toggle), or opens the overlay in a compact window. */
export function showSidebar() {
  const ui = useUi.getState();
  if (isCompactWindow()) ui.setSidebarPeeking(!ui.sidebarPeeking);
  else ui.setSidebarCollapsed(false);
}

function togglePalette(mode: 'all' | 'pages' | 'commands') {
  const ui = useUi.getState();
  if (ui.paletteOpen && ui.paletteMode === mode) ui.closePalette();
  else openPaletteHeld(mode);
}

/** "Undo: move page": by name it says what it takes back, before it does. */
const named = (verb: string, what: string | null) => (what ? `${verb}: ${what.charAt(0).toLowerCase()}${what.slice(1)}` : verb);

/** ⌘Z and ⇧⌘Z outside a text field: what changed may be on another screen, so they say what it was. */
async function undoLast(which: 'undo' | 'redo') {
  const stack = useUndo.getState();
  const what = which === 'undo' ? stack.last() : stack.next();
  if (what && (await stack[which]())) notify.info(`${which === 'undo' ? 'Undone' : 'Done again'}: ${what}`, { id: 'undo', duration: 2000 });
}

const look = (id: string, title: string, icon: string, flag: 'fullWidth' | 'smallText' | 'locked', keywords: string[]): AppCommand => ({
  id,
  title,
  section: 'Page',
  scope: 'doc',
  searchOnly: true,
  icon,
  keywords,
  when: () => inShell() && currentMeta()?.kind === 'doc',
  run: () => {
    const m = currentMeta();
    if (m) return useTree.getState().updateMeta(m.id, { flags: { [flag]: !m.flags[flag] } });
  },
});
const pageLook: AppCommand[] = [
  look('page.fullWidth', 'Full width on or off', 'move-horizontal', 'fullWidth', ['wide', 'wider', 'page width', 'layout', 'margins']),
  look('page.smallText', 'Small text on or off', 'a-large-small', 'smallText', ['smaller text', 'font size', 'page']),
  look('page.lock', 'Lock or unlock editing', 'lock', 'locked', ['lock page', 'unlock page', 'read only', 'protect', 'editing']),
];

/** Kinds of page each export exists for; the exports themselves are one list (features/shell/pageExport.ts). */
const exportAs = (id: 'print' | 'markdown' | 'json' | 'csv' | 'xlsx', title: string, icon: string, kinds: readonly string[] | null): AppCommand => ({
  id: `page.export.${id}`,
  title,
  section: 'Page',
  scope: 'page',
  searchOnly: id !== 'print',
  icon,
  keywords: ['export', 'save', 'download', 'file', ...(id === 'print' ? ['pdf', 'print', 'paper'] : id === 'xlsx' ? ['excel'] : [])],
  when: () => {
    const m = currentMeta();
    return inShell() && !!m && (!kinds || kinds.includes(m.kind));
  },
  run: async () => {
    const m = currentMeta();
    if (m) (await import('@/features/shell/pageExport')).exportOptions(m).find((o) => o.id === id)?.run();
  },
});
const pageExports: AppCommand[] = [
  exportAs('print', 'Print or save as PDF…', 'printer', null),
  exportAs('markdown', 'Export as Markdown…', 'download', ['doc', 'database', 'dashboard']),
  exportAs('csv', 'Export as CSV…', 'download', ['database', 'sheet']),
  exportAs('xlsx', 'Export to Excel…', 'download', ['database', 'sheet']),
  exportAs('json', 'Export as JSON…', 'download', ['doc', 'dashboard']),
];

/**
 * The general commands. The rarer ones of the shell are in features/search/commands.ts, loaded with the palette and run by
 * the same `runCommand(id)`: page.rename, page.moveTo, page.moveOut, page.remind, page.export.google, panel.outline / info /
 * links / guide, workspace.switch, trash.empty, home.blocks, sidebar.showRows / recent / own, help.typing.
 */
export function appCommands(): AppCommand[] {
  return [
    // Palette
    { id: 'palette.open', title: 'Search or run a command', section: 'Navigation', shortcut: 'mod+k', hidden: true, run: () => togglePalette('all'), when: inShell },
    { id: 'palette.pages', title: 'Quick find', section: 'Navigation', shortcut: 'mod+p', hidden: true, run: () => togglePalette('pages'), when: inShell },
    { id: 'palette.commands', title: 'Run a command', section: 'Navigation', shortcut: 'mod+shift+p', hidden: true, run: () => togglePalette('commands'), when: inShell },

    // Create
    { id: 'page.new', title: 'New document', section: 'Create', icon: 'file-plus', keywords: ['create', 'add', 'page', 'note'], shortcut: 'mod+n', when: inShell, run: () => createPageAndOpen(null) },
    { id: 'project.new', title: 'New project', section: 'Create', icon: 'folder-kanban', keywords: ['create', 'add', 'group', 'folder'], when: inShell, run: () => createProjectAndOpen(null) },
    {
      id: 'page.newChild',
      title: 'New page inside this one',
      section: 'Create',
      scope: 'doc',
      icon: 'file-plus-2',
      keywords: ['sub-page', 'subpage', 'child page', 'nested page'],
      when: () => inShell() && useNav.getState().route.t === 'page',
      run: () => createPageAndOpen(currentPageId()),
    },
    { id: 'db.new', title: 'New database', section: 'Create', icon: 'database', keywords: ['table', 'tracker', 'board', 'kanban', 'create'], when: inShell, run: () => createDatabaseAndOpen(null) },
    { id: 'sheet.new', title: 'New spreadsheet', section: 'Create', icon: 'sheet', keywords: ['sheet', 'workbook', 'excel', 'create'], when: inShell, run: () => createSheetAndOpen(null) },
    { id: 'task.add', title: 'Add task', section: 'Create', icon: 'list-todo', keywords: ['todo', 'to-do', 'remind'], when: inShell, run: () => openPaletteHeld('all', 'add task ') },
    { id: 'note.add', title: 'Add note', section: 'Create', icon: 'notebook-pen', keywords: ['write', 'jot down', 'quick note', 'write to today’s note'], when: inShell, run: () => openPaletteHeld('all', 'n ') },
    {
      id: 'event.new',
      title: 'New event',
      section: 'Create',
      scope: 'calendar',
      icon: 'calendar-plus',
      keywords: ['appointment', 'meeting', 'schedule', 'calendar', 'add event'],
      when: inShell,
      run: () => {
        askCalendar({ kind: 'new' });
        navigate({ t: 'calendar' });
      },
    },
    {
      id: 'txn.add',
      title: 'Add transaction',
      section: 'Create',
      scope: 'money-hq',
      icon: 'receipt',
      keywords: ['expense', 'spent', 'payment', 'money'],
      when: () => inShell() && !!app('money-hq'),
      run: () => openPaletteHeld('all', '-'),
    },
    {
      id: 'import.statement',
      title: 'Import bank statement',
      section: 'Create',
      scope: 'money-hq',
      icon: 'landmark',
      keywords: ['ofx', 'qfx', 'csv', 'bank', 'statement', 'money'],
      when: () => inShell() && !!app('money-hq'),
      run: () => void openFinanceImport(),
    },
    {
      id: 'habit.checkin',
      title: 'Check in habits',
      section: 'Create',
      scope: 'habits',
      icon: 'heart-pulse',
      keywords: ['habits', 'streak', 'check-in'],
      when: () => inShell() && !!app('habits'),
      run: () => {
        const h = app('habits');
        if (h) navigate({ t: 'app', instanceId: h.id, tab: 'checkin' });
      },
    },
    { id: 'daily.today', title: 'Open today’s note', section: 'Create', icon: 'calendar-days', keywords: ['journal', 'daily note', 'diary', '@today'], shortcut: 'mod+j', when: inShell, run: openTodayNote },
    { id: 'templates.open', title: 'Browse templates', section: 'Create', icon: 'layout-template', keywords: ['template', 'gallery', 'choose a layout for today’s note', 'daily note template', 'journal layout'], when: inShell, run: () => useUi.getState().setTemplatesOpen(true) },
    { id: 'import.open', title: 'Import…', section: 'Create', icon: 'file-down', keywords: ['notion', 'markdown', 'csv', 'xlsx', 'import'], when: inShell, run: () => useUi.getState().setImportOpen(true) },

    // Navigation
    { id: 'nav.back', title: 'Back', section: 'Navigation', icon: 'arrow-left', shortcut: 'mod+[', when: () => inShell() && useNav.getState().back.length > 0, run: () => void useNav.getState().goBack() },
    { id: 'nav.forward', title: 'Forward', section: 'Navigation', icon: 'arrow-right', shortcut: 'mod+]', when: () => inShell() && useNav.getState().forward.length > 0, run: () => void useNav.getState().goForward() },
    {
      id: 'nav.parent',
      title: 'Go to the page above',
      section: 'Navigation',
      scope: 'page',
      searchOnly: true,
      keywords: ['parent page', 'up', 'enclosing page'],
      icon: 'corner-left-up',
      shortcut: 'mod+shift+u',
      when: () => {
        const id = currentPageId();
        return inShell() && !!id && !!useTree.getState().byId.get(id)?.parentId;
      },
      run: () => {
        const id = currentPageId();
        const parent = id ? useTree.getState().byId.get(id)?.parentId : null;
        if (parent) navigate({ t: 'page', id: parent });
      },
    },
    { id: 'go.home', title: 'Home', section: 'Go to', icon: 'house', keywords: ['dashboard', 'start'], when: inShell, run: go({ t: 'home' }) },
    { id: 'go.calendar', title: 'Calendar', section: 'Go to', icon: 'calendar', keywords: ['events', 'schedule'], when: inShell, run: go({ t: 'calendar' }) },
    { id: 'go.markets', title: 'Markets', section: 'Go to', icon: 'candlestick-chart', keywords: ['stocks', 'quotes', 'watchlist'], when: inShell, run: go({ t: 'markets' }) },
    { id: 'go.lifeapps', title: 'Add or manage apps', section: 'Go to', icon: 'layout-grid', keywords: ['apps', 'life apps', 'gallery', 'add an app', 'install', 'uninstall an app'], when: inShell, run: go({ t: 'lifeapps' }) },
    { id: 'go.trash', title: 'Trash', section: 'Go to', icon: 'trash-2', keywords: ['deleted pages', 'deleted rows', 'restore a task', 'bring back', 'recover'], when: inShell, run: go({ t: 'trash' }) },
    { id: 'settings.open', title: 'Settings', section: 'Go to', icon: 'settings', keywords: ['preferences', 'options'], shortcut: 'mod+,', when: inShell, run: go({ t: 'settings', section: 'general' }) },
    { id: 'settings.security', title: 'Privacy & security settings', section: 'Privacy & security', icon: 'shield-check', keywords: ['security center', 'encryption', 'password', 'recovery', 'backup'], when: inShell, run: go({ t: 'settings', section: 'security' }) },

    // Page
    {
      id: 'page.copyLink',
      title: 'Copy link to page',
      section: 'Page',
      scope: 'page',
      keywords: ['share', 'url'],
      icon: 'link',
      shortcut: 'mod+l',
      when: () => inShell() && !!currentPageId(),
      run: async () => {
        const id = currentPageId();
        if (!id) return;
        const route = useNav.getState().route;
        const { copyPageLink } = await import('@/features/shell/PageMenu');
        await copyPageLink(id, route.t === 'page' ? route.blockId : undefined);
      },
    },
    {
      id: 'page.favorite',
      title: 'Add to Favorites',
      section: 'Page',
      scope: 'page',
      icon: 'star',
      keywords: ['pin', 'favourite', 'bookmark', 'star'],
      when: () => {
        const id = currentPageId();
        return inShell() && !!id && !useWorkspace.getState().isFavorite(id);
      },
      run: () => useWorkspace.getState().toggleFavorite(currentPageId() as Id),
    },
    {
      id: 'page.unfavorite',
      title: 'Remove from Favorites',
      section: 'Page',
      scope: 'page',
      icon: 'star-off',
      keywords: ['unpin', 'favourite', 'unstar'],
      when: () => {
        const id = currentPageId();
        return inShell() && !!id && useWorkspace.getState().isFavorite(id);
      },
      run: () => useWorkspace.getState().toggleFavorite(currentPageId() as Id),
    },
    {
      id: 'page.duplicate',
      title: 'Duplicate page',
      section: 'Page',
      scope: 'page',
      icon: 'copy',
      keywords: ['copy this page', 'clone'],
      when: () => inShell() && useNav.getState().route.t === 'page',
      run: async () => {
        const id = currentPageId();
        if (!id) return;
        const copy = await useTree.getState().duplicate(id, true);
        if (copy) navigate({ t: 'page', id: copy.id });
      },
    },
    {
      id: 'page.delete',
      title: 'Move page to Trash',
      section: 'Page',
      scope: 'page',
      danger: true,
      icon: 'trash-2',
      keywords: ['delete page', 'remove page', 'bin'],
      when: () => inShell() && !!currentPageId(),
      run: async () => {
        const id = currentPageId();
        if (!id) return;
        const parent = useTree.getState().byId.get(id)?.parentId ?? null;
        await useTree.getState().trash([id]);
        if (useTree.getState().byId.has(id)) return;
        navigate(parent ? { t: 'page', id: parent } : { t: 'home' }, { replace: true });
      },
    },

    // Everything in the page's More menu, by name: how it looks, and saving it as a file.
    ...pageLook,
    ...pageExports,

    // Projects (brief §2.2)
    {
      id: 'project.turnInto',
      title: 'Turn into project',
      section: 'Page',
      scope: 'doc',
      searchOnly: true,
      icon: 'folder-kanban',
      keywords: ['make a project', 'convert', 'group'],
      when: () => {
        const m = currentMeta();
        return inShell() && !!m && m.kind === 'doc' && !m.flags.project;
      },
      run: async () => {
        const m = currentMeta();
        if (m) await (await import('@/features/projects/actions')).setProject(m, true);
      },
    },
    {
      id: 'project.turnBack',
      title: 'Turn back into a document',
      section: 'Page',
      scope: 'project',
      searchOnly: true,
      icon: 'file-text',
      keywords: ['stop being a project', 'convert'],
      when: () => {
        const m = currentMeta();
        return inShell() && !!m && m.kind === 'doc' && !!m.flags.project;
      },
      run: async () => {
        const m = currentMeta();
        if (m) await (await import('@/features/projects/actions')).setProject(m, false);
      },
    },

    {
      id: 'project.addApp',
      title: 'Add an app to this project…',
      section: 'Page',
      scope: 'project',
      searchOnly: true,
      icon: 'layout-grid',
      when: () => inShell() && !!currentMeta()?.flags.project,
      run: () => {
        const m = currentMeta();
        if (m) openAddApp(m.id);
      },
    },
    {
      id: 'project.moveHere',
      title: 'Move a page into this project…',
      section: 'Page',
      scope: 'project',
      searchOnly: true,
      icon: 'folder-input',
      keywords: ['move an existing page here', 'add a page to this project'],
      when: () => inShell() && !!currentMeta()?.flags.project,
      run: () => {
        const m = currentMeta();
        if (m) openMoveHere(m.id);
      },
    },
    {
      id: 'page.template',
      title: () => (currentMeta()?.flags.template ? 'Stop using this page as a template' : 'Use this page as a template'),
      section: 'Page',
      scope: 'doc',
      searchOnly: true,
      icon: 'layout-template',
      keywords: ['make a template', 'save as template', 'turn into a template', 'reuse'],
      when: () => {
        const m = currentMeta();
        return inShell() && m?.kind === 'doc' && !m.flags.project && !isAppOwned(m, appIndexOf(useWorkspace.getState().lifeapps));
      },
      run: async () => {
        const m = currentMeta();
        const { findAction, pageActions } = await import('@/features/shell/PageMenu');
        if (m) await findAction(pageActions(m, { current: true }), 'template')?.run();
      },
    },

    // Workspaces
    { id: 'workspace.new', title: 'New workspace…', section: 'Create', icon: 'plus', searchOnly: true, keywords: ['create a workspace', 'add a workspace'], when: inShell, run: () => openWorkspaceDialog('new') },
    { id: 'workspace.rename', title: 'Rename workspace…', section: 'View', icon: 'square-pen', searchOnly: true, keywords: ['workspace name'], when: inShell, run: () => openWorkspaceDialog('rename') },

    // View
    { id: 'sidebar.toggle', title: 'Hide or show the sidebar', section: 'View', icon: 'panel-left', keywords: ['toggle', 'collapse', 'navigation'], shortcut: 'mod+\\', when: inShell, run: () => toggleSidebarFromAnywhere() },
    { id: 'panel.toggle', title: 'Show or hide the panel', section: 'View', icon: 'panel-right', keywords: ['toggle right panel', 'side panel'], when: inShell, run: () => useUi.getState().toggleRightPanel() },
    {
      id: 'theme.toggle',
      title: 'Switch between light and dark',
      section: 'View',
      icon: 'sun-moon',
      keywords: ['toggle theme', 'dark mode', 'light mode', 'night mode', 'appearance'],
      shortcut: 'mod+shift+d',
      run: () => switchThemeWithReveal(() => void useSettings.getState().toggleTheme()),
    },
    { id: 'zoom.in', title: 'Zoom in', section: 'View', icon: 'zoom-in', searchOnly: true, keywords: ['bigger', 'larger'], shortcut: 'mod+=', run: () => useUi.getState().zoomIn() },
    { id: 'zoom.out', title: 'Zoom out', section: 'View', icon: 'zoom-out', searchOnly: true, keywords: ['smaller'], shortcut: 'mod+-', run: () => useUi.getState().zoomOut() },
    { id: 'zoom.reset', title: 'Actual size', section: 'View', icon: 'search', searchOnly: true, keywords: ['reset zoom', '100%'], shortcut: 'mod+0', run: () => useUi.getState().zoomReset() },
    { id: 'region.next', title: 'Focus next region', section: 'View', hidden: true, shortcut: 'f6', run: () => cycleRegion(1) },
    { id: 'region.prev', title: 'Focus previous region', section: 'View', hidden: true, shortcut: 'shift+f6', run: () => cycleRegion(-1) },

    // Privacy & security
    {
      id: 'privacy.toggle',
      title: () => (usePrivacy.getState().hidden ? 'Show numbers' : 'Hide numbers'),
      section: 'Privacy & security',
      icon: 'eye-off',
      keywords: ['hide amounts', 'show amounts', 'hide numbers', 'show numbers', 'privacy', 'mask', 'balance'],
      shortcut: 'mod+shift+h',
      when: inShell,
      run: () => usePrivacy.getState().toggleHidden(),
    },
    {
      id: 'vault.lock',
      title: 'Lock Ultranote',
      section: 'Privacy & security',
      icon: 'lock',
      keywords: ['lock', 'secure', 'away'],
      shortcut: 'mod+shift+l',
      when: () => inShell() && !!useVault.getState().status?.encrypted,
      run: () => useVault.getState().lock(),
    },
    {
      id: 'network.offline',
      title: 'Offline mode on or off',
      section: 'Privacy & security',
      icon: 'wifi-off',
      keywords: ['go offline', 'network', 'internet', 'airplane mode'],
      shortcut: 'mod+shift+o',
      when: inShell,
      run: async () => {
        const cur = useSettings.getState().vault?.offline ?? false;
        const { offline } = await api.network.setOffline({ offline: !cur });
        const v = useSettings.getState().vault;
        if (v) useSettings.setState({ vault: { ...v, offline } });
        notify.info(offline ? 'Offline mode on' : 'Offline mode off', {
          description: offline ? 'Ultranote won’t connect to the internet.' : 'Google, market data and update checks can connect again.',
        });
      },
    },

    // Help
    { id: 'shortcuts.open', title: 'Keyboard shortcuts', section: 'Help', icon: 'keyboard', keywords: ['keys', 'cheat sheet', 'help'], shortcut: 'mod+/', run: () => useUi.getState().setShortcutsOpen(true) },

    // Undo (app stack; editor/sheet handle their own)
    { id: 'app.undo', title: () => named('Undo', useUndo.getState().last()), section: 'Page', searchOnly: true, icon: 'undo-2', keywords: ['take back', 'revert', 'go back a step'], shortcut: 'mod+z', when: () => inShell() && useUndo.getState().past.length > 0, run: () => undoLast('undo') },
    { id: 'app.redo', title: () => named('Redo', useUndo.getState().next()), section: 'Page', searchOnly: true, icon: 'redo-2', keywords: ['do again'], shortcut: 'mod+shift+z', when: () => inShell() && useUndo.getState().future.length > 0, run: () => undoLast('redo') },
  ];
}

export const registerAppCommands = (): (() => void) => registerCommands(appCommands());

/** True when a lock is impossible (unencrypted vault) — the UI explains instead of failing. */
export function lockUnavailableReason(e: unknown): string | null {
  return hasCode(e, 'UNSUPPORTED') ? 'Turn on encryption in Settings, Security to lock Ultranote.' : null;
}
