/**
 * Every place and action of the phone by name (calm plan §3): what is not on a screen at rest is found here. The apps' own
 * screens come from the desktop's list (`search/places.ts`) with the words people use for them; a screen only the Mac has
 * is found too, and says where it is. No network, nothing loaded until it is pressed.
 */
import { openTodayNote } from '@/app/commands';
import type { LifeAppInstance } from '@/backend/types';
import { appName } from '@/features/lifeapps/identity';
import { SETTING_ENTRIES, SECTIONS, settingAvailable } from '@/features/settings/meta';
import { matchName, nameQuery } from '@/features/search/names';
import { placesFor } from '@/features/search/places';
import { usePrivacy } from '@/stores/privacy';
import { notify } from '@/stores/toasts';
import { useVault } from '@/stores/vault';
import { newDocument, newProject } from '../browse/create';
import { newEvent } from '../calendar/openEvent';
import { addHabit } from '../habits/open';
import { openCapture } from '../kit/overlays';
import { primeKeyboard } from '../kit/keyboard';
import { showTransactions } from '../money/find';
import type { PhoneRoute } from '../nav/routes';
import { usePhoneNav } from '../nav/store';
import { openBring } from '../settings/openBackup';
import { openParts } from '../today/parts';

export interface PhonePlace {
  id: string;
  title: string;
  /** Where it is, when the title alone does not say it. */
  where?: string;
  words: readonly string[];
  /** Only the Mac has it: what pressing it says. */
  mac?: string;
  /** How it is drawn: a screen, something that is done at once, a setting. */
  kind: 'screen' | 'action' | 'setting';
  open(): void;
}

const go = (r: PhoneRoute) => () => usePhoneNav.getState().open(r);
const onMac = (title: string, path: string) => ({ mac: path, open: () => void notify.info(`${title} is on your Mac`, { description: path, id: 'ph-mac' }) });

/** Tabs of the desktop apps that are a screen here. What is missing is work for the Mac. */
const HERE: Record<string, ReadonlySet<string>> = {
  'money-hq': new Set(['overview', 'transactions', 'budget', 'accounts', 'networth']),
  portfolio: new Set(['overview', 'holdings']),
  'tax-organizer': new Set(['overview', 'documents', 'quarterly']),
  'life-os': new Set(['tasks', 'tasks:inbox', 'tasks:next', 'tasks:scheduled', 'tasks:waiting', 'tasks:someday', 'tasks:done', 'lists']),
  habits: new Set(['checkin', 'habits']),
  markets: new Set(['watchlist']),
};
/** Settings that are on the phone, and the screen they are on. */
const SETTINGS_HERE: Record<string, string> = {
  'profile-name': 'general',
  locale: 'general',
  currency: 'general',
  timezone: 'general',
  'week-start': 'general',
  theme: 'appearance',
  accent: 'appearance',
  motion: 'appearance',
  encryption: 'security',
  'change-password': 'security',
  'recovery-key': 'security',
  'auto-lock': 'security',
  'hide-numbers': 'security',
  offline: 'security',
  restore: 'transfer',
  'backup-file': 'transfer',
  'other-workspaces': 'transfer',
  licences: 'about',
  updates: 'about',
};
/** Desktop settings that mean nothing on a phone: not even a way to them. */
const NOT_ON_PHONE = new Set(['density', 'reset-layout', 'disk-visibility', 'data-folder', 'blur-inactive', 'text-size', 'start-page', 'lock-triggers']);

/** What people call things that only the phone's screens say. */
const MORE_WORDS: Record<string, string[]> = {
  'life-os:tasks': ['due', 'late', 'due today'],
  'habits:habits': ['edit habits', 'paused habits'],
  'money-hq:budget': ['to be assigned', 'assign money'],
};

/** Work the phone leaves to the Mac, by the names people look for (calm plan §7, "Only on the Mac"). */
const MAC_ONLY: { title: string; path: string; words: string[] }[] = [
  { title: 'Import files', path: 'Settings, Backups & data, Import', words: ['csv', 'bank file', 'notion', 'excel', 'ofx'] },
  { title: 'Rules for transactions', path: 'Money, Transactions, Rules', words: ['rules', 'categorise automatically', 'categorize'] },
  { title: 'Page history', path: 'In a document, More, Page history', words: ['versions', 'older version', 'restore a version'] },
  { title: 'Export', path: 'Settings, Backups & data, Export', words: ['pdf', 'markdown file', 'csv', 'download'] },
  { title: 'New spreadsheet', path: 'New, Spreadsheet', words: ['make a spreadsheet', 'excel', 'table'] },
  { title: 'Charts', path: 'In a spreadsheet or a database view', words: ['graph', 'plot'] },
  { title: 'Format cells', path: 'In a spreadsheet', words: ['number format', 'bold cells', 'cell colour', 'cell color', 'merge cells'] },
  { title: 'Sort and filter', path: 'In a spreadsheet or a database view', words: ['sort', 'filters', 'filter', 'order'] },
  { title: 'Change views', path: 'In a database', words: ['views', 'board', 'gallery', 'new view'] },
  { title: 'Formulas', path: 'In a database or a spreadsheet', words: ['formula', 'functions'] },
  { title: 'Print', path: 'In a document, More', words: ['pdf', 'paper'] },
  { title: 'Reconcile', path: 'Money, Accounts', words: ['check against a statement', 'bank statement'] },
  { title: 'Split a transaction', path: 'Money, Transactions', words: ['split', 'divide a payment'] },
  { title: 'Add a trade', path: 'Investments, Add trade', words: ['add trade', 'buy', 'sell', 'shares'] },
  { title: 'Price alerts', path: 'Markets', words: ['alert', 'add to watchlist', 'follow a stock'] },
  { title: 'Week view', path: 'Calendar', words: ['day view', 'agenda', 'time grid'] },
  { title: 'All reminders', path: 'Calendar, Reminders', words: ['reminders', 'alarms'] },
  { title: 'New database', path: 'New, Database', words: ['make a database', 'table', 'list with columns'] },
  { title: 'Templates', path: 'New, From a template', words: ['template', 'start from a template'] },
  { title: 'Spreadsheet Studio', path: 'Spreadsheets', words: ['ready-made spreadsheets', 'calculators'] },
  { title: 'Duplicate a page', path: 'On the page, More', words: ['duplicate', 'copy a page'] },
  { title: 'Find in a page', path: 'In a document', words: ['find in page', 'replace', 'find and replace'] },
  { title: 'Turn into a project', path: 'In a document, More', words: ['turn into project', 'make it a project'] },
  { title: 'Text colour', path: 'In a document', words: ['text color', 'highlight', 'italic', 'underline'] },
  { title: 'Empty Trash', path: 'Trash', words: ['delete forever', 'delete for good'] },
  { title: 'Remove an app', path: 'In the app, its menu', words: ['delete an app', 'uninstall', 'detach'] },
  { title: 'Calculator', path: 'Search, start with =', words: ['calculate', 'convert units', 'sum'] },
  { title: 'New workspace', path: 'The menu at the top left', words: ['another workspace', 'switch workspace'] },
  { title: 'Tune up an app', path: 'In the app, its menu', words: ['tune up', 'set up again', 'change plan', 'answers'] },
];

export interface PlaceContext {
  apps: readonly LifeAppInstance[];
  encrypted: boolean;
  hidden: boolean;
}

export function phonePlaces({ apps, encrypted, hidden }: PlaceContext): PhonePlace[] {
  const out: PhonePlace[] = [];
  const add = (p: PhonePlace) => {
    if (!out.some((x) => x.title === p.title && x.where === p.where)) out.push(p);
  };
  const screen = (id: string, title: string, r: PhoneRoute, words: string[] = [], where?: string) => add({ id, title, where, words, kind: 'screen', open: go(r) });
  const action = (id: string, title: string, words: string[], open: () => void) => add({ id, title, words, kind: 'action', open });
  const has = (appId: string) => apps.some((a) => a.appId === appId && !a.detached);

  screen('today', 'Today', { t: 'home' }, ['home', 'start']);
  screen('browse', 'Browse', { t: 'browse' }, ['everything', 'folders', 'all pages']);
  screen('calendar', 'Calendar', { t: 'calendar' }, ['events', 'month', 'week', 'schedule']);
  for (const [id, title, words] of [
    ['favorites', 'Favorites', ['starred']],
    ['projects', 'Projects', ['all projects']],
    ['documents', 'Documents', ['notes', 'pages', 'all documents']],
    ['spreadsheets', 'Spreadsheets', ['sheets', 'excel']],
    ['apps', 'Apps', ['add an app', 'all apps']],
  ] as const)
    screen(id, title, { t: 'folder', id }, [...words], 'Browse');
  screen('trash', 'Trash', { t: 'trash' }, ['deleted', 'bin', 'restore'], 'Browse');

  action('new-task', 'New task', ['add a task', 'to-do', 'todo', 'reminder'], () => openCapture('todo'));
  action('new-note', 'New note', ['write', 'quick note', 'add a note'], () => openCapture('note'));
  if (has('money-hq')) action('new-expense', 'New expense', ['add a transaction', 'spend', 'payment', 'money'], () => openCapture('expense'));
  action('new-photo', 'Photo to today’s note', ['add a photo', 'picture', 'image', 'camera'], () => openCapture('photo'));
  action('new-event', 'New event', ['add an event', 'appointment', 'meeting', 'calendar'], () => newEvent());
  if (has('money-hq')) action('find-transaction', 'Find a transaction', ['search transactions', 'find a payment'], () => {
      primeKeyboard();
      showTransactions({ typing: true });
    });
  if (has('habits')) action('new-habit', 'New habit', ['add a habit'], addHabit);
  action('new-document', 'New document', ['add a page', 'start a document', 'new page', 'write'], () => void newDocument());
  action('new-project', 'New project', ['add a project'], () => void newProject());
  action('today-note', 'Today’s note', ['journal', 'diary', 'daily note'], () => void openTodayNote().catch((e: unknown) => notify.fromError(e, 'Couldn’t open today’s note')));
  action('today-parts', 'Show on Today', ['hide habits', 'hide money', 'customise', 'customize', 'today settings', 'recent'], openParts);
  action('hide-now', hidden ? 'Show numbers' : 'Hide numbers', ['privacy', 'amounts', 'mask', 'eye'], () => usePrivacy.getState().toggleHidden());
  if (encrypted) screen('lock-after', 'Lock after', { t: 'settings', section: 'security' }, ['auto-lock', 'lock when away'], 'Settings');
  if (encrypted) action('lock-now', 'Lock now', ['lock', 'sign out'], () => void useVault.getState().lock().catch((e: unknown) => notify.fromError(e, 'Couldn’t lock')));
  action('send', 'Send to your Mac', ['backup', 'move data', 'transfer', 'sync', 'airdrop'], go({ t: 'settings', section: 'transfer' }));
  action('bring', 'Bring from your Mac', ['restore', 'import a workspace', 'move data', 'transfer', 'sync'], () => openBring());

  for (const p of placesFor(apps, () => undefined)) {
    const tab = p.route.t === 'app' ? (p.route.tab ?? 'overview') : p.id.split(':')[1];
    const first = tab === 'overview' || (p.appId === 'habits' && tab === 'checkin') || (p.appId === 'life-os' && tab === 'tasks') || p.appId === 'markets';
    const title = first ? (p.appId === 'markets' ? 'Markets' : appName(p.appId)) : p.title;
    const where = first ? undefined : p.app;
    // Reconciling is on the Mac, though it is a word for Accounts there.
    const words = (first ? [p.title, ...p.keywords] : p.keywords).filter((w) => w !== 'reconcile').concat(MORE_WORDS[`${p.appId}:${tab}`] ?? []);
    if (!HERE[p.appId]?.has(tab)) {
      if (HERE[p.appId]) add({ id: p.id, title, where: 'On your Mac', words, kind: 'screen', ...onMac(title, `${p.app}, ${p.title}`) });
      continue;
    }
    const route: PhoneRoute = p.appId === 'money-hq' && tab === 'networth' && p.route.t === 'app' ? { ...p.route, tab: 'accounts' } : first && p.route.t === 'app' ? { t: 'app', instanceId: p.route.instanceId } : p.route;
    screen(p.id, title, route, [...words], where);
    if (p.appId === 'money-hq' && tab === 'transactions') screen(`${p.id}:review`, 'Review transactions', { ...(route as Extract<PhoneRoute, { t: 'app' }>), tab: 'review' }, ['uncategorised', 'uncategorized', 'to review', 'categories'], p.app);
  }

  screen('settings', 'Settings', { t: 'settings', section: '' }, ['preferences', 'options']);
  screen('settings:appearance', 'Appearance', { t: 'settings', section: 'appearance' }, ['dark mode', 'light mode', 'theme', 'colour', 'color'], 'Settings');
  screen('settings:security', 'Privacy', { t: 'settings', section: 'security' }, ['face id', 'password', 'security', 'lock'], 'Settings');
  screen('settings:transfer', 'Backups and moving data', { t: 'settings', section: 'transfer' }, ['backup', 'restore', 'move to mac'], 'Settings');
  screen('settings:about', 'About Ultranote', { t: 'settings', section: 'about' }, ['version', 'licenses', 'help'], 'Settings');
  for (const e of SETTING_ENTRIES) {
    if (NOT_ON_PHONE.has(e.id) || !settingAvailable(e, encrypted)) continue;
    const at = SETTINGS_HERE[e.id];
    const words = e.keywords ?? [];
    if (at) screen(`set:${e.id}`, e.title.replace(/ on this computer$/, ' on this iPhone'), { t: 'settings', section: at }, words, 'Settings');
    else add({ id: `set:${e.id}`, title: e.title, where: 'On your Mac', words, kind: 'setting', ...onMac(e.title, `Settings, ${SECTIONS.find((s) => s.id === e.section)?.title ?? ''}, ${e.title}`) });
  }
  for (const m of MAC_ONLY) add({ id: `mac:${m.title}`, title: m.title, where: 'On your Mac', words: m.words, kind: 'screen', ...onMac(m.title, m.path) });
  return out;
}

/** The places a search names, best first. What only the Mac has comes after what is here. */
export function findPlaces(q: string, places: readonly PhonePlace[]): { place: PhonePlace; match: number }[] {
  const nq = nameQuery(q);
  if (!nq.text) return [];
  return places
    .flatMap((place) => {
      const hit = matchName(nq, place.title, place.words);
      return hit && hit.match >= 0.55 ? [{ place, match: hit.match * (place.mac ? 0.82 : 1) }] : [];
    })
    .sort((a, b) => b.match - a.match);
}
