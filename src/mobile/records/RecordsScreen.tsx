/**
 * A database as a list: find a row, read it (calm plan §3). The view's own filter, order and groups; its name under the
 * title chooses another one. Changing views is work for the Mac, and the foot says so once.
 */
import { Ellipsis, Search, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, errorMessage, hasCode } from '@/backend';
import type { DbSchema, Id, Property, RowDTO, View } from '@/backend/types';
import { hueOf } from '@/charts/hue';
import { optionById } from '@/features/databases/engine/values';
import { useSchema } from '@/features/databases/store';
import { useController, ViewController } from '@/features/databases/ViewController';
import { useUndo, type UndoCommand } from '@/stores/undo';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { Sensitive } from '@/ui/Sensitive';
import { actionSheet, Check, Empty, haptic, Mark, MoreRow, openSheet, primeKeyboard, Row, RowsLoading, Screen, Section, VirtualList } from '../kit';
import { useRowWindow } from '../kit/useRowWindow';
import { phoneKv } from '../nav/bridge';
import { useScreen } from '../nav/screenContext';
import { usePhoneNav } from '../nav/store';
import { offer } from '../tasks/offer';
import { colorOf, colorProp, doneProp, piecesOf, titleOf, viewProps, type Piece } from './describe';
import { dropBlank, markFresh } from './fresh';
import { FindField, PickSheet } from './PickSheet';
import { Links } from './Value';
import './records.css';

const grouped = (v: View | undefined): boolean => !!v && (v.layout === 'board' || (!!v.groupBy && (v.layout === 'table' || v.layout === 'list')));
/** Groups drawn at once; every one after them is one press away. */
const MAX_GROUPS = 40;
/** Rows looked at to choose the height of all. */
const LOOK_AT = 40;

/** The view looked at last in each database, for as long as the app runs; kept for the next time in `ui.phone`. */
const lastView = new Map<Id, Id>();

export default function RecordsScreen({ pageId, viewId }: { pageId: Id; viewId?: Id }) {
  const { schema, error } = useSchema(pageId);
  const name = useTree((s) => s.byId.get(pageId)?.title.trim()) || schema?.database.title || 'Untitled';
  if (schema) return <Records key={pageId} databaseId={pageId} schema={schema} name={name} asked={viewId} />;
  return (
    <Screen title={name === 'Untitled' && !error ? '' : name} large busy={!error}>
      {error ? (
        hasCode(error, 'NOT_FOUND') ? (
          <Empty title="This database isn’t here any more" body="It may have been deleted. Look in Trash." action={{ label: 'Open Trash', onPress: () => usePhoneNav.getState().open({ t: 'trash' }, { replace: true }) }} />
        ) : (
          <Empty title="This database didn’t open" body={errorMessage(error)} />
        )
      ) : (
        <RowsLoading count={9} />
      )}
    </Screen>
  );
}

function Records({ databaseId, schema, name, asked }: { databaseId: Id; schema: DbSchema; name: string; asked?: Id }) {
  const { active } = useScreen();
  const [chosen, setChosen] = useState<Id | undefined>(asked ?? lastView.get(databaseId));
  useEffect(() => {
    if (asked) setChosen(asked);
  }, [asked]);
  useEffect(() => {
    if (chosen) return;
    let live = true;
    phoneKv.get(`view:${databaseId}`).then((v) => live && typeof v === 'string' && setChosen((c) => c ?? v), () => undefined);
    return () => {
      live = false;
    };
  }, [databaseId, chosen]);
  // Back from a new record nobody filled in: it is not left in the list.
  useEffect(() => {
    if (active) void dropBlank();
  }, [active]);

  const view = schema.views.find((v) => v.id === chosen) ?? schema.views[0];
  const [find, setFind] = useState<string | null>(null);
  const search = (find ?? '').trim();
  const show = (id: Id) => {
    lastView.set(databaseId, id);
    void phoneKv.set(`view:${databaseId}`, id).catch(() => undefined);
    setChosen(id);
  };

  const add = async () => {
    // Inside the press: the title of the new record takes the keyboard over.
    primeKeyboard();
    try {
      const row = await api.db.rowCreate({ databaseId, viewId: view?.id });
      markFresh(row);
      usePhoneNav.getState().push({ t: 'row', id: row.id });
    } catch (e) {
      notify.fromError(e, 'Couldn’t add a record');
    }
  };
  const pickView = () =>
    openSheet((close) => <PickSheet title="Show" items={schema.views.map((v) => ({ value: v.id, label: v.name || 'Untitled view' }))} value={view ? [view.id] : []} onPick={show} onClose={close} />);
  const more = () =>
    actionSheet({
      actions: [
        {
          label: 'Find in this list',
          icon: Search,
          onPress: () => {
            primeKeyboard();
            setFind('');
          },
        },
      ],
      note: 'On your Mac: views, filters, properties, formulas, charts',
      cancelLabel: 'Close',
    });

  const list = { databaseId, schema, view, search, viewsHint: schema.views.length > 0 };
  return (
    <Screen
      title={name}
      large
      subtitle={
        schema.views.length > 1 && view ? (
          <button type="button" className="ph-rec-view" aria-label={`Showing ${view.name}. Show another view`} onClick={pickView}>
            {view.name || 'Untitled view'}
            <svg width={10} height={6} viewBox="0 0 10 6" fill="none" aria-hidden>
              <path d="M1 1l4 4 4-4" />
            </svg>
          </button>
        ) : undefined
      }
      actions={[
        { label: 'New', onPress: () => void add() },
        { icon: Ellipsis, label: 'More', onPress: more },
      ]}
    >
      {find !== null ? <FindField label={`Find in ${name}`} placeholder={`Find in ${name}`} value={find} autoFocus onChange={setFind} onDone={() => setFind(null)} /> : null}
      {grouped(view) ? <Groups key={view.id} {...list} view={view} onAdd={() => void add()} /> : <Flat key={view?.id ?? ''} {...list} onAdd={() => void add()} />}
    </Screen>
  );
}

interface ListProps {
  databaseId: Id;
  schema: DbSchema;
  view: View | undefined;
  search: string;
  onAdd(): void;
}

function Flat({ databaseId, schema, view, search, onAdd }: ListProps) {
  const w = useRowWindow({ databaseId, viewId: view?.id, override: search ? { search } : undefined });
  const props = useMemo(() => viewProps(schema, view), [schema, view]);
  const done = useMemo(() => doneProp(schema, view), [schema, view]);
  const skip = useMemo(() => new Set(done ? [done.id] : []), [done]);
  const tint = useMemo(() => (done ? undefined : colorProp(props)), [done, props]);
  // Rows have one height: two lines as soon as one of the first ones has something to say.
  const two = useMemo(() => {
    for (let i = 0; i < Math.min(w.total ?? 0, LOOK_AT); i++) {
      const r = w.rowAt(i);
      if (r && piecesOf(r, schema, props, skip).length) return true;
    }
    return false;
    // `version` goes up when rows arrive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [w.version, w.total, schema, props, skip]);
  const render = useCallback((r: RowDTO) => <RecordRow row={r} schema={schema} pieces={piecesOf(r, schema, props, skip)} done={done?.id} two={two} tint={tint} />, [schema, props, skip, done, two, tint]);
  if (w.total === null) return <RowsLoading count={9} />;
  if (!w.total) return <Nothing search={search} view={view} onAdd={onAdd} />;
  return (
    <>
      <div className="ph-rec-gap" aria-hidden />
      <VirtualList count={w.total} at={w.rowAt} keyOf={(r) => r.id} rowHeight={two ? 62 : 50} onRange={w.ensureRange} render={render} />
      <Foot total={w.total} />
    </>
  );
}

function Groups({ databaseId, schema, view, search, onAdd }: ListProps & { view: View }) {
  // The desktop's reader of grouped views: the groups first, then the first fifty rows of each.
  const [c] = useState(() => new ViewController({ databaseId, viewId: view.id, grouped: true, override: search ? { search } : {} }));
  useEffect(() => {
    c.attach();
    c.start();
    return () => c.dispose();
  }, [c]);
  useEffect(() => c.configure({ override: search ? { search } : {} }), [c, search]);
  const s = useController(c);
  const [all, setAll] = useState(false);
  const props = useMemo(() => viewProps(schema, view), [schema, view]);
  const done = useMemo(() => doneProp(schema, view), [schema, view]);
  const skip = useMemo(() => new Set([view.groupBy?.prop, done?.id].filter((x): x is Id => !!x)), [view.groupBy, done]);
  if (s.error && !s.groups) return <Empty title="These didn’t load" body={errorMessage(s.error)} action={{ label: 'Try again', onPress: () => void c.refresh() }} />;
  if (!s.groups) return <RowsLoading count={9} />;
  const by = schema.properties.find((p) => p.id === view.groupBy?.prop);
  const markOfGroup = (key: string) => {
    const color = by && (by.type === 'status' || by.type === 'select') ? optionById(by, key)?.color : undefined;
    return color ? (hueOf(color) ?? 'slate') : undefined;
  };
  const full = s.groups.filter((g) => g.count > 0);
  if (!full.length) return <Nothing search={search} view={view} onAdd={onAdd} />;
  const shown = all ? full : full.slice(0, MAX_GROUPS);
  return (
    <>
      {shown.map((g) => (
        <Section key={g.key} title={g.label} mark={markOfGroup(g.key)} note={g.count.toLocaleString()}>
          {g.ids.map((id) => {
            const row = s.rows.get(id);
            return row ? <RecordRow key={id} row={row} schema={schema} pieces={piecesOf(row, schema, props, skip)} done={done?.id} two={false} /> : null;
          })}
          {g.loaded && g.ids.length < g.count ? <MoreRow onPress={() => void c.loadGroup(g.key)}>{(g.count - g.ids.length).toLocaleString()} more</MoreRow> : null}
        </Section>
      ))}
      {shown.length < full.length ? <MoreRow onPress={() => setAll(true)}>{full.length - shown.length} more groups</MoreRow> : null}
      <Foot total={s.total} />
    </>
  );
}

function Foot({ total }: { total: number }) {
  return (
    <p className="ph-rec-foot">
      {total === 1 ? '1 record' : `${total.toLocaleString()} records`} in this view. Change views on your Mac.
    </p>
  );
}

function Nothing({ search, view, onAdd }: { search: string; view: View | undefined; onAdd(): void }) {
  if (search) return <Empty title={`Nothing called “${search}”`} body={view ? `in ${view.name || 'this view'}` : undefined} />;
  return view?.filter ? <Empty title="Nothing in this view" body="Its filter leaves everything out right now." /> : <Empty title="Nothing here yet" body="Records you add are in this list." action={{ label: 'Add a record', onPress: onAdd }} />;
}

/** `two`: the list has rows of two lines; one without details keeps their height, with its title in the middle. */
function RecordRow({ row, schema, pieces, done, two, tint }: { row: RowDTO; schema: DbSchema; pieces: Piece[]; done?: Id; two: boolean; /** Whose colour the row carries. */ tint?: Property }) {
  const title = titleOf(row, schema) || 'Untitled';
  const cell = done ? row.values[done] : undefined;
  const checked = cell?.t === 'check' && cell.v;
  const color = colorOf(row, tint);
  return (
    <Row
      leading={
        done ? (
          <Check
            checked={checked}
            label={title}
            onChange={(v) => void api.db.rowsUpdate({ updates: [{ id: row.id, values: { [done]: { t: 'check', v } } }] }).catch((e: unknown) => notify.fromError(e, 'Couldn’t save'))}
          />
        ) : tint ? (
          <Mark color={color ? (hueOf(color) ?? 'slate') : undefined} />
        ) : undefined
      }
      title={title}
      label={title}
      struck={checked}
      meta={pieces.length ? <Line pieces={pieces} /> : two ? <i className="ph-rec-blank" /> : undefined}
      onPress={() => usePhoneNav.getState().open({ t: 'row', id: row.id })}
      trailingSwipe={[{ label: 'Delete', icon: Trash2, tone: 'danger', onAction: () => void deleteRecord(row.id) }]}
    />
  );
}

/** "Negotiation, $48,000" */
function Line({ pieces }: { pieces: Piece[] }) {
  return (
    <>
      {pieces.map((p, i) => (
        <span key={p.prop.id}>
          {i ? ', ' : null}
          {p.links ? <Links prop={p.prop} ids={p.links} /> : p.sensitive ? <Sensitive>{p.text}</Sensitive> : p.text}
        </span>
      ))}
    </>
  );
}

export async function deleteRecord(id: Id): Promise<boolean> {
  haptic('warning');
  const cmd: UndoCommand = { label: 'Delete record', do: () => api.db.rowsDelete({ ids: [id] }), undo: async () => void (await api.db.rowsRestore({ ids: [id] })) };
  try {
    await cmd.do();
    useUndo.getState().push(cmd);
    offer('Record deleted', cmd);
    return true;
  } catch (e) {
    notify.fromError(e, 'Couldn’t delete the record');
    return false;
  }
}
