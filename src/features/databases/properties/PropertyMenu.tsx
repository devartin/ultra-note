/**
 * Column menu (§8): the name with its type beside it, sort by what the values are ("Largest first"), filter, group,
 * hide, a column to the left or right, duplicate, settings (format, description, wrap, total), delete. Also the
 * "Add a property" picker: the nine types most people want, then the rest, found by any name they are known by.
 */
import { AnimatePresence, m } from 'motion/react';
import {
  CalendarDays,
  ArrowDownWideNarrow, ArrowLeft, ArrowUpNarrowWide, ChevronRight, Copy, EyeOff, Group, ListFilter, Settings2, Trash2,
} from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import * as RP from '@radix-ui/react-popover';
import { api, runJob } from '@/backend';
import type { AggFn, DbSchema, Id, Property, PropType, View } from '@/backend/types';
import { cn } from '@/lib/cn';
import { identity } from '@/features/lifeapps/identity';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { useUndo, type UndoCommand } from '@/stores/undo';
import { useWorkspace } from '@/stores/workspace';
import { AlertDialog } from '@/ui/AlertDialog';
import { keepOpenForTopLayer } from '@/ui/layer';
import { Button } from '@/ui/Button';
import { Select } from '@/ui/Select';
import { Switch } from '@/ui/Switch';
import { transitions } from '@/ui/motion/presets';
import { conversionTargets, keepsValues } from '../engine/convert';
import { AGG_LABEL, aggsFor, CREATE_ORDER, defaultConfig, findTypes, FIRST_TYPES, isGroupable, sortWords, TYPE_META } from '../engine/schema';
import { baseCurrency, reloadSchema, useSchemas } from '../store';
import { useToastPressKeepsFocus } from './keepOpen';
import { needsSetup, PropertyConfig, savePropConfig } from './PropertyConfig';
import { isOnCalendar, showOnCalendar } from '../view/viewActions';
import { TypeIcon } from './meta';

function MenuBtn({ icon, children, onClick, destructive, trailing, disabled, describedBy }: { icon?: ReactNode; children: ReactNode; onClick?: () => void; destructive?: boolean; trailing?: ReactNode; disabled?: boolean; describedBy?: string }) {
  return (
    <button type="button" className="emp-menu-item w-full" data-destructive={destructive ? '' : undefined} data-disabled={disabled ? '' : undefined} disabled={disabled} aria-describedby={describedBy} onClick={onClick}>
      {icon ? <span className="emp-menu-icon">{icon}</span> : null}
      <span className="emp-menu-label text-left">{children}</span>
      {trailing ? <span className="emp-menu-trail">{trailing}</span> : null}
    </button>
  );
}

export interface PropertyMenuProps {
  schema: DbSchema;
  view: View;
  prop: Property;
  anchor: HTMLElement | DOMRect | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  patchView: (p: Partial<View>) => void;
  openFilter?: (propId: Id) => void;
  startPage?: 'menu' | 'edit';
  readOnly?: boolean;
}

export function PropertyMenu({ schema, view, prop: propIn, anchor, open, onOpenChange, patchView, openFilter, startPage = 'menu', readOnly }: PropertyMenuProps) {
  const prop = schema.properties.find((p) => p.id === propIn.id) ?? propIn;
  const [page, setPage] = useState<'menu' | 'edit' | 'type'>(startPage);
  const [name, setName] = useState(prop.name);
  // The name last sent: closing the menu and the field's blur can both save it.
  const sentName = useRef<string | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useToastPressKeepsFocus(contentRef, open);
  const [confirm, setConfirm] = useState<null | 'delete' | { to: PropType }>(null);
  const [busy, setBusy] = useState(false);
  const dbId = schema.database.id;
  const isTitle = prop.type === 'title';
  useEffect(() => {
    if (open) {
      setPage(startPage);
      setName(prop.name);
      sentName.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, prop.id]);

  const rename = async () => {
    const n = name.trim();
    if (!n || n === prop.name || n === sentName.current) return;
    sentName.current = n;
    useSchemas.getState().patchProp(dbId, prop.id, { name: n });
    try {
      await api.db.propertyUpdate({ id: prop.id, patch: { name: n } });
    } catch (e) {
      useSchemas.getState().patchProp(dbId, prop.id, { name: prop.name });
      setName(prop.name);
      sentName.current = null;
      notify.fromError(e, "Couldn’t rename");
    }
  };
  const sort = (dir: 'asc' | 'desc') => {
    patchView({ sorts: [{ prop: prop.id, dir }, ...view.sorts.filter((s) => s.prop !== prop.id)] });
    onOpenChange(false);
  };
  const hide = () => {
    patchView({ visibleProps: view.visibleProps.filter((id) => id !== prop.id) });
    onOpenChange(false);
  };
  const insert = async (side: 'left' | 'right') => {
    onOpenChange(false);
    try {
      const order = schema.properties;
      const i = order.findIndex((p) => p.id === prop.id);
      const afterId = side === 'right' ? prop.id : order[i - 1]?.id;
      const p = await api.db.propertyCreate({ databaseId: dbId, name: 'Property', type: 'text', ...(afterId ? { afterId } : {}) });
      const vis = [...view.visibleProps];
      const vi = vis.indexOf(prop.id);
      vis.splice(side === 'right' ? vi + 1 : Math.max(0, vi), 0, p.id);
      patchView({ visibleProps: vis });
      await reloadSchema(dbId);
    } catch (e) {
      notify.fromError(e, "Couldn’t add the property");
    }
  };
  const duplicate = async () => {
    onOpenChange(false);
    try {
      const cfg = { ...prop.config };
      if (prop.type === 'relation') cfg.twoWay = false;
      const p = await api.db.propertyCreate({ databaseId: dbId, name: `${prop.name} copy`, type: prop.type, config: cfg, afterId: prop.id });
      const vis = [...view.visibleProps];
      vis.splice(vis.indexOf(prop.id) + 1, 0, p.id);
      patchView({ visibleProps: vis });
      await reloadSchema(dbId);
    } catch (e) {
      notify.fromError(e, "Couldn’t duplicate the property");
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await api.db.propertyDelete({ id: prop.id });
      await reloadSchema(dbId);
      notify.success(`Deleted “${prop.name}”`);
      onOpenChange(false);
    } catch (e) {
      notify.fromError(e, "Couldn’t delete the property");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };
  const convert = async (to: PropType) => {
    setBusy(true);
    // Options and the currency come from the values themselves ("£5" makes a column of pounds), so they are not sent.
    const req =
      to === 'select' || to === 'multi_select' || to === 'status'
        ? { id: prop.id, to }
        : { id: prop.id, to, config: to === 'money' ? { decimals: 2 } : defaultConfig(to) };
    // Converts, and finds the version the store saved just before (the newest pre_bulk one of this database): restoring
    // it puts the old type and every old value back.
    const run = async () => {
      await runJob(api.db.propertyConvert(req));
      await reloadSchema(dbId);
      const versions = await api.version.list({ targetId: dbId, targetKind: 'db_schema' }).catch(() => []);
      return versions.find((v) => v.reason === 'pre_bulk')?.id ?? null;
    };
    try {
      let saved = await run();
      // Earlier cell edits can't be undone across a type change (their values were converted): Ctrl+Z must not
      // silently revert one of them. The change itself can be undone, from its message or with Ctrl+Z.
      useUndo.getState().clear();
      const done = `Changed “${prop.name}” to ${TYPE_META[to].label}`;
      if (saved) {
        const cmd: UndoCommand = {
          label: 'Type change',
          do: async () => {
            saved = await run();
          },
          undo: async () => {
            if (!saved) return;
            await api.version.restore({ id: saved });
            await reloadSchema(dbId);
          },
        };
        useUndo.getState().push(cmd);
        cmd.toastId = notify.undo(done, () => useUndo.getState().undoCommand(cmd).then(() => undefined), { type: 'success' });
        // The message offers Undo only while the change is the latest one: taken back from under a later edit, it would
        // lose that edit, whose own undo then no longer fits the column. ⌘Z undoes them in order.
        const off = useUndo.subscribe((s) => {
          if (s.past[s.past.length - 1] === cmd) return;
          off();
          if (cmd.toastId !== undefined) notify.dismiss(cmd.toastId);
          cmd.toastId = undefined;
        });
      } else notify.success(done);
      setPage('edit');
    } catch (e) {
      notify.fromError(e, "Couldn’t change the type");
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };

  const anchorRef = useMemo(() => {
    if (!anchor) return null;
    const get = () => (anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor);
    return { current: { getBoundingClientRect: get } };
  }, [anchor]);
  const sorted = view.sorts.find((s) => s.prop === prop.id);
  // Only the conversions Rust makes in place (engine/convert.ts, fix round 5): a type with none can't change.
  const targets = conversionTargets(prop.type);
  const types = CREATE_ORDER.filter((t) => targets.includes(t));
  const keeps = (to: PropType) => keepsValues(prop.type, to);
  // An installed app reads this column by its role: with another type, or gone, the app's figures would be wrong while
  // the menu said nothing was lost.
  const appId = useTree((s) => (prop.role ? s.byId.get(dbId)?.appInstanceId : undefined));
  const app = useWorkspace((s) => (appId ? s.lifeapps.find((i) => i.id === appId && !i.detached)?.appId : undefined));
  const appName = app ? identity(app).name : null;
  const fixedTypeNote = useId();
  const keptNote = useId();
  // What happens to the values, said for the change at hand (rating and progress adjust numbers as well as clearing).
  const convertNote = (to: PropType) =>
    keeps(to)
      ? 'Every value is kept, and you can undo the change.'
      : to === 'rating'
        ? 'Numbers are rounded to whole stars. Anything below 1, above 5 or not a number is cleared. You can undo the change.'
        : to === 'progress'
          ? 'Numbers up to 1 are read as fractions (0.5 is 50%) and larger ones as percentages. Anything outside 0–100% or not a number is cleared. You can undo the change.'
          : 'Values that don’t fit the new type are cleared. You can undo the change.';

  return (
    <>
      {/* While a confirmation is open the menu steps aside; its focus-outside dismissal must not unmount the dialog. */}
      {/* Closing saves a typed name: WebKit fires no blur when Escape unmounts the focused field (ed-db#7, DB-16). */}
      <RP.Root
        open={open && !confirm}
        onOpenChange={(o) => {
          if (!o) void rename();
          if (o || !confirm) onOpenChange(o);
        }}
      >
        {anchorRef ? <RP.Anchor virtualRef={anchorRef as never} /> : null}
        <RP.Portal>
          {/* A toast floats over the menu without belonging to it: pressing it leaves the menu open (r5-db-popovers). */}
          <RP.Content ref={contentRef} side="bottom" align="start" sideOffset={4} collisionPadding={8} className="emp-popover emp-pop edb-prop-menu" style={{ zIndex: 70 }} onOpenAutoFocus={(e) => e.preventDefault()} onInteractOutside={keepOpenForTopLayer} onEscapeKeyDown={keepOpenForTopLayer}>
            <AnimatePresence mode="wait" initial={false}>
              {page === 'menu' ? (
                <m.div key="menu" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0, transition: transitions.menuIn }} exit={{ opacity: 0, x: -8, transition: transitions.menuOut }}>
                  <div className="edb-prop-head">
                    <input
                      className="edb-input flex-1"
                      value={name}
                      autoFocus
                      disabled={readOnly}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => setName(e.target.value)}
                      onBlur={() => void rename()}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') {
                          void rename();
                          onOpenChange(false);
                        }
                      }}
                      aria-label="Property name"
                    />
                    {isTitle || readOnly ? null : (
                      <button type="button" className="edb-type-key" disabled={!types.length || !!appName} aria-describedby={types.length && !appName ? undefined : fixedTypeNote} onClick={() => setPage('type')} title={types.length && !appName ? 'Change the type' : undefined} aria-label={`Type: ${TYPE_META[prop.type].label}`}>
                        <TypeIcon type={prop.type} size={14} />
                        <span className="truncate">{TYPE_META[prop.type].label}</span>
                      </button>
                    )}
                  </div>
                  {/* A type with no in-place change says why rather than just greying out (fix round 5). */}
                  {!readOnly && !isTitle && (appName || !types.length) ? (
                    <p id={fixedTypeNote} className="edb-prop-note">
                      {appName ? `${appName} uses this column, so its type can’t change. Add a new property instead.` : 'This type can’t change. Add a new property to use another one.'}
                    </p>
                  ) : null}
                  <MenuBtn icon={<ArrowUpNarrowWide size={16} />} onClick={() => sort('asc')} trailing={sorted?.dir === 'asc' ? '✓' : undefined}>
                    {sortWords(prop, 'asc')}
                  </MenuBtn>
                  <MenuBtn icon={<ArrowDownWideNarrow size={16} />} onClick={() => sort('desc')} trailing={sorted?.dir === 'desc' ? '✓' : undefined}>
                    {sortWords(prop, 'desc')}
                  </MenuBtn>
                  {openFilter ? (
                    <MenuBtn
                      icon={<ListFilter size={16} />}
                      onClick={() => {
                        onOpenChange(false);
                        openFilter(prop.id);
                      }}
                    >
                      Filter
                    </MenuBtn>
                  ) : null}
                  {isGroupable(prop) && view.layout !== 'calendar' && view.layout !== 'chart' && view.layout !== 'gallery' ? (
                    <MenuBtn
                      icon={<Group size={16} />}
                      onClick={() => {
                        patchView({ groupBy: view.groupBy?.prop === prop.id ? undefined : { prop: prop.id } });
                        onOpenChange(false);
                      }}
                      trailing={view.groupBy?.prop === prop.id ? '✓' : undefined}
                    >
                      Group by {prop.name}
                    </MenuBtn>
                  ) : null}
                  {prop.type === 'date' && !readOnly && !schema.database.appInstanceId && !isOnCalendar(schema, prop.id) ? (
                    <MenuBtn
                      icon={<CalendarDays size={16} />}
                      onClick={() => {
                        onOpenChange(false);
                        void showOnCalendar(schema.database.id, prop);
                      }}
                    >
                      Show on Calendar
                    </MenuBtn>
                  ) : null}
                  {!isTitle ? (
                    <MenuBtn icon={<EyeOff size={16} />} onClick={hide}>
                      Hide
                    </MenuBtn>
                  ) : null}
                  {!readOnly ? (
                    <>
                      <div className="emp-menu-sep" />
                      {view.layout === 'table' ? (
                        <div className="edb-vp-export">
                          <span className="flex-1">Add a column</span>
                          <button type="button" className="edb-text-action" aria-label="Add a column to the left" onClick={() => void insert('left')}>
                            Left
                          </button>
                          <button type="button" className="edb-text-action" aria-label="Add a column to the right" onClick={() => void insert('right')}>
                            Right
                          </button>
                        </div>
                      ) : null}
                      {!isTitle ? (
                        <MenuBtn icon={<Copy size={16} />} onClick={() => void duplicate()}>
                          Duplicate
                        </MenuBtn>
                      ) : null}
                      <MenuBtn icon={<Settings2 size={16} />} onClick={() => setPage('edit')} trailing={<ChevronRight size={14} />}>
                        Settings
                      </MenuBtn>
                      {!isTitle ? (
                        <>
                          <div className="emp-menu-sep" />
                          <MenuBtn icon={<Trash2 size={16} />} destructive disabled={!!appName} describedBy={appName ? keptNote : undefined} onClick={() => setConfirm('delete')}>
                            Delete column
                          </MenuBtn>
                          {appName ? (
                            <p id={keptNote} className="edb-prop-note">
                              {appName} uses this column. You can hide it instead.
                            </p>
                          ) : null}
                        </>
                      ) : null}
                    </>
                  ) : null}
                </m.div>
              ) : page === 'edit' ? (
                <m.div key="edit" className="edb-prop-edit" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0, transition: transitions.menuIn }} exit={{ opacity: 0, x: 8, transition: transitions.menuOut }}>
                  <div className="edb-prop-back">
                    <button type="button" className="edb-back" onClick={() => setPage('menu')} aria-label="Back">
                      <ArrowLeft size={14} aria-hidden />
                    </button>
                    <span className="font-semibold">Settings</span>
                  </div>
                  <div className="edb-prop-head">
                    <span className="edb-prop-head-icon">
                      <TypeIcon type={prop.type} size={16} />
                    </span>
                    <input className="edb-input flex-1" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void rename()} onKeyDown={(e) => (e.stopPropagation(), e.key === 'Enter' && void rename())} aria-label="Property name" />
                  </div>
                  <textarea
                    className="edb-input edb-desc"
                    defaultValue={prop.description ?? ''}
                    placeholder="What belongs in here?"
                    rows={2}
                    onKeyDown={(e) => e.stopPropagation()}
                    onBlur={(e) => {
                      const d = e.target.value.trim();
                      if (d !== (prop.description ?? '')) void api.db.propertyUpdate({ id: prop.id, patch: { description: d } }).then((p) => useSchemas.getState().patchProp(dbId, prop.id, p)).catch((err) => notify.fromError(err, "Couldn’t save"));
                    }}
                    aria-label="Description"
                  />
                  <div className="edb-cfg">
                    <PropertyConfig schema={schema} prop={prop} onConfig={(patch) => void savePropConfig(schema, prop, patch)} />
                    {view.layout === 'table' && view.id ? (
                      <>
                        <div className="edb-cfg-row">
                          <span className="edb-cfg-label">Total</span>
                          <div className="edb-cfg-control">
                            <Select
                              size="sm"
                              value={view.footerAggs[prop.id] ?? 'none'}
                              onValueChange={(v) => {
                                const next = { ...view.footerAggs };
                                if (v === 'none') delete next[prop.id];
                                else next[prop.id] = v as AggFn;
                                patchView({ footerAggs: next });
                              }}
                              options={[{ value: 'none', label: 'None' }, ...aggsFor(prop).map((f) => ({ value: f as string, label: AGG_LABEL[f] }))]}
                            />
                          </div>
                        </div>
                        <Switch size="sm" label="Wrap long text" checked={!!view.wrap[prop.id]} onCheckedChange={(on) => patchView({ wrap: { ...view.wrap, [prop.id]: on } })} />
                      </>
                    ) : null}
                  </div>
                </m.div>
              ) : (
                <m.div key="type" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0, transition: transitions.menuIn }} exit={{ opacity: 0, x: 8, transition: transitions.menuOut }}>
                  <div className="edb-prop-back">
                    <button type="button" className="edb-back" onClick={() => setPage('menu')} aria-label="Back">
                      <ArrowLeft size={14} aria-hidden />
                    </button>
                    <span className="font-semibold">Change type</span>
                  </div>
                  <div className="edb-type-list">
                    {types.map((t) => (
                      <MenuBtn key={t} icon={<TypeIcon type={t} size={16} />} onClick={() => setConfirm({ to: t })} trailing={keeps(t) ? <span className="text-tertiary">keeps values</span> : undefined}>
                        {TYPE_META[t].label}
                      </MenuBtn>
                    ))}
                  </div>
                </m.div>
              )}
            </AnimatePresence>
          </RP.Content>
        </RP.Portal>
      </RP.Root>
      <AlertDialog
        open={confirm === 'delete'}
        onOpenChange={(o) => {
          if (o) return;
          setConfirm(null);
          if (!busy) onOpenChange(false);
        }}
        title={`Delete “${prop.name}”?`}
        description="The property and its values are removed from every row and view. This can’t be undone."
        tone="danger"
        confirmLabel={busy ? 'Deleting…' : 'Delete column'}
        onConfirm={() => remove()}
      />
      <AlertDialog
        open={!!confirm && confirm !== 'delete'}
        onOpenChange={(o) => {
          if (o) return;
          setConfirm(null);
          if (!busy) onOpenChange(false);
        }}
        title={confirm && confirm !== 'delete' ? `Change to ${TYPE_META[confirm.to].label}?` : ''}
        description={confirm && confirm !== 'delete' ? convertNote(confirm.to) : ''}
        tone={confirm && confirm !== 'delete' && keeps(confirm.to) ? undefined : 'warning'}
        confirmLabel={busy ? 'Converting…' : 'Change type'}
        onConfirm={() => confirm && confirm !== 'delete' && convert(confirm.to)}
      />
    </>
  );
}

// ───────────────────────────────────────────────────────────────────────────── new property

export interface AddPropertyProps {
  schema: DbSchema;
  view: View;
  patchView: (p: Partial<View>) => void;
  anchor: HTMLElement | null;
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onCreated?: (p: Property) => void;
}

export function AddPropertyMenu({ schema, view, patchView, anchor, open, onOpenChange, onCreated }: AddPropertyProps) {
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState<Property | null>(null);
  const [busy, setBusy] = useState(false);
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  useToastPressKeepsFocus(contentRef, open);
  useEffect(() => {
    if (open) {
      setQ('');
      setDraft(null);
      setHi(0);
      setAll(false);
    }
  }, [open]);
  const [all, setAll] = useState(false);
  // What is typed is the column's name, or a word for a kind of column ("date"). A name that fits no kind keeps the
  // usual ones on offer, and the column gets that name.
  const typed = q.trim();
  const found = typed ? findTypes(q) : [];
  const named = typed && !found.some((t) => TYPE_META[t].label.toLowerCase().startsWith(typed.toLowerCase())) ? typed : '';
  const list = found.length ? found : typed ? FIRST_TYPES : all ? [...FIRST_TYPES, ...CREATE_ORDER.filter((t) => !FIRST_TYPES.includes(t))] : FIRST_TYPES;
  const create = async (type: PropType, config?: Record<string, unknown>, name?: string) => {
    setBusy(true);
    try {
      const p = await api.db.propertyCreate({ databaseId: schema.database.id, name: name ?? TYPE_META[type].label, type, config: config ?? defaultConfig(type, baseCurrency()) });
      patchView({ visibleProps: [...view.visibleProps.filter((id) => id !== p.id), p.id] });
      await reloadSchema(schema.database.id);
      onOpenChange(false);
      onCreated?.(p);
    } catch (e) {
      notify.fromError(e, "Couldn’t add the property");
    } finally {
      setBusy(false);
    }
  };
  const pick = (type: PropType) => {
    if (needsSetup(type)) {
      setDraft({ id: '__draft', name: named || TYPE_META[type].label, type, config: { ...defaultConfig(type), ...(type === 'relation' ? { twoWay: true } : {}) }, hidden: false, sortKey: '' });
    } else void create(type, undefined, named || undefined);
  };
  const anchorRef = useMemo(() => (anchor ? { current: anchor } : null), [anchor]);
  const ready = draft ? (draft.type === 'relation' ? !!draft.config.targetDatabaseId : draft.type === 'rollup' ? !!draft.config.relationPropId : true) : false;
  return (
    <RP.Root open={open} onOpenChange={onOpenChange}>
      {anchorRef ? <RP.Anchor virtualRef={anchorRef as never} /> : null}
      <RP.Portal>
        <RP.Content ref={contentRef} side="bottom" align="end" sideOffset={4} collisionPadding={8} className="emp-popover emp-pop edb-prop-menu" style={{ zIndex: 70 }} onOpenAutoFocus={(e) => (e.preventDefault(), inputRef.current?.focus())} onInteractOutside={keepOpenForTopLayer} onEscapeKeyDown={keepOpenForTopLayer}>
          {draft ? (
            <div className="edb-prop-edit">
              <div className="edb-prop-back">
                <button type="button" className="edb-back" onClick={() => setDraft(null)} aria-label="Back">
                  <ArrowLeft size={14} aria-hidden />
                </button>
                <span className="font-medium">New {TYPE_META[draft.type].label.toLowerCase()}</span>
              </div>
              <div className="edb-prop-head">
                <span className="edb-prop-head-icon">
                  <TypeIcon type={draft.type} size={16} />
                </span>
                {/* The type list (and its focused item) is gone: the name takes the focus, as it does for a text or
                    select property, so what is typed names the property (ed-db#7). */}
                <input
                  className="edb-input flex-1"
                  value={draft.name}
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  aria-label="Property name"
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter' && ready && !busy) {
                      e.preventDefault();
                      void create(draft.type, draft.config, draft.name.trim() || TYPE_META[draft.type].label);
                    }
                  }}
                />
              </div>
              <div className="edb-cfg">
                <PropertyConfig schema={schema} prop={draft} draft onConfig={(patch) => setDraft((d) => (d ? { ...d, config: { ...d.config, ...patch } } : d))} />
              </div>
              <Button variant="primary" size="sm" block loading={busy} disabled={!ready} onClick={() => void create(draft.type, draft.config, draft.name.trim() || TYPE_META[draft.type].label)}>
                Create property
              </Button>
            </div>
          ) : (
            <>
              <input
                ref={inputRef}
                className="edb-input mb-1 w-full"
                value={q}
                onChange={(e) => (setQ(e.target.value), setHi(0))}
                placeholder="Name of the column, or its kind"
                aria-label="Name or kind of the new column"
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'ArrowDown') (e.preventDefault(), setHi((h) => Math.min(list.length - 1, h + 1)));
                  else if (e.key === 'ArrowUp') (e.preventDefault(), setHi((h) => Math.max(0, h - 1)));
                  else if (e.key === 'Enter' && list[hi]) pick(list[hi]);
                }}
              />
              {named ? <div className="emp-menu-header">What goes into “{named}”?</div> : null}
              <div className="edb-type-list">
                {list.map((t, i) => (
                  <button key={t} type="button" className={cn('emp-menu-item w-full', i === hi && 'is-hi')} onMouseEnter={() => setHi(i)} onClick={() => pick(t)} disabled={busy}>
                    <span className="emp-menu-icon">
                      <TypeIcon type={t} size={16} />
                    </span>
                    <span className="emp-menu-label text-left">{TYPE_META[t].label}</span>
                  </button>
                ))}
                {!q.trim() && !all ? (
                  <button type="button" className="emp-menu-item w-full" onClick={() => (setAll(true), inputRef.current?.focus())}>
                    <span className="emp-menu-icon" />
                    <span className="emp-menu-label text-left text-tertiary">{CREATE_ORDER.length - FIRST_TYPES.length} more types</span>
                  </button>
                ) : null}
              </div>
              {list[hi] ? <p className="edb-type-foot">{TYPE_META[list[hi]].description}</p> : null}
            </>
          )}
        </RP.Content>
      </RP.Portal>
    </RP.Root>
  );
}
