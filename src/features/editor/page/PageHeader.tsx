/**
 * Page header (§6.1, calm plan C9): the page's icon (a glyph, or its picture; legacy emoji icons render through the emoji
 * map, unmapped ones show nothing), "Add icon" and "Add cover" on hover or focus, and the title with an "Untitled"
 * placeholder. Everything else about the page is in its "…" menu. Icons are picked from the curated Lucide set.
 */
import { AlertCircle, CloudOff, ImagePlus, Loader2, Lock, Shapes } from 'lucide-react';
import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Cover as CoverT, PageMeta } from '@/backend/types';
import { BarSlot } from '@/features/shell/barSlot';
import { PageIcon } from '@/features/shell/PageIcon';
import { cn } from '@/lib/cn';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { glyphName, PageGlyph } from '@/ui/icons/Icon';
import { IconPicker } from '@/ui/IconPicker';
import { vt, vtStyle } from '@/ui/motion/viewTransition';
import type { SaverSnapshot } from '../useDocSave';
import { pickFiles, uploadBlob } from '../lib/assets';
import { Cover } from './Cover';

export interface PageHeaderProps {
  meta: PageMeta;
  readOnly: boolean;
  status: SaverSnapshot | null;
  onTitle: (title: string) => void;
  onTitleExit: (where: 'start' | 'end') => void;
  /** Removing the icon (null). Picking one writes `{ t: 'lucide' }` through the tree store. */
  onIcon: (emoji: string | null) => void;
  onCover: (c: CoverT | null) => void;
  /** Set for a page that is locked, and only locked: lets the person edit it again. */
  onUnlock?: () => void;
  /** Choose between two versions of the page (the save indicator says it changed somewhere else). */
  onConflict: () => void;
  titleRef?: React.RefObject<HTMLTextAreaElement | null>;
}

/** Speaks up only when something needs saying: saved work is what "Edited just now" in the top bar already says. */
function SaveIndicator({ status, onConflict }: { status: SaverSnapshot | null; onConflict: () => void }) {
  const [slow, setSlow] = useState(false);
  const saving = status?.state === 'saving';
  useEffect(() => {
    if (!saving) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 700);
    return () => clearTimeout(t);
  }, [saving]);
  if (!status) return null;
  const s = status.state;
  let content: React.ReactNode = null;
  if (s === 'saving' && slow) content = (
    <>
      <Loader2 size={12} className="emp-spin" /> Saving…
    </>
  );
  else if (s === 'offline') content = (
    <>
      <CloudOff size={12} /> Saved on this device
    </>
  );
  else if (s === 'error') content = (
    <>
      <AlertCircle size={12} /> {status.error ?? 'Not saved yet'}
    </>
  );
  else if (s === 'conflict') content = (
    <>
      <AlertCircle size={12} />
      <button type="button" className="emp-save-ind-ask" onClick={onConflict}>
        Changed somewhere else. Choose a version
      </button>
    </>
  );
  return (
    <span className={cn('emp-save-ind', (s === 'error' || s === 'conflict') && 'is-error')} data-visible={content ? '' : undefined} aria-live="polite">
      {content}
    </span>
  );
}

export function PageHeader({ meta, readOnly, status, onTitle, onTitleExit, onIcon, onCover, onUnlock, onConflict, titleRef }: PageHeaderProps) {
  const [title, setTitle] = useState(meta.title);
  const localRef = useRef<HTMLTextAreaElement>(null);
  const ref = titleRef ?? localRef;
  const editingRef = useRef(false);
  const [iconOpen, setIconOpen] = useState(false);
  const main = !!useContext(BarSlot);

  useEffect(() => {
    if (!editingRef.current) setTitle(meta.title);
  }, [meta.title]);

  const resize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${el.scrollHeight}px`;
  };
  useLayoutEffect(resize, [title, meta.flags.font, meta.flags.fullWidth]);
  useEffect(() => {
    // Next frame: resizing the title inside the callback would re-trigger the observer ("ResizeObserver loop").
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(resize);
    });
    if (ref.current) ro.observe(ref.current.parentElement ?? ref.current);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const icon = meta.icon;
  const glyph = glyphName(icon);
  const showIcon = icon?.t === 'asset' || !!glyph;
  const pickIcon = (name: string) => void useTree.getState().updateMeta(meta.id, { icon: { t: 'lucide', v: name } });
  // v3: covers are images only. Stored gradient covers (v2) are not drawn — a flat slab reads as a missing image.
  const cover = meta.cover?.t === 'asset' ? meta.cover : null;
  const hasCover = !!cover;
  const addCover = async () => {
    const [f] = await pickFiles('image/png,image/jpeg,image/webp,image/gif,image/avif');
    if (!f) return;
    try {
      const a = await uploadBlob(meta.workspaceId, f, f.name);
      onCover({ t: 'asset', assetId: a.id, posY: 0.5 });
    } catch (e) {
      notify.fromError(e, "Couldn’t upload that image");
    }
  };
  return (
    <>
      {cover ? <Cover cover={cover} workspaceId={meta.workspaceId} readOnly={readOnly} onChange={onCover} /> : null}
      <div className="emp-page-head" data-has-cover={hasCover ? '' : undefined} data-has-icon={showIcon ? '' : undefined}>
        {showIcon ? (
          <IconPicker open={iconOpen} onOpenChange={(o) => !readOnly && setIconOpen(o)} value={glyph} onSelect={pickIcon} onRemove={() => onIcon(null)}>
            <button type="button" className="emp-page-icon" data-glyph={glyph ? '' : undefined} aria-label="Change icon" disabled={readOnly} style={vtStyle(vt.pageIcon(meta.id))}>
              {icon?.t === 'asset' ? <PageIcon icon={icon} size={78} /> : <PageGlyph icon={icon} context="header" />}
            </button>
          </IconPicker>
        ) : null}
        {!readOnly ? (
          <div className="emp-page-controls">
            {showIcon ? null : (
              <IconPicker onSelect={pickIcon}>
                <button type="button" className="emp-page-ctl" data-add-icon="">
                  <Shapes size={14} /> Add icon
                </button>
              </IconPicker>
            )}
            {!hasCover ? (
              <button type="button" className="emp-page-ctl" data-add-cover="" onClick={() => void addCover()}>
                <ImagePlus size={14} /> Add cover
              </button>
            ) : null}
            <span className="flex-1" />
            <SaveIndicator status={status} onConflict={onConflict} />
          </div>
        ) : (
          <div className="emp-page-controls is-readonly">
            {meta.flags.locked ? (
              <span className="emp-page-ctl is-static">
                <Lock size={14} aria-hidden /> Locked
              </span>
            ) : null}
            {onUnlock ? (
              <button type="button" className="emp-page-ctl" onClick={onUnlock}>
                Unlock
              </button>
            ) : null}
            <span className="flex-1" />
            <SaveIndicator status={status} onConflict={onConflict} />
          </div>
        )}
        {main ? <h1 className="sr-only">{title || 'Untitled'}</h1> : null}
        <textarea
          ref={ref}
          className="emp-title"
          style={vtStyle(vt.pageTitle(meta.id))}
          rows={1}
          value={title}
          placeholder="Untitled"
          readOnly={readOnly}
          spellCheck
          aria-label="Page title"
          maxLength={1024}
          onFocus={() => (editingRef.current = true)}
          onBlur={() => {
            editingRef.current = false;
            if (title !== meta.title) onTitle(title);
          }}
          onChange={(e) => {
            const v = e.target.value.replace(/\n/g, ' ');
            setTitle(v);
            onTitle(v);
          }}
          onKeyDown={(e) => {
            const el = e.currentTarget;
            if (e.key === 'Enter') {
              e.preventDefault();
              onTitleExit('start');
            } else if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && el.selectionStart === el.value.length && el.selectionEnd === el.value.length) {
              if (e.key === 'ArrowDown' || el.value.length === el.selectionStart) {
                e.preventDefault();
                onTitleExit('start');
              }
            }
          }}
        />
      </div>
    </>
  );
}
