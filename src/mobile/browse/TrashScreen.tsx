/**
 * Trash: what was deleted, when, and Restore. A document opens to be read; its own screen offers Restore too. Deleting
 * forever stays on the Mac.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage, latestRequest, listen } from '@/backend';
import type { Id, PageMeta } from '@/backend/types';
import { formatRelative } from '@/lib/dates';
import { useSettings } from '@/stores/settings';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { actionSheet, Empty, Row, RowsLoading, Screen, Section, VirtualList } from '../kit';
import { usePhoneNav } from '../nav/store';
import { PageGlyph } from './glyphs';
import { nameOf } from './pages';
import './browse.css';

/** Deleting ten pages is one change, not ten. */
const SETTLE_MS = 150;
const WINDOW_FROM = 60;
const keyOf = (p: PageMeta) => p.id;

/** "30 days", "1 year" */
export const keptFor = (days: number): string => (days % 365 === 0 ? `${days / 365} ${days === 365 ? 'year' : 'years'}` : `${days} ${days === 1 ? 'day' : 'days'}`);

/** Documents can be read where they are; anything else is restored first. */
const readable = (p: PageMeta) => p.kind === 'doc' && !p.flags.project && !p.appInstanceId;

export default function TrashScreen() {
  const wsId = useWorkspace((s) => s.workspace?.id);
  const days = useSettings((s) => s.vault?.trashRetentionDays ?? 30);
  const [items, setItems] = useState<PageMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useMemo(() => latestRequest(), []);

  const load = useCallback(() => {
    if (!wsId) return;
    const req = latest.next();
    api.trash.list({ workspaceId: wsId }).then(
      (r) => {
        if (!latest.isLatest(req)) return;
        setItems(r);
        setError(null);
      },
      (e) => latest.isLatest(req) && setError(errorMessage(e)),
    );
  }, [latest, wsId]);
  useEffect(load, [load]);

  // Deleted or restored somewhere else (the page itself, an Undo) while this list is open or under another screen.
  const listed = useRef<Set<Id>>(new Set());
  listed.current = new Set(items?.map(keyOf));
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = listen('tree:changed', (e) => {
      if (e.workspaceId !== wsId) return;
      if (!e.removed.length && !e.upserted.some((m) => m.deletedAt || listed.current.has(m.id))) return;
      clearTimeout(t);
      t = setTimeout(load, SETTLE_MS);
    });
    return () => {
      off();
      clearTimeout(t);
    };
  }, [wsId, load]);

  const restore = useCallback(
    async (p: PageMeta) => {
      setItems((cur) => cur?.filter((x) => x.id !== p.id) ?? null);
      try {
        const back = await api.page.restore({ ids: [p.id] });
        useTree.getState().upsert(back);
        notify.success(`Restored “${nameOf(p)}”`, { action: { label: 'Open', onClick: () => usePhoneNav.getState().open({ t: 'page', id: p.id }) } });
      } catch (e) {
        notify.fromError(e, 'Couldn’t restore the page');
        load();
      }
    },
    [load],
  );

  const row = useCallback(
    (p: PageMeta) => {
      const name = nameOf(p);
      return (
        <Row
          leading={<PageGlyph page={p} />}
          title={name}
          meta={`Deleted ${formatRelative(p.deletedAt ?? p.updatedAt)}`}
          onPress={() =>
            readable(p)
              ? usePhoneNav.getState().push({ t: 'page', id: p.id })
              : actionSheet({ title: name, message: 'Restore it to open it.', actions: [{ label: 'Restore', onPress: () => void restore(p) }] })
          }
          trailing={
            <button type="button" className="ph-browse-key" aria-label={`Restore ${name}`} onClick={() => void restore(p)}>
              Restore
            </button>
          }
        />
      );
    },
    [restore],
  );

  const foot = <p className="ph-browse-foot">Kept for {keptFor(days)}. Delete forever on your Mac.</p>;

  return (
    <Screen title="Trash" large busy={!items && !error}>
      {error && !items ? (
        <Empty title="Trash didn’t load" body={error} action={{ label: 'Try again', onPress: load }} />
      ) : !items ? (
        <RowsLoading />
      ) : !items.length ? (
        <Empty title="Trash is empty" body={`Pages you delete stay here for ${keptFor(days)}, so you can restore them.`} />
      ) : items.length >= WINDOW_FROM ? (
        <VirtualList count={items.length} at={(i) => items[i]} keyOf={keyOf} rowHeight={62} render={row} header={foot} />
      ) : (
        <>
          <Section>
            {items.map((p) => (
              <div key={p.id}>{row(p)}</div>
            ))}
          </Section>
          {foot}
        </>
      )}
    </Screen>
  );
}
