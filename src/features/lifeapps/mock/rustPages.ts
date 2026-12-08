/**
 * Mock-only: the desktop's page and dashboard templates (crates/emp-store/lifeapps/*.json `templates`) rendered as
 * Rust's build renders them (crates/emp-store/src/lifeapps/build.rs and content.rs `render_blocks`), so the browser
 * preview writes the same text with your answers and a tune-up lists, and writes, exactly the pages the desktop app
 * brings up to date (r4 review: a ritual time changes no page; your identity line is on the dashboard).
 *
 * A page renders to parts: markdown, callouts, checklists, database views and page links (only for what the answers
 * turn on, as Rust's `on`), dashboard tiles (a KPI by its label, a chart by its title when its database is on) and the
 * disclaimer. Rust compares a page's content before and after; the preview compares the parts.
 */
import type { BlockColor, Id, TipTapNode } from '@/backend/types';
import { b } from '@/backend/mock/lib/doc';
import { templates as habitsTemplates } from '../../../../crates/emp-store/lifeapps/habits.json';
import { templates as lifeOsTemplates } from '../../../../crates/emp-store/lifeapps/life-os.json';
import { disclaimer as moneyDisclaimer, templates as moneyTemplates } from '../../../../crates/emp-store/lifeapps/money-hq.json';
import { disclaimer as portfolioDisclaimer, templates as portfolioTemplates } from '../../../../crates/emp-store/lifeapps/portfolio.json';
import { disclaimer as taxDisclaimer, templates as taxTemplates } from '../../../../crates/emp-store/lifeapps/tax-organizer.json';
import { interpolate } from '../engine/expr';
import { md } from './content';
import { lucide } from './env';

interface BlockSpec {
  t: string;
  md?: string;
  icon?: string;
  color?: string;
  db?: string;
  view?: string;
  page?: string;
  items?: string[];
  metric?: string;
  label?: string;
  format?: string;
  title?: string;
}

interface Template {
  key: string;
  kind: string;
  spec: { title?: string; subtitle?: string; tiles?: BlockSpec[]; blocks?: BlockSpec[]; views?: { key: string; name: string }[] };
}

const APPS: Record<string, { templates: Template[]; disclaimer?: string }> = {
  'life-os': { templates: lifeOsTemplates as unknown as Template[] },
  habits: { templates: habitsTemplates as unknown as Template[] },
  'money-hq': { templates: moneyTemplates as unknown as Template[], disclaimer: moneyDisclaimer },
  portfolio: { templates: portfolioTemplates as unknown as Template[], disclaimer: portfolioDisclaimer },
  'tax-organizer': { templates: taxTemplates as unknown as Template[], disclaimer: taxDisclaimer },
};

/** One rendered block of a page, as Rust's `render_blocks` makes it. */
export type PagePart =
  | { t: 'md'; md: string }
  | { t: 'callout'; md: string; icon: string; color: string }
  | { t: 'todo'; text: string }
  | { t: 'database'; db: string; view: string | null }
  | { t: 'pageLink'; page: string }
  | { t: 'kpi'; metric: string; label: string; format: string }
  | { t: 'chart'; title: string; db: string }
  | { t: 'disclaimer'; text: string };

export interface RenderedPage {
  title: string;
  parts: PagePart[];
}

const pageTemplate = (appId: string, key: string): Template | undefined =>
  APPS[appId]?.templates.find((t) => t.key === key && (t.kind === 'page' || t.kind === 'dashboard'));

/** The keys of the app's page and dashboard templates on desktop (none for an app the preview does not port). */
export function pageTemplateKeys(appId: string): string[] {
  return (APPS[appId]?.templates ?? []).filter((t) => t.kind === 'page' || t.kind === 'dashboard').map((t) => t.key);
}

/** Whether the template's text names your answers (`{{answers.…}}`), so setup fills it in from them. */
export function fillsAnswers(appId: string, key: string): boolean {
  const tpl = pageTemplate(appId, key);
  return !!tpl && JSON.stringify(tpl.spec).includes('answers.');
}

/** The currency `fmt_money` writes in: the answers' (`currency.code` or a bare code); `fmtMoney`'s US dollars otherwise. */
function currencyOf(answers: Record<string, unknown>): string | undefined {
  const c = answers.currency;
  if (c && typeof c === 'object' && !Array.isArray(c) && typeof (c as { code?: unknown }).code === 'string') return (c as { code: string }).code;
  return typeof c === 'string' && c ? c : undefined;
}

/**
 * A page or dashboard template rendered with `answers`; `on(key)` says whether the plan for those answers makes a
 * page or database (Rust's `enabled`). Null when the app has no such template on desktop.
 */
export function renderPage(appId: string, key: string, answers: Record<string, unknown>, on: (key: string) => boolean, today?: string): RenderedPage | null {
  const tpl = pageTemplate(appId, key);
  if (!tpl) return null;
  const currency = currencyOf(answers);
  const scope = { answers, ...(currency ? { currency } : {}), ...(today ? { today } : {}) };
  const fill = (s: string) => interpolate(s, scope);
  const spec = tpl.spec;
  // A dashboard is its subtitle (in italics), then its tiles, then its blocks (build.rs).
  const blocks: BlockSpec[] = tpl.kind === 'dashboard' ? [...(spec.subtitle ? [{ t: 'md', md: `*${spec.subtitle}*` }] : []), ...(spec.tiles ?? []), ...(spec.blocks ?? [])] : (spec.blocks ?? []);
  const parts: PagePart[] = [];
  for (const blk of blocks) {
    switch (blk.t) {
      case 'md':
        parts.push({ t: 'md', md: fill(blk.md ?? '') });
        break;
      case 'callout':
        parts.push({ t: 'callout', md: fill(blk.md ?? ''), icon: blk.icon ?? 'lucide:lightbulb', color: blk.color ?? 'gray' });
        break;
      case 'checklist':
        for (const i of blk.items ?? []) parts.push({ t: 'todo', text: fill(i) });
        break;
      case 'database':
        if (blk.db && on(blk.db)) parts.push({ t: 'database', db: blk.db, view: blk.view ?? null });
        break;
      case 'pageLink':
        if (blk.page && on(blk.page)) parts.push({ t: 'pageLink', page: blk.page });
        break;
      case 'kpi':
        if (blk.metric) parts.push({ t: 'kpi', metric: blk.metric, label: fill(blk.label ?? ''), format: blk.format ?? 'number' });
        break;
      case 'chart':
        if (blk.db && on(blk.db)) parts.push({ t: 'chart', title: blk.title ?? '', db: blk.db });
        break;
      case 'disclaimer': {
        const d = APPS[appId]?.disclaimer;
        if (d) parts.push({ t: 'disclaimer', text: d });
        break;
      }
      default:
        break;
    }
  }
  return { title: fill(spec.title ?? key), parts };
}

/** What a tune-up compares: a page's title and content as rendered (Rust's page fingerprint). */
export const pageFingerprint = (p: RenderedPage): string => JSON.stringify(p);

/** The name of a database template's view, by its key (`spec.views`), to find the view the mock made. */
export function viewName(appId: string, dbKey: string, viewKey: string): string | undefined {
  const tpl = APPS[appId]?.templates.find((t) => t.key === dbKey && t.kind === 'database');
  return tpl?.spec.views?.find((v) => v.key === viewKey)?.name;
}

const inlineOf = (s: string): TipTapNode[] => md(s)[0]?.content?.[0]?.content ?? [];

const iconOf = (s: string) => lucide(s.startsWith('lucide:') ? s.slice('lucide:'.length) : 'lightbulb');

/** A block container around one node (the kit has no KPI builder). */
function around(node: TipTapNode): TipTapNode {
  const c = b.divider();
  c.content = [node];
  return c;
}

/**
 * The document of a rendered page, as Rust writes it: page links and database views to what the app made (skipped
 * when it has none), KPI tiles reading the instance's metric, a chart tile as its title.
 */
export function pageBlocks(p: RenderedPage, ids: { instanceId: Id; id: (key: string) => Id | undefined; view: (db: string, view: string) => Id | null }): TipTapNode[] {
  const out: TipTapNode[] = [];
  for (const part of p.parts) {
    switch (part.t) {
      case 'md':
        out.push(...md(part.md));
        break;
      case 'callout':
        out.push(b.callout(inlineOf(part.md), { icon: iconOf(part.icon), tone: part.color as BlockColor }));
        break;
      case 'todo':
        out.push(b.todo(part.text));
        break;
      case 'database': {
        const dbId = ids.id(part.db);
        if (dbId) out.push(b.databaseView(dbId, part.view ? ids.view(part.db, part.view) : null, { linked: true }));
        break;
      }
      case 'pageLink': {
        const pageId = ids.id(part.page);
        if (pageId) out.push(b.pageLink(pageId));
        break;
      }
      case 'kpi':
        out.push(around({ type: 'kpi', attrs: { source: { kind: 'metric', instanceId: ids.instanceId, metric: part.metric }, agg: 'count', label: part.label, format: part.format } }));
        break;
      case 'chart':
        if (part.title) out.push(b.h3(part.title));
        break;
      case 'disclaimer':
        out.push(b.callout(part.text, { icon: lucide('triangle-alert'), tone: 'gray' }));
        break;
    }
  }
  return out;
}
