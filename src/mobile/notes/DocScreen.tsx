/**
 * A document, to read and to fix a line in (calm plan §3): icon, title, text. A page opens to be read; the keyboard comes up
 * when the text is pressed, with the few keys it needs on top (`EditorBar`). A project is the same with its contents between
 * the title and the text.
 */
import type { Editor as TEditor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { Copy, Ellipsis, FolderInput, Star, StarOff, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/backend';
import type { Id, TipTapNode } from '@/backend/types';
import { Editor } from '@/features/editor/Editor';
import { blocksToMarkdown } from '@/features/editor/lib/markdown';
import { findBlockById, revealPos } from '@/features/editor/lib/blocks';
import { scrollToBlock } from '@/features/editor/nodeviews/dom';
import { existingSaver, type DocSaver, type SaverSnapshot } from '@/features/editor/useDocSave';
import { PageIcon } from '@/features/shell/PageIcon';
import { notify } from '@/stores/toasts';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { trashPage } from '../browse/PageRow';
import { openMove } from '../browse/MoveSheet';
import { actionSheet, Empty, Growing, RowsLoading, Screen, type MenuAction } from '../kit';
import type { NavAction } from '../kit/Screen';
import { usePhoneNav } from '../nav/store';
import { useEditorBar } from './EditorBar';
import { useNote } from './useNote';
import './notes.css';

/** Saving is said only when it takes this long. */
const SLOW_MS = 1200;
const NEW_MS = 15_000;

export interface DocScreenProps {
  pageId: Id;
  blockId?: string;
  /** Between the title and the text: a project's contents. */
  contents?: ReactNode;
  /** What the first line says while there is nothing. */
  placeholder?: string;
}

export function DocScreen({ pageId, blockId, contents, placeholder }: DocScreenProps) {
  const live = useRef<{ editor: TEditor | null; saver: DocSaver | null }>({ editor: null, saver: null });
  const note = useNote(pageId, live);
  const { data, meta, error } = note;
  const [editor, setEditor] = useState<TEditor | null>(null);
  const [status, setStatus] = useState<SaverSnapshot | null>(null);
  const [title, setTitle] = useState(meta?.title ?? '');
  const typing = useRef(false);
  const bar = useEditorBar(editor);
  // Made a moment ago: its title is ready to type. Known from the page tree, before the text has been read.
  const [fresh] = useState(() => !!meta && !meta.title && Date.now() - meta.createdAt < NEW_MS);
  const favorite = useWorkspace((s) => !!s.workspace?.favorites.includes(pageId));
  const defaults = useWorkspace((s) => s.workspace?.defaults);
  const slow = useSlow(status);

  useEffect(() => {
    if (!typing.current) setTitle(meta?.title ?? '');
  }, [meta?.title]);
  useEffect(() => () => void live.current.saver?.flush(), [pageId]);

  const onReady = useCallback((ed: TEditor, saver: DocSaver | null) => {
    live.current = { editor: ed, saver: saver ?? existingSaver(ed) ?? null };
    setEditor(ed);
  }, []);

  // A link to one block (Search, a backlink): it is brought into sight and marked for a moment.
  useEffect(() => {
    if (!editor || !blockId) return;
    const t = setTimeout(() => {
      const b = findBlockById(editor.state.doc, blockId);
      if (!b) return;
      const tr = revealPos(editor.state, b.pos + 1);
      if (tr) editor.view.dispatch(tr.setMeta('addToHistory', false));
      requestAnimationFrame(() => scrollToBlock(editor.view, blockId));
    }, 60);
    return () => clearTimeout(t);
  }, [editor, blockId]);

  if (error && !data)
    return (
      <Screen title={meta?.title ?? ''}>
        {error.gone ? (
          <Empty title="This page isn’t here any more" body="It may have been deleted. Look in Trash." action={{ label: 'Open Trash', onPress: () => usePhoneNav.getState().open({ t: 'trash' }, { replace: true }) }} />
        ) : (
          <Empty title="This page didn’t open" body={error.text} action={{ label: 'Try again', onPress: () => void note.reload() }} />
        )}
      </Screen>
    );

  const trashed = !!meta?.deletedAt;
  const locked = !!meta?.flags.locked;
  const readOnly = trashed || locked;
  const name = meta?.title.trim() || 'Untitled';
  // Ultranote's own pages stay where they are.
  const app = !!meta?.appInstanceId;

  const more = () => {
    const actions: MenuAction[] = [
      { label: favorite ? 'Remove from Favorites' : 'Favorite', icon: favorite ? StarOff : Star, onPress: () => void useWorkspace.getState().toggleFavorite(pageId) },
      ...(app ? [] : [{ label: 'Move to', icon: FolderInput, onPress: () => openMove(pageId) }]),
      { label: 'Copy as Markdown', icon: Copy, onPress: () => void copyMarkdown(name, editor) },
      ...(app
        ? []
        : [
            {
              label: 'Delete',
              icon: Trash2,
              destructive: true,
              onPress: () => {
                usePhoneNav.getState().pop();
                trashPage(pageId);
              },
            },
          ]),
    ];
    actionSheet({ actions, note: 'On your Mac: moving blocks, text styles, history, export' });
  };

  const actions: NavAction[] = [];
  if (status?.state === 'error' || status?.state === 'offline') actions.push({ label: 'Not saved', onPress: () => void live.current.saver?.flush() });
  else if (slow) actions.push({ label: 'Saving', disabled: true, onPress: () => undefined });
  if (meta && !trashed) actions.push({ icon: Ellipsis, label: 'More', onPress: more });

  const toText = () => {
    if (!editor) return;
    const first = editor.state.doc.firstChild?.firstChild;
    if (!first?.firstChild?.isTextblock) return void editor.commands.focus('start');
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 3)));
    editor.view.focus();
  };

  return (
    <Screen
      title={title.trim() || 'Untitled'}
      large
      busy={!data}
      actions={actions}
      dismissOnDrag={false}
      footer={bar.footer}
      hero={
        <div
          className="ph-note-head"
          onKeyDownCapture={(e) => {
            // Return goes on in the text, with the keyboard up.
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLTextAreaElement)) return;
            e.preventDefault();
            e.stopPropagation();
            toText();
          }}
        >
          {trashed ? (
            <Notice text="This page is in Trash." action="Restore" onPress={() => void restore(pageId, note.reload)} />
          ) : status?.state === 'conflict' ? (
            <Notice text="This page changed somewhere else. Yours isn’t saved yet." action="Choose a version" onPress={() => live.current.saver?.askAgain()} />
          ) : locked ? (
            <Notice text="This page is locked." action="Unlock" onPress={() => note.setFlags({ locked: false })} />
          ) : null}
          {meta?.icon ? (
            <span className="ph-note-icon" data-c={'color' in meta.icon ? meta.icon.color : undefined}>
              <PageIcon page={meta} size={28} />
            </span>
          ) : null}
          {readOnly ? (
            <p className="ph-note-title">{name}</p>
          ) : (
            <Growing
              className="ph-note-title"
              label="Title"
              placeholder="Untitled"
              value={title}
              enterDone
              autoFocus={fresh}
              onChange={(v) => {
                typing.current = true;
                setTitle(v);
                note.setTitle(v);
              }}
              onBlur={() => (typing.current = false)}
            />
          )}
        </div>
      }
    >
      {contents}
      {data && meta ? (
        <div className="ph-note-body" data-font={meta.flags.font ?? defaults?.font ?? 'sans'}>
          <Editor
            key={pageId}
            ownerId={pageId}
            ownerKind="page"
            workspaceId={meta.workspaceId}
            doc={data.doc}
            docRev={data.docRev}
            readOnly={readOnly}
            font={meta.flags.font ?? defaults?.font ?? 'sans'}
            smallText={false}
            onReady={onReady}
            onStatus={setStatus}
            placeholder={placeholder}
          />
        </div>
      ) : (
        <RowsLoading count={7} />
      )}
    </Screen>
  );
}

/** What stands in the way of writing here, and the one thing to do about it. */
function Notice({ text, action, onPress }: { text: string; action: string; onPress(): void }) {
  return (
    <p className="ph-note-notice" role="status">
      <span>{text}</span>
      <button type="button" onClick={onPress}>
        {action}
      </button>
    </p>
  );
}

/** True once a save has been under way for longer than people notice. */
function useSlow(status: SaverSnapshot | null): boolean {
  const saving = status?.state === 'saving';
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!saving) return setSlow(false);
    const t = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(t);
  }, [saving]);
  return slow;
}

async function copyMarkdown(title: string, editor: TEditor | null): Promise<void> {
  if (!editor) return;
  const blocks = (editor.getJSON().content?.[0]?.content ?? []) as TipTapNode[];
  try {
    await navigator.clipboard.writeText(`# ${title}\n\n${blocksToMarkdown(blocks)}`);
    notify.success('Copied');
  } catch (e) {
    notify.fromError(e, 'Couldn’t copy');
  }
}

async function restore(pageId: Id, then: () => Promise<void>): Promise<void> {
  try {
    useTree.getState().upsert(await api.page.restore({ ids: [pageId] }));
    await then();
  } catch (e) {
    notify.fromError(e, 'Couldn’t restore the page');
  }
}
