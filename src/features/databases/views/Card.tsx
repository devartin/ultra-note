/**
 * Row card shared by Board and Gallery (§5.10 board card: radius 10, padding 10, gap 6): optional preview
 * (cover image from a files property, the row's first image, or a snippet of its page content), icon + title and
 * the view's visible properties as compact chips. Sizes S/M/L.
 * VIS-10: a card gets the round task check before its title only when the database says what "done" means: a
 * task's Done flag (role task.done), its Status (role task.status, complete group) or a visible checkbox named Done
 * or Completed. Ticking it completes the task, as on Home. Every other checkbox is a plain value that shows only when
 * ticked, with its name; values that are not self-describing (numbers, dates, text) carry a small tertiary property
 * name, so "1250" reads "Budget 1250".
 */
import { Check, FileText } from 'lucide-react';
import { memo, useEffect, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { api } from '@/backend';
import type { CardSettings, CellValue, Id, Property, RowDTO } from '@/backend/types';
import { cn } from '@/lib/cn';
import { Checkbox } from '@/ui/Checkbox';
import { cellFor } from '../engine/filter';
import { isEmptyCell, plainText } from '../engine/values';
import { AssetThumb, CellView, RowIcon } from '../properties/CellView';
import { doneCells, doneTarget, isDone } from './doneCheck';

const contentCache = new Map<Id, { rev: number; lines: { kind: string; text: string }[]; image?: Id }>();

// Card previews for every card on screen are fetched together (`db_rows_preview`), not one `db_row_get` per card.
type Preview = { lines: { kind: string; text: string }[]; imageId?: Id } | null;
let queued = new Map<Id, ((p: Preview) => void)[]>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function flushPreviews() {
  flushTimer = null;
  const batch = queued;
  queued = new Map();
  const ids = [...batch.keys()];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    api.db
      .rowsPreview({ ids: chunk })
      .then((res) => {
        for (const id of chunk) for (const done of batch.get(id) ?? []) done(res[id] ?? null);
      })
      .catch(() => {
        for (const id of chunk) for (const done of batch.get(id) ?? []) done(null);
      });
  }
}

function loadPreview(id: Id): Promise<Preview> {
  return new Promise((resolve) => {
    const list = queued.get(id) ?? [];
    list.push(resolve);
    queued.set(id, list);
    if (!flushTimer) flushTimer = setTimeout(flushPreviews, 16);
  });
}

function useContent(row: RowDTO, enabled: boolean) {
  const [v, setV] = useState(() => contentCache.get(row.id));
  useEffect(() => {
    if (!enabled || !row.hasBody) return;
    const hit = contentCache.get(row.id);
    if (hit && hit.rev === row.updatedAt) return setV(hit);
    let live = true;
    void loadPreview(row.id).then((p) => {
      const entry = { rev: row.updatedAt, lines: p?.lines ?? [], image: p?.imageId };
      contentCache.set(row.id, entry);
      if (live) setV(entry);
    });
    return () => {
      live = false;
    };
  }, [row.id, row.updatedAt, row.hasBody, enabled]);
  return v;
}

function firstImage(row: RowDTO, props: Property[], onlyProp?: Id): Id | undefined {
  for (const p of props) {
    if (p.type !== 'files' || (onlyProp && p.id !== onlyProp)) continue;
    const c = row.values[p.id];
    if (c?.t === 'files') {
      const f = c.v.find((x) => /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(x.name)) ?? c.v[0];
      if (f) return f.assetId;
    }
  }
  return undefined;
}

export interface CardProps {
  row: RowDTO;
  titleProp: Property;
  props: Property[];
  allProps: Property[];
  card: CardSettings;
  variant: 'board' | 'gallery';
  onOpen?: () => void;
  className?: string;
  style?: CSSProperties;
  ref?: Ref<HTMLDivElement>;
  children?: ReactNode;
  dragging?: boolean;
  onPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
  editTitle?: boolean;
  onTitle?: (t: string) => void;
  /** Complete or reopen the card's task in place (the cells to write); without it the check only shows the value. */
  onToggle?: (values: Record<Id, CellValue>) => void;
}

/** Chips whose value describes itself (a tag, a rating, an id); every other value is shown with its property name. */
const SELF_DESCRIBING = new Set(['select', 'status', 'multi_select', 'rating', 'unique_id', 'ticker', 'files', 'checkbox']);

function CardImpl({ row, titleProp, props, allProps, card, variant, onOpen, className, style, ref, dragging, onPointerDown, editTitle, onTitle, onToggle }: CardProps) {
  const preview = card.preview;
  const fileProp = preview !== 'none' && preview !== 'cover' && preview !== 'content' ? preview : undefined;
  const wantContent = preview === 'content' || preview === 'cover';
  const content = useContent(row, wantContent);
  const image = fileProp ? firstImage(row, allProps, fileProp) : preview === 'cover' ? (firstImage(row, allProps) ?? content?.image) : preview === 'content' ? content?.image : undefined;
  const titleCell = row.values[titleProp.id];
  const title = titleCell?.t === 'text' ? plainText(titleCell.v) : '';
  // Inline chips (tags, status, ratings) flow together first; full-width lines (dates, text, numbers) follow.
  const INLINE = new Set(['select', 'status', 'multi_select', 'checkbox', 'rating', 'unique_id', 'ticker', 'files']);
  const done = doneTarget(allProps, props);
  const checked = !!done && isDone(row, done);
  const chips = props
    .filter((p) => p.id !== titleProp.id && p.id !== done?.flag?.id)
    .map((p) => ({ p, c: cellFor(row, p.type === 'created_time' ? '$created' : p.type === 'updated_time' ? '$updated' : p.id) }))
    // empty values and unticked checkboxes say nothing on a card
    .filter(({ p, c }) => !isEmptyCell(c) && (p.type !== 'checkbox' || (c?.t === 'check' && c.v === true)))
    .sort((a, b) => Number(!INLINE.has(a.p.type)) - Number(!INLINE.has(b.p.type)));
  const showPreview = preview !== 'none' && (image || (preview === 'content' && content?.lines.length) || variant === 'gallery');
  const [draft, setDraft] = useState(title);
  return (
    // The card is a plain container, so its task check is not a control nested inside a button: a click anywhere on it
    // opens the row (the check stops its own clicks), and keyboards and screen readers get a separate, invisible "open"
    // button whose activation bubbles to the same handler. The card draws that button's focus ring.
    <div
      ref={ref}
      className={cn('edb-card', `is-${variant}`, `size-${card.size}`, dragging && 'is-placeholder', className)}
      style={style}
      onClick={onOpen}
      onPointerDown={onPointerDown}
    >
      {onOpen ? <button type="button" className="edb-card-open" aria-label={title || 'Untitled'} /> : null}
      {showPreview ? (
        <div className={cn('edb-card-preview', card.fit && 'is-fit', !image && 'is-text')}>
          {image ? (
            <AssetThumb id={image} fit={card.fit} className="edb-card-img" />
          ) : content?.lines.length ? (
            <div className="edb-card-doc">
              {content.lines.map((l, i) => (
                <div key={i} className={cn('edb-doc-line', `is-${l.kind}`)}>
                  {l.kind === 'todo' || l.kind === 'done' ? <span className="edb-doc-box" data-done={l.kind === 'done' ? '' : undefined} /> : l.kind === 'li' ? <span className="edb-doc-dot" /> : null}
                  {l.text}
                </div>
              ))}
            </div>
          ) : (
            <div className="edb-card-blank">
              <FileText size={20} aria-hidden />
            </div>
          )}
        </div>
      ) : null}
      <div className="edb-card-body">
        <div className="edb-card-title">
          {done ? (
            <span className="edb-card-check" onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <Checkbox
                shape="round"
                checked={checked}
                disabled={!onToggle}
                onCheckedChange={(v) => onToggle?.(doneCells(done, v))}
                aria-label={checked ? `Mark “${title || 'Untitled'}” not done` : `Complete “${title || 'Untitled'}”`}
              />
            </span>
          ) : null}
          <RowIcon icon={row.icon} size={15} />
          {editTitle ? (
            <input
              autoFocus
              className="edb-card-title-input"
              value={draft}
              placeholder="Untitled"
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter' || e.key === 'Escape') onTitle?.(draft);
              }}
              onBlur={() => onTitle?.(draft)}
              aria-label="Title"
            />
          ) : (
            <span className={cn('edb-card-title-text', !title && 'is-empty')}>{title || 'Untitled'}</span>
          )}
        </div>
        {chips.length ? (
          <div className="edb-card-props">
            {chips.map(({ p, c }) => (
              <div key={p.id} className="edb-card-prop" data-type={p.type} title={p.name}>
                {p.type === 'checkbox' ? <Check size={12} strokeWidth={2.25} aria-hidden /> : null}
                {!SELF_DESCRIBING.has(p.type) || p.type === 'checkbox' ? <span className="edb-card-prop-name">{p.name}</span> : null}
                {p.type === 'checkbox' ? null : <CellView prop={p} cell={c} variant="card" readOnly />}
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export const Card = memo(CardImpl);
