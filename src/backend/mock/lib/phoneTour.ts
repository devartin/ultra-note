/**
 * The Getting Started tour of a workspace made on an iPhone: the same checklist items as on a computer, in the words of
 * that app. The text is `PHONE_TOUR` of crates/emp-store/src/repo/tour.rs, word for word (phoneTour.test.ts), and goes
 * through the preview's Markdown reader as it goes through Rust's.
 */
import type { Id } from '../../types';
import { parseMarkdown } from '../commands/import';
import { kvWrite } from '../commands/kv';
import type { MockCtx } from '../ctx';
import { makeDoc } from './doc';
import { lucide } from './icons';

export const PHONE_INTRO = `Ultranote keeps your notes, tasks and money in **one private place on this iPhone**. The list below ticks itself as you try each thing.

> [!note]
> **Your workspace lives on this iPhone.** Ultranote has no servers and no accounts. Nothing connects to the internet unless you turn on a connection.

## Your first ten minutes
`;

export const PHONE_ITEMS: readonly (readonly [key: string, line: string])[] = [
  ['create_page', '**Write a document**: open Browse, press New, then Document.'],
  ['try_slash', '**Add a heading or a list**: press Aa above the keyboard while you write.'],
  ['capture', '**Add a task or a note**: press the plus key at the bottom of the screen.'],
  ['open_palette', '**Find anything**: press the magnifying glass on Today, or pull a list down.'],
];
export const PHONE_LOCK_ITEM = ['lock', '**Lock Ultranote**: open Browse, Settings, Privacy and press Lock now.'] as const;

export const PHONE_OUTRO = `
## Find your way around

- **Today** shows what is next and what is late. Press the circle beside a task when it is done.
- **The plus key** takes a task, a note or an expense. Put the day at the end: “Call the bank tomorrow 3pm”.
- **Browse** has your documents, projects, apps, Settings and Trash.

## Read more

- [[Writing in Ultranote]]
- [[Privacy & encryption]]
- [[Apps in Ultranote]]

---

*Everything here is a normal page. Change it, move it, or delete it when you’re done.*
`;

export const PHONE_WRITING = `Press a line to write in it. A row of keys stands above the keyboard for as long as you write.

## The keys above the keyboard

- **Aa** has everything: headings, lists, quotes, callouts, code and dividers.
- **To-do** and **Bulleted list** change the line you are on. Press again for plain text.
- **Photo** adds a picture, **Mention** a link to another page.
- **Undo** takes the last change back, and **Done** puts the keyboard away.

## Bold and links

Select some words, and Bold and Link take their place among the keys.

## Lists

- Return starts the next item
- Return on an empty item ends the list
- [ ] Press the circle of a to-do to tick it

> [!tip]
> Everything saves by itself while you write.
`;

export const PHONE_PRIVACY = `> [!warning]
> Your password never leaves this iPhone, and nobody can reset it. Your recovery key is the only other way in, so keep it safe.

## How it works

1. Your password unlocks a random key that only exists on this iPhone.
2. That key encrypts every page, row and file before it is saved.
3. Ultranote locks itself when you have been away for a while. You choose how long in **Settings, Privacy**.

## Questions

- **What if I forget my password?** Use your recovery key on the lock screen: enter the 24 words, then choose a new password.
- **Does Ultranote connect to the internet?** Only for connections you turn on, such as prices in Markets. **Work offline** in Settings, Privacy stops them all.
- **No password yet?** You can add one any time in **Settings, Privacy**.
`;

export const PHONE_APPS = `Apps are guided set-ups that build real pages and lists for you, then get out of the way. Add one from **Browse**, under Apps.

## The apps

- **Tasks:** to-dos, lists and what is due.
- **Habits:** streaks and gentle check-ins.
- **Money:** budget, spending, bills and net worth.
- **Investments:** holdings and performance.
- **Taxes:** documents, deductions and quarterly estimates.
- **Spreadsheet Studio:** calculators and models with real formulas.

Suggestions name their source and never sell anything. Nothing is ever bought, filed or paid for you.

> [!note]
> Estimates for planning. Check important decisions with official sources or a qualified professional.
`;

export const PHONE_GUIDES = [
  ['Writing in Ultranote', 'pen-line', PHONE_WRITING],
  ['Privacy & encryption', 'lock', PHONE_PRIVACY],
  ['Apps in Ultranote', 'compass', PHONE_APPS],
] as const;

/** Getting Started and its three pages. Answers with their ids, Getting Started first. */
export function createPhoneTour(ctx: MockCtx, workspaceId: Id, encrypted: boolean): Id[] {
  const at = ctx.clock.now();
  const page = (title: string, icon: string, parentId: Id | null) =>
    ctx.pages.create({ workspaceId, parentId, kind: 'doc', title, icon: lucide(icon), createdAt: at, updatedAt: at, silent: true }).id;
  const gs = page('Getting Started', 'hand', null);
  const ids = new Map<string, Id>(PHONE_GUIDES.map(([title, icon]) => [title, page(title, icon, gs)]));
  const render = (md: string) => parseMarkdown(md, { resolvePage: (t) => ids.get(t) }, { blockId: () => ctx.blockId() }).blocks;
  for (const [title, , md] of PHONE_GUIDES) ctx.docs.save(ids.get(title) as Id, 'page', makeDoc(render(md)));
  const items = [...PHONE_ITEMS, ...(encrypted ? [PHONE_LOCK_ITEM] : [])];
  const blocks = render(PHONE_INTRO + items.map(([, line]) => `- [ ] ${line}\n`).join('') + PHONE_OUTRO);
  const todos = blocks.filter((n) => n.content?.[0]?.type === 'todoItem').map((n) => String(n.attrs?.id));
  const map = Object.fromEntries(items.map(([key], i) => [key, todos[i]]));
  ctx.docs.save(gs, 'page', makeDoc(blocks));
  ctx.db.setMeta('gettingStarted', { pageId: gs, items: map });
  kvWrite(ctx, 'ui.gettingStarted', 'tour', { pageId: gs, items: map });
  return [gs, ...ids.values()];
}
