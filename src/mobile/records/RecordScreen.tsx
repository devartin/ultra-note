/**
 * One record (calm plan §3): its title, the details that are filled in, then its notes. Every detail is changed where it
 * stands and saved at once. What is empty waits behind "n more details", so all of them can be filled in.
 */
import type { Editor as TEditor } from '@tiptap/core';
import { Ellipsis, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, errorMessage, hasCode, listen } from '@/backend';
import type { CellValue, DbRowGetResult, Id } from '@/backend/types';
import { peekView, useSchema } from '@/features/databases/store';
import { rt } from '@/features/databases/engine/values';
import { Editor } from '@/features/editor/Editor';
import type { SaverSnapshot } from '@/features/editor/useDocSave';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { useUndo, type UndoCommand } from '@/stores/undo';
import { useWorkspace } from '@/stores/workspace';
import { actionSheet, Empty, Growing, haptic, MoreRow, primeKeyboard, RowsLoading, Screen, Section } from '../kit';
import { usePhoneNav } from '../nav/store';
import { useEditorBar } from '../notes/EditorBar';
import '../notes/notes.css';
import { cellOf, factProps, splitFacts, titleOf } from './describe';
import { FactRow } from './Facts';
import { dropBlank, emptyDoc, isFresh, saving } from './fresh';
import { deleteRecord } from './RecordsScreen';
import { useDraft } from './useDraft';
import './records.css';

export default function RecordScreen({ rowId, initial }: { rowId: Id; initial?: DbRowGetResult }) {
  const [data, setData] = useState<DbRowGetResult | null>(initial ?? null);
  const [gone, setGone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { schema } = useSchema(data?.databaseId);
  const wsId = useWorkspace((s) => s.workspace?.id);
  const where = useTree((s) => (data ? s.byId.get(data.databaseId)?.title : undefined));

  const load = useCallback(async () => {
    try {
      const r = await api.db.rowGet({ id: rowId });
      // The notes have a save of their own; only the values follow what changed elsewhere.
      setData((d) => (d ? { ...r, doc: d.doc, docRev: d.docRev } : r));
      setError(null);
    } catch (e) {
      if (hasCode(e, 'NOT_FOUND')) setGone(true);
      else setError(errorMessage(e) || 'Something went wrong');
    }
  }, [rowId]);
  useEffect(() => {
    if (!initial) void load();
  }, [initial, load]);
  const databaseId = data?.databaseId;
  useEffect(() => listen('db:changed', (e) => void (e.databaseId === databaseId && (!e.rowIds || e.rowIds.includes(rowId)) && load())), [databaseId, rowId, load]);
  useEffect(() => () => void setTimeout(() => void dropBlank(), 0), [rowId]);

  const change = useCallback(
    (id: Id, v: CellValue | null) => {
      const now = data?.row;
      if (!now) return;
      const before = now.values[id] ?? null;
      const put = async (value: CellValue | null) => {
        setData((d) => {
          if (!d) return d;
          const values = { ...d.row.values };
          if (value) values[id] = value;
          else delete values[id];
          return { ...d, row: { ...d.row, values } };
        });
        const [row] = await saving(api.db.rowsUpdate({ updates: [{ id: rowId, values: { [id]: value } }] }));
        if (row) setData((d) => (d ? { ...d, row } : d));
      };
      const cmd: UndoCommand = { label: 'Change record', do: () => put(v), undo: () => put(before) };
      put(v).then(
        () => useUndo.getState().push(cmd),
        (e: unknown) => {
          notify.fromError(e, 'Couldn’t save the change');
          void load();
        },
      );
    },
    [data?.row, rowId, load],
  );

  if (gone)
    return (
      <Screen title="">
        <Empty title="This record isn’t here any more" body="It may have been deleted. Look in Trash." action={{ label: 'Open Trash', onPress: () => usePhoneNav.getState().open({ t: 'trash' }, { replace: true }) }} />
      </Screen>
    );
  if (!data || !schema)
    return (
      <Screen title={where ?? ''} busy={!error}>
        {error ? <Empty title="This record didn’t open" body={error} action={{ label: 'Try again', onPress: () => void load() }} /> : <RowsLoading count={7} />}
      </Screen>
    );
  return <Loaded key={rowId} data={data} schema={schema} workspaceId={wsId ?? ''} change={change} />;
}

function Loaded({ data, schema, workspaceId, change }: { data: DbRowGetResult; schema: NonNullable<ReturnType<typeof useSchema>['schema']>; workspaceId: Id; change(id: Id, v: CellValue | null): void }) {
  const { row } = data;
  const saved = titleOf(row, schema);
  const primary = schema.database.primaryPropId;
  const title = useDraft(saved, (text) => change(primary, { t: 'text', v: rt(text.trim()) }));
  const [fresh] = useState(() => isFresh(row.id));
  const view = schema.views.find((v) => v.id === peekView(data.databaseId)) ?? schema.views[0];
  const props = useMemo(() => factProps(schema, view), [schema, view]);
  // What is on screen when the record opens stays, also when it is emptied: nothing moves under a finger.
  const [start] = useState(() => new Set(splitFacts(row, props).first.map((p) => p.id)));
  const { first, rest } = splitFacts(row, props, start);
  const [all, setAll] = useState(false);

  const [editor, setEditor] = useState<TEditor | null>(null);
  const [status, setStatus] = useState<SaverSnapshot | null>(null);
  const bar = useEditorBar(editor);
  const flush = useRef<(() => void) | null>(null);
  const [notes, setNotes] = useState(() => !emptyDoc(data.doc));
  const wanted = useRef(false);
  useEffect(() => () => flush.current?.(), []);

  const more = () =>
    actionSheet({
      actions: [{ label: 'Delete', icon: Trash2, destructive: true, onPress: () => void deleteRecord(row.id).then((ok) => ok && usePhoneNav.getState().pop()) }],
      note: 'On your Mac: templates, page history, new properties',
    });

  return (
    <Screen
      title={title.text.trim() || 'Untitled'}
      large
      dismissOnDrag={!bar.writing}
      footer={bar.footer}
      actions={[
        ...(status?.state === 'error' || status?.state === 'offline' ? [{ label: 'Not saved', onPress: () => flush.current?.() }] : []),
        { icon: Ellipsis, label: 'More', onPress: more },
      ]}
      hero={
        <div className="ph-note-head">
          <Growing className="ph-note-title" label="Title" placeholder="Untitled" value={title.text} enterDone autoFocus={fresh && !saved} onChange={title.set} onBlur={title.commit} />
        </div>
      }
    >
      <Section>
        {(all ? [...first, ...rest] : first).map((p) => (
          <FactRow key={p.id} prop={p} cell={cellOf(row, p)} props={schema.properties} onChange={change} />
        ))}
        {!all && rest.length ? <MoreRow onPress={() => setAll(true)}>{rest.length} more details</MoreRow> : null}
      </Section>
      {notes ? (
        <Section title="Notes">
          <div className="ph-note-body ph-rec-notes">
            <Editor
              ownerId={row.id}
              ownerKind="row"
              workspaceId={workspaceId}
              doc={data.doc}
              docRev={data.docRev}
              placeholder="Write something"
              onStatus={setStatus}
              onReady={(ed, saver) => {
                setEditor(ed);
                flush.current = () => void saver?.flush();
                if (!wanted.current) return;
                wanted.current = false;
                ed.commands.focus('end');
              }}
            />
          </div>
        </Section>
      ) : (
        <button
          type="button"
          className="ph-rec-add"
          onClick={() => {
            haptic('tick');
            primeKeyboard();
            wanted.current = true;
            setNotes(true);
          }}
        >
          Add notes
        </button>
      )}
    </Screen>
  );
}
