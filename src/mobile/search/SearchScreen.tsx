/**
 * Search: take me there by name. Before typing, what was open last. While typing: the best match, then pages, records,
 * events and places, three of each. Nothing found offers to write it down.
 */
import { ArrowRight, CalendarDays, Database, ListChecks, Plus, Search, Settings2, X } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, latestRequest } from '@/backend';
import type { PageMeta, SearchHit } from '@/backend/types';
import { dayOfStart, eventIdOfHit } from '@/features/calendar/focus';
import { clockText } from '@/features/calendar/clock';
import { formatDayLabel, isoDay } from '@/lib/dates';
import { markTried } from '@/stores/checklist';
import { useSearch } from '@/stores/search';
import { useVault } from '@/stores/vault';
import { usePrivacy } from '@/stores/privacy';
import { appIndexOf, useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { dismissKeyboard, Empty, haptic, MoreRow, openCapture, PhoneButton, Row, Screen, Section } from '../kit';
import { appIcon, Glyph, PageGlyph } from '../browse/glyphs';
import { newDocument } from '../browse/create';
import { nameOf, routeOf } from '../browse/pages';
import { openEventOn } from '../calendar/openEvent';
import { findTransactions } from '../money/find';
import { useScreen } from '../nav/screenContext';
import { usePhoneNav } from '../nav/store';
import { findEvents, findPages, findRecords, lacks } from './find';
import { findPlaces, phonePlaces, type PhonePlace } from './places';
import './search.css';

const RECENTS = 7;
/** Rows of a kind before "n more". */
const EACH = 3;
/** Typing asks the index this long after the last key. */
const REST_MS = 70;

const go = usePhoneNav.getState;

interface Result {
  key: string;
  match: number;
  title: string;
  icon: ReactNode;
  meta?: string;
  detail?: string;
  open(): void;
}
type Kind = 'Pages' | 'Records' | 'Events' | 'Places';

export default function SearchScreen({ q: asked }: { q?: string }) {
  const { root } = useScreen();
  const [q, setQ] = useState(asked ?? '');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (asked !== undefined) setQ(asked);
  }, [asked]);
  const query = q.trim();
  // "Find anything" on the Getting Started page.
  useEffect(() => {
    if (query) markTried('open_palette');
  }, [query]);
  return (
    <Screen title="Search">
      <div className="ph-search-field" role="search">
        <Search size={18} strokeWidth={2} aria-hidden />
        <input
          ref={field}
          type="search"
          value={q}
          autoFocus={!root}
          placeholder="A page, a payment, a setting"
          aria-label="Search everything"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
            e.preventDefault();
            e.currentTarget.blur();
          }}
        />
        {q ? (
          <button
            type="button"
            aria-label="Clear the field"
            onClick={() => {
              setQ('');
              field.current?.focus();
            }}
          >
            <X size={18} strokeWidth={1.75} aria-hidden />
          </button>
        ) : null}
      </div>
      {query ? <Results q={query} /> : <Recents />}
    </Screen>
  );
}

function Recents() {
  const recents = useWorkspace((s) => s.recents);
  const byId = useTree((s) => s.byId);
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const apps = useMemo(() => appIndexOf(lifeapps), [lifeapps]);
  // The list holds while it is open: opening a page would move its row under the next press.
  const [first] = useState(() => recents);
  const pages = (first.length ? first : recents).map((id) => byId.get(id)).filter((p): p is PageMeta => !!p && !p.deletedAt).slice(0, RECENTS);
  if (!pages.length) return <Empty title="Find anything by name" body="Pages, tasks, payments, events and every setting." />;
  return (
    <Section title="Recent">
      {pages.map((p) => (
        <Row key={p.id} leading={<PageGlyph page={p} />} title={nameOf(p)} onPress={() => go().open(routeOf(p, apps))} />
      ))}
    </Section>
  );
}

/** The backend's hits for what is typed; the last answer stays until the next one is there. */
function useHits(q: string): { hits: SearchHit[]; for: string | null; failed: boolean } {
  const [state, set] = useState<{ hits: SearchHit[]; for: string | null; failed: boolean }>({ hits: [], for: null, failed: false });
  const latest = useMemo(() => latestRequest(), []);
  // The index is built after the first screen has settled: ask again when it is there.
  const ready = useSearch((s) => s.indexReady);
  useEffect(() => {
    const t = setTimeout(() => {
      const reqId = latest.next();
      api.search.query({ q, workspaceId: useWorkspace.getState().workspace?.id, limit: 60, reqId }).then(
        (r) => latest.isLatest(r.reqId) && set({ hits: r.hits, for: q, failed: false }),
        () => latest.isLatest(reqId) && set({ hits: [], for: q, failed: true }),
      );
    }, REST_MS);
    return () => clearTimeout(t);
  }, [q, latest, ready]);
  return state;
}

function Results({ q }: { q: string }) {
  const typed = useDeferredValue(q);
  const found = useHits(typed);
  const byId = useTree((s) => s.byId);
  const lifeapps = useWorkspace((s) => s.lifeapps);
  const recentAt = useWorkspace((s) => s.recentAt);
  const encrypted = useVault((s) => !!s.status?.encrypted);
  const hidden = usePrivacy((s) => s.hidden);
  const [open, setOpen] = useState<{ q: string; kinds: Kind[] }>({ q, kinds: [] });
  const apps = useMemo(() => appIndexOf(lifeapps), [lifeapps]);
  const places = useMemo(() => phonePlaces({ apps: lifeapps, encrypted, hidden }), [lifeapps, encrypted, hidden]);

  const groups = useMemo(() => {
    const today = isoDay();
    const pages = findPages(typed, byId.values(), found.hits, recentAt).map(
      (p): Result => ({
        key: `p:${p.id}`,
        match: p.match,
        title: nameOf(p.meta),
        icon: <PageGlyph page={p.meta} />,
        meta: [p.missing, p.line].filter(Boolean).join(' · ') || undefined,
        // Two pages can share a name; the page around them tells them apart.
        detail: p.meta.parentId ? nameOf(byId.get(p.meta.parentId)) : undefined,
        open: () => {
          const r = routeOf(p.meta, apps);
          go().open(p.blockId && r.t === 'page' ? { ...r, blockId: p.blockId } : r);
        },
      }),
    );
    const records = findRecords(typed, found.hits).map(
      (r): Result => ({
        key: `r:${r.id}`,
        match: r.match,
        title: r.title,
        icon: <Glyph icon={r.where === 'Tasks' ? ListChecks : r.where === 'Transactions' ? appIcon('money-hq') : Database} />,
        meta: r.missing,
        detail: r.count > 1 ? `${r.count} in ${r.where}` : r.where,
        open: () => (r.count > 1 && r.where === 'Transactions' ? findTransactions(r.title) : go().open({ t: 'row', id: r.id })),
      }),
    );
    const events = findEvents(typed, found.hits, today).map(({ hit, match }): Result => {
      const start = hit.start as string;
      const day = dayOfStart(start);
      const id = eventIdOfHit(hit.id);
      return {
        key: `e:${hit.id}`,
        match,
        title: hit.title || 'Untitled event',
        meta: lacks(hit),
        icon: <Glyph icon={CalendarDays} />,
        detail: `${formatDayLabel(day)}${start.length > 10 ? `, ${clockText(start)}` : ''}`,
        open: () => (id ? void openEventOn(day, id) : go().open({ t: 'calendar' })),
      };
    });
    const named = findPlaces(typed, places).map(
      ({ place, match }): Result => ({ key: `x:${place.id}`, match, title: place.title, icon: <Glyph icon={iconOf(place)} />, detail: place.where, open: place.open }),
    );
    return { Pages: pages, Records: records, Events: events, Places: named } satisfies Record<Kind, Result[]>;
  }, [typed, byId, found.hits, recentAt, apps, places]);

  const kinds = Object.keys(groups) as Kind[];
  const all = kinds.flatMap((k) => groups[k]);
  // The first of the best ones: on a tie the person's own things come before the app's places.
  const best = all.reduce<Result | null>((a, r) => (r.match >= 0.75 && (!a || r.match > a.match + 0.001) ? r : a), null);
  const more = open.q === q ? open.kinds : [];

  if (!all.length) {
    // Still asking: nothing is said until the answer is in.
    if (found.for !== typed) return null;
    return <Nothing q={q} failed={found.failed} />;
  }
  return (
    <>
      {best ? (
        <div className="ph-search-best">
          <Line r={best} current />
        </div>
      ) : null}
      {kinds.map((k) => {
        const list = groups[k].filter((r) => r !== best);
        if (!list.length) return null;
        // Never "1 more": that one takes no more room than the words.
        const shown = more.includes(k) || list.length <= EACH + 1 ? list.slice(0, 40) : list.slice(0, EACH);
        return (
          <Section key={k} title={k}>
            {shown.map((r) => (
              <Line key={r.key} r={r} />
            ))}
            {shown.length < Math.min(list.length, 40) ? <MoreRow onPress={() => setOpen({ q, kinds: [...more, k] })}>{list.length - shown.length} more</MoreRow> : null}
          </Section>
        );
      })}
    </>
  );
}

function Line({ r, current }: { r: Result; current?: boolean }) {
  return (
    <Row
      current={current}
      leading={r.icon}
      title={r.title}
      meta={r.meta}
      detail={r.detail}
      onPress={() => {
        dismissKeyboard();
        r.open();
      }}
    />
  );
}

const iconOf = (p: PhonePlace) => {
  if (p.kind === 'setting' || p.where === 'Settings' || p.id === 'settings') return Settings2;
  if (p.kind === 'action') return p.title.startsWith('New ') ? Plus : ArrowRight;
  return ArrowRight;
};

function Nothing({ q, failed }: { q: string; failed: boolean }) {
  return (
    <div className="ph-search-none">
      <p>{failed ? 'Search didn’t answer' : `Nothing called “${q}”`}</p>
      <div>
        <PhoneButton
          variant="quiet"
          onPress={() => {
            haptic('press');
            openCapture('todo', q);
          }}
        >
          Add it as a task
        </PhoneButton>
        <PhoneButton variant="quiet" onPress={() => void newDocument(q)}>
          Start a document
        </PhoneButton>
      </div>
    </div>
  );
}
