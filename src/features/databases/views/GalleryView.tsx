/**
 * Gallery view (§8.3): responsive card grid with cover images (files property, first image, or page content), S/M/L, fit.
 * Drawn by rows of cards, only those on screen, so a gallery is as long as its database. Inside a document it has no
 * scroller of its own: it shows its first cards and points to the full page for the rest.
 */
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowUpRight, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Property, RowDTO } from '@/backend/types';
import { navigate } from '@/app/router';
import { cn } from '@/lib/cn';
import { formatInteger } from '@/lib/format';
import { Skeleton } from '@/ui/Skeleton';
import { useDbView } from '../context';
import { rowTitle } from '../engine/values';
import { useController } from '../ViewController';
import { Card } from './Card';
import { EmptyRows } from './EmptyRows';
import { RowContextMenu, RowMoreButton } from './RowMenu';

const MIN: Record<string, number> = { s: 168, m: 232, l: 312 };
const MIN_INLINE: Record<string, number> = { s: 132, m: 172, l: 240 };
const GAP = 16;
/** Cards an inline gallery shows at most. */
const INLINE_MAX = 200;

export function GalleryView() {
  const { databaseId, schema, view, controller, propsById, openRow, newRow, readOnly, inline } = useDbView();
  const snap = useController(controller);
  const scrollRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const titleProp = propsById.get(schema.database.primaryPropId)!;
  const props = useMemo(() => view.visibleProps.map((id) => propsById.get(id)).filter((p): p is Property => !!p && p.id !== titleProp.id), [view.visibleProps, propsById, titleProp.id]);
  const card = view.card ?? { preview: 'cover' as const, size: 'm' as const, fit: false };
  const min = (inline ? MIN_INLINE : MIN)[card.size];

  const empty = snap.ready && snap.total === 0;
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    setWidth(el.clientWidth);
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setWidth(el.clientWidth));
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [empty]);
  const cols = Math.max(1, Math.floor((width + GAP) / (min + GAP)));
  const total = snap.ready ? snap.total : 8;
  const cells = total + (readOnly ? 0 : 1); // the last one adds a card
  const lines = Math.ceil(cells / cols);
  const cardWidth = (width - GAP * (cols - 1)) / cols;
  const virtualizer = useVirtualizer({
    count: inline || !width ? 0 : lines,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => Math.round(cardWidth * (card.size === 's' ? 1 : 0.75)) + 84 + GAP,
    overscan: 2,
  });
  // Another card size or window width: the heights measured so far are of other rows.
  useEffect(() => virtualizer.measure(), [virtualizer, cols, card.size, card.preview, card.fit]);
  const items = virtualizer.getVirtualItems();
  const shownInline = Math.min(total, INLINE_MAX);
  const first = inline ? 0 : (items[0]?.index ?? 0) * cols;
  const last = inline ? shownInline - 1 : Math.min(total - 1, ((items[items.length - 1]?.index ?? 0) + 1) * cols - 1);
  useEffect(() => {
    if (snap.ready && last >= first) void controller.ensureRange(first, last);
  }, [controller, first, last, snap.ready]);

  const cell = (row: RowDTO | undefined, i: number) =>
    row ? (
      <div key={row.id} data-row={row.id}>
        <Card
          row={row}
          titleProp={titleProp}
          props={props}
          allProps={schema.properties}
          card={card}
          variant="gallery"
          onOpen={() => openRow(row.id)}
          onToggle={readOnly ? undefined : (values) => void controller.updateCells(row.id, values)}
          menu={readOnly ? undefined : <RowMoreButton title={rowTitle(row, titleProp.id)} />}
        />
      </div>
    ) : (
      <div key={'sk' + i} className="edb-card is-gallery is-skeleton">
        <div className="edb-card-preview">
          <Skeleton height="100%" radius={0} />
        </div>
        <div className="edb-card-body">
          <Skeleton width="70%" height={10} />
        </div>
      </div>
    );
  const add = readOnly ? null : (
    <button key="new" type="button" className="edb-card is-gallery edb-card-new" onClick={() => void newRow(undefined, { open: true })}>
      <Plus size={18} aria-hidden />
      <span>New</span>
    </button>
  );
  const line = (from: number) => Array.from({ length: cols }, (_, k) => from + k).map((i) => (i < total ? cell(controller.rowAt(i), i) : i === total ? add : null));

  // An empty gallery shows the kit empty state centred in the view, as the other views do (VIS-07), not a lone "New" card.
  return (
    <RowContextMenu>
      <div ref={scrollRef} className={cn('edb-gallery-wrap', inline && 'is-inline')}>
        {empty ? (
          <EmptyRows filtered={!!view.filter || controller.hasSearch()} what="cards" />
        ) : inline ? (
          <div ref={bodyRef}>
            <div className="edb-gallery" style={{ ['--cols' as string]: cols }}>
              {Array.from({ length: shownInline }, (_, i) => cell(controller.rowAt(i), i))}
              {add}
            </div>
            {total > shownInline ? (
              <button type="button" className="edb-tnew" onClick={() => navigate({ t: 'db', id: databaseId, viewId: view.id })}>
                <ArrowUpRight size={14} aria-hidden /> Open as full page to see all {formatInteger(total)} cards
              </button>
            ) : null}
          </div>
        ) : (
          <div ref={bodyRef} style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
            {items.map((it) => (
              <div
                key={it.key}
                ref={virtualizer.measureElement}
                data-index={it.index}
                className="edb-gallery is-virtual"
                style={{ ['--cols' as string]: cols, ['--y' as string]: `${it.start}px`, ['--gap' as string]: `${GAP}px` }}
              >
                {line(it.index * cols)}
              </div>
            ))}
          </div>
        )}
      </div>
    </RowContextMenu>
  );
}
