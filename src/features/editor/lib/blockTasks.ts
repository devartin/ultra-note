/**
 * "Add to Tasks": lines of a note become tasks. Each line is read as Tasks' own field reads it (day, time, repeat,
 * priority, #list); the task's notes link back to the line. The note itself stays as it is.
 */
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { api } from '@/backend';
import type { DateValue, Id, TipTapDoc } from '@/backend/types';
import type { Capture } from '@/features/search/capture';
import { notify } from '@/stores/toasts';
import { offerUndo } from '@/stores/undo';
import { useTree } from '@/stores/tree';
import { useWorkspace } from '@/stores/workspace';
import { isTextContent } from './blockTypes';
import { currentBlock, type BlockInfo } from './blocks';
import { editorContext } from './context';
import { internalHref } from './links';
import { pageInfo } from './pageInfo';

type TaskCapture = Extract<Capture, { kind: 'task' }>;

export const hasTasks = (): boolean => useWorkspace.getState().lifeapps.some((a) => a.appId === 'life-os');

export interface TaskLine {
  text: string;
  blockId: string;
  /** A date chip in the line: the task's day, whatever the words say. */
  date?: DateValue;
}

/** What a line says, with the names of the pages it mentions; a date chip is kept apart. */
export function taskLine(content: PMNode, blockId: string, pageTitle: (id: Id) => string = (id) => pageInfo(id)?.title ?? ''): TaskLine | null {
  let text = '';
  let date: DateValue | undefined;
  content.descendants((n) => {
    if (n.isText) text += n.text;
    else if (n.type.name === 'mention' && n.attrs.kind === 'date') date ??= (n.attrs.date as DateValue | null) ?? undefined;
    else if (n.type.name === 'mention') text += pageTitle(String(n.attrs.pageId));
    else if (n.isLeaf) text += ' ';
    return true;
  });
  text = text.replace(/\s+/g, ' ').trim();
  return text ? { text, blockId, ...(date ? { date } : {}) } : null;
}

/** The lines of these blocks that can be tasks: text of any kind, one task each. */
export function taskLines(blocks: readonly BlockInfo[]): TaskLine[] {
  return blocks.flatMap((b) => (isTextContent(b.content) ? (taskLine(b.content, b.id) ?? []) : []));
}

const noteBody = (title: string, href: string): TipTapDoc =>
  ({
    type: 'doc',
    attrs: { schemaVersion: 1 },
    content: [
      {
        type: 'blockGroup',
        content: [{ type: 'blockContainer', attrs: { id: crypto.randomUUID().replace(/-/g, '').slice(0, 12) }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'From ' }, { type: 'text', text: title, marks: [{ type: 'link', attrs: { href } }] }] }] }],
      },
    ],
  }) as TipTapDoc;

export async function addToTasks(editor: Editor, blocks: readonly BlockInfo[]): Promise<void> {
  const lines = taskLines(blocks);
  if (!lines.length) return;
  const { ownerId, ownerKind } = editorContext(editor);
  const from = ownerKind === 'page' ? useTree.getState().byId.get(ownerId)?.title || 'Untitled' : null;
  const made: Id[] = [];
  let detail: string | undefined;
  try {
    const { commitCapture, parseCapture } = await import('@/features/search/capture');
    for (const line of lines) {
      const read = parseCapture(`task: ${line.text}`);
      const c: TaskCapture = read?.kind === 'task' ? read : { kind: 'task', title: line.text, hasTime: false, tags: [] };
      const done = await commitCapture(line.date ? { ...c, due: new Date(line.date.time ? line.date.start : `${line.date.start.slice(0, 10)}T12:00:00`), hasTime: !!line.date.time } : c, { view: (r) => void made.push(r.id) });
      done.view();
      detail = done.detail;
      if (from) await api.page.saveDoc({ ownerId: made[made.length - 1], ownerKind: 'row', baseRev: 0, doc: noteBody(from, internalHref(ownerId, line.blockId)) }).catch(() => undefined);
    }
  } catch (e) {
    notify.fromError(e, made.length ? `Added ${made.length} of ${lines.length} tasks` : "Couldn’t add to Tasks");
    if (!made.length) return;
  }
  const n = made.length;
  offerUndo(
    {
      label: n === 1 ? 'Add to Tasks' : `Add ${n} tasks`,
      do: () => api.db.rowsRestore({ ids: made }).then(() => undefined),
      undo: () => api.db.rowsDelete({ ids: made }).then(() => undefined),
    },
    n === 1 ? 'Added to Tasks' : `Added ${n} tasks to Tasks`,
    n === 1 && detail ? { description: detail } : {},
  );
}

/** The line the cursor is in, for "/task" and the command palette. */
export function currentLine(editor: Editor): BlockInfo | null {
  const b = currentBlock(editor.state);
  const line = b && taskLines([b])[0];
  // "/task" alone on a line is the question, not a task.
  return line && !/^\/\S*$/.test(line.text) ? b : null;
}
