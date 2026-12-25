/**
 * The properties block at the top of a row page (§8.6), also used by the template editor. Each property is a label and
 * a value; clicking the value opens its editor. More than nine: the first seven, in the order of the view the row was
 * opened from, then "10 more properties", which stays open for that database once opened (engine/rowProps.ts).
 */
import { AnimatePresence, m } from 'motion/react';
import { ChevronDown, Plus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { CellValue, DbSchema, Id, Property, RowDTO, View } from '@/backend/types';
import { inTaskWords, prioName, timeNeeded } from '@/features/lifeapps/taskWords';
import { cn } from '@/lib/cn';
import { Collapse } from '@/ui/Disclosure';
import { transitions } from '@/ui/motion/presets';
import { cellFor } from '../engine/filter';
import { splitRowProps } from '../engine/rowProps';
import { isEmptyCell, isReadOnlyType } from '../engine/values';
import { peekView, reloadSchema, useRowMore, useSchemas } from '../store';
import { CellEditor, CellEditorPopover, editorKind } from './CellEditor';
import { CellView } from './CellView';
import { TypeIcon } from './meta';
import { AddPropertyMenu, PropertyMenu } from './PropertyMenu';
import { markUserEdit } from '@/ui/motion/RollingNumber';

export interface RowPropertiesProps {
  schema: DbSchema;
  row: RowDTO | null;
  values: Record<Id, CellValue>;
  onChange: (propId: Id, v: CellValue | null) => void;
  readOnly?: boolean;
  /** Template mode: computed properties are hidden, nothing is "empty". */
  template?: boolean;
  /** "Add a property" from the row's own menu: opens the list of types when it turns true. */
  adding?: boolean;
  onAdding?: (open: boolean) => void;
}

/** What a task is about, in this order; the rest of its fifteen properties show once they hold something. */
const TASK_FIRST = ['task.status', 'task.due', 'task.project', 'task.recurrence', 'task.priority'];

const dummyView = (schema: DbSchema): View => schema.views[0] ?? ({ id: '', name: '', layout: 'table', sorts: [], visibleProps: [], propWidths: {}, wrap: {}, footerAggs: {}, collapsedGroups: [], openIn: 'side_peek', sortKey: '' } as View);

export function RowProperties({ schema, row, values, onChange, readOnly, template, adding = false, onAdding }: RowPropertiesProps) {
  const [editing, setEditing] = useState<{ prop: Property; rect: DOMRect } | null>(null);
  const [menu, setMenu] = useState<{ prop: Property; el: HTMLElement } | null>(null);
  const setAdding = (open: boolean) => onAdding?.(open);
  const addRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const dbId = schema.database.id;
  const moreOpen = useRowMore((s) => !!s.open[dbId]);
  useEffect(() => useRowMore.getState().load(dbId), [dbId]);
  const isTask = !template && schema.properties.some((p) => p.role === 'task.status');
  const hideEmpty = (schema.database.hideEmptyProps || isTask) && !template;
  const rank = (p: Property) => (isTask ? (TASK_FIRST.indexOf(p.role ?? '') + TASK_FIRST.length + 1) % (TASK_FIRST.length + 1) : 0);
  const props = schema.properties
    .filter((p) => p.id !== schema.database.primaryPropId && (!template || !isReadOnlyType(p.type)))
    .sort((a, b) => rank(a) - rank(b));
  const cellOf = (p: Property) => (row ? cellFor({ ...row, values }, p.type === 'created_time' ? '$created' : p.type === 'updated_time' ? '$updated' : p.id) : values[p.id]);
  const listed = props.filter((p) => !p.hidden);
  const isHiddenEmpty = (p: Property) => hideEmpty && p.type !== 'checkbox' && !(isTask && TASK_FIRST.includes(p.role ?? '')) && isEmptyCell(cellOf(p));
  const view = schema.views.find((v) => v.id === peekView(dbId)) ?? schema.views[0];
  const { first, more } = template ? { first: listed, more: [] } : splitRowProps(listed, isTask ? listed.map((p) => p.id) : (view?.visibleProps ?? []), new Set(listed.filter(isHiddenEmpty).map((p) => p.id)));

  const parts = isTask ? ['detail', 'details'] : ['property', 'properties'];

  const open = (p: Property, el: HTMLElement) => {
    if (readOnly || isReadOnlyType(p.type)) return;
    if (p.type === 'checkbox') {
      const c = cellOf(p);
      onChange(p.id, { t: 'check', v: !(c?.t === 'check' && c.v) });
      return;
    }
    if (editorKind(p) === 'none') return;
    setEditing({ prop: p, rect: el.getBoundingClientRect() });
  };

  const renderProp = (p: Property) => {
    const c = cellOf(p);
    const ro = readOnly || isReadOnlyType(p.type);
    // A task says its parts as the Tasks screen does; the table keeps the stored names.
    const shown = isTask ? inTaskWords(p) : p;
    const time = isTask ? timeNeeded(p, c) : null;
    return (
      <m.div key={p.id} className="edb-rowprop" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: transitions.crossfade }} exit={{ opacity: 0, transition: transitions.menuOut }}>
        <button type="button" className="edb-rowprop-label" onClick={(e) => !template && setMenu({ prop: p, el: e.currentTarget })} title={p.description || shown.name}>
          <TypeIcon type={p.type} size={14} />
          <span className="truncate">{shown.name}</span>
        </button>
        <div
          className={cn('edb-rowprop-value', ro && 'is-ro', isEmptyCell(c) && p.type !== 'checkbox' && p.type !== 'rating' && 'is-empty')}
          role={ro ? undefined : 'button'}
          tabIndex={ro ? -1 : 0}
          onClick={(e) => open(p, e.currentTarget)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              open(p, e.currentTarget);
            }
          }}
        >
          {isEmptyCell(c) && p.type !== 'checkbox' && p.type !== 'rating' ? (
            <span className="edb-empty-hint">{ro ? '—' : isTask ? 'Add' : 'Empty'}</span>
          ) : time ? (
            <span className="tabular-nums">{time}</span>
          ) : (
            <CellView prop={shown} cell={c} variant="page" wrap onChange={ro ? undefined : (v) => onChange(p.id, v)} readOnly={ro} />
          )}
        </div>
      </m.div>
    );
  };

  return (
    <div className="edb-rowprops" ref={boxRef}>
      <AnimatePresence initial={false}>{first.map((p) => renderProp(p))}</AnimatePresence>
      {more.length ? (
        <>
          {/* The rest opens in place in 160 ms (grid rows + opacity) with the caret (brief §4, register sectionExpand). */}
          <Collapse open={moreOpen} className="edb-rowprops-empties">
            {more.map((p) => renderProp(p))}
          </Collapse>
          <div className="edb-rowprops-foot">
            <button type="button" className="edb-f-add" aria-expanded={moreOpen} onClick={() => useRowMore.getState().set(dbId, !moreOpen)}>
              <ChevronDown size={14} className="emp-caret" data-flip="" data-open={moreOpen ? '' : undefined} aria-hidden />
              {moreOpen ? `Fewer ${parts[1]}` : `${more.length} more ${parts[more.length === 1 ? 0 : 1]}`}
            </button>
            {moreOpen && !readOnly ? (
              <button ref={addRef} type="button" className="edb-f-add" onClick={() => setAdding(true)}>
                <Plus size={14} aria-hidden /> Add a property
              </button>
            ) : null}
          </div>
        </>
      ) : !readOnly && !template ? (
        <div className="edb-rowprops-foot">
          <button ref={addRef} type="button" className="edb-f-add" onClick={() => setAdding(true)}>
            <Plus size={14} aria-hidden /> Add a property
          </button>
        </div>
      ) : null}
      {editing ? (
        <CellEditorPopover anchor={editing.rect} overlay={editorKind(editing.prop) === 'overlay'} width={Math.max(editing.rect.width, editorKind(editing.prop) === 'overlay' ? 280 : 0)} onOutside={() => setEditing(null)}>
          <CellEditor
            databaseId={schema.database.id}
            prop={editing.prop}
            row={row}
            cell={cellOf(editing.prop)}
            optionName={editing.prop.role === 'task.priority' ? prioName : undefined}
            onCommit={(v) => {
              markUserEdit(); // the person's own edit: totals that follow from it roll (brief §4)
              onChange(editing.prop.id, v);
            }}
            onClose={() => setEditing(null)}
          />
        </CellEditorPopover>
      ) : null}
      {menu ? (
        <PropertyMenu
          schema={schema}
          view={dummyView(schema)}
          prop={menu.prop}
          anchor={menu.el}
          open
          onOpenChange={(o) => !o && setMenu(null)}
          patchView={(patch) => schema.views[0] && void useSchemas.getState().patchView(schema.database.id, schema.views[0].id, patch)}
          startPage="edit"
          readOnly={readOnly}
        />
      ) : null}
      {adding ? (
        <AddPropertyMenu
          schema={schema}
          view={dummyView(schema)}
          anchor={addRef.current ?? boxRef.current?.querySelector<HTMLElement>('.edb-rowprops-foot') ?? boxRef.current}
          open
          onOpenChange={(o) => !o && setAdding(false)}
          patchView={(patch) => {
            for (const v of schema.views) if (v.layout === 'table' && patch.visibleProps) void useSchemas.getState().patchView(schema.database.id, v.id, { visibleProps: [...v.visibleProps, ...patch.visibleProps.filter((id) => !v.visibleProps.includes(id))] });
          }}
          onCreated={() => void reloadSchema(schema.database.id)}
        />
      ) : null}
    </div>
  );
}
