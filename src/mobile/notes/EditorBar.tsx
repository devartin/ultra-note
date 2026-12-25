/**
 * The keys above the keyboard while a document is being written (calm plan, Note): Aa, To-do and List at the left, Undo and
 * Done at the right, and two in the middle that follow the caret. Nothing scrolls. Aa puts the keyboard away and shows
 * every kind of line and every tool in its place, at the keyboard's height. What a key does is in `bar.ts`.
 */
import type { Editor } from '@tiptap/core';
import { useEditorState } from '@tiptap/react';
import { AtSign, Bold, Code, IndentDecrease, IndentIncrease, Image as ImageIcon, Info, Link2, List, ListChecks, ListCollapse, ListOrdered, Minus, Quote, Redo2, Rows3, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { insertImageFiles } from '@/features/editor/extensions/clipboard';
import { getSuggest } from '@/features/editor/extensions/suggest';
import { notify } from '@/stores/toasts';
import { shrink } from '../capture/photo';
import { actionSheet, haptic, Icon, openSheet, primeKeyboard, type IconComponent } from '../kit';
import { keyboardHeight, useKeyboard } from '../kit/keyboard';
import { applyBlock, barState, changeTableHere, shiftBlock, startMention, tableSize, type BarState, type BlockKey } from './bar';
import { LinkSheet } from './LinkSheet';
import './notes.css';

/** The panel's height before a keyboard has been seen. */
const PANEL = 300;

/** Room kept above and under the line being written. */
const ABOVE = 24;
const UNDER = 40;

/** Scrolls only as far as the caret's line needs, and not at all when it is in sight. Without the focus too: the editor's own way needs the browser's selection, which the panel has put away. */
function revealCaret(editor: Editor): void {
  const scroller = editor.view.dom.closest<HTMLElement>('[data-ph-scroll]');
  if (!scroller) return;
  const caret = editor.view.coordsAtPos(editor.state.selection.head);
  const view = scroller.getBoundingClientRect();
  const under = caret.bottom + UNDER - view.bottom;
  const above = view.top + ABOVE - caret.top;
  if (under > 0) scroller.scrollTop += Math.min(under, caret.top - ABOVE - view.top);
  else if (above > 0) scroller.scrollTop -= above;
}

/** The bar for a document's editor: give `footer` to the screen. It is there while the text has the focus. */
export function useEditorBar(editor: Editor | null): { footer: ReactNode; writing: boolean } {
  const [focused, setFocused] = useState(false);
  const [panel, setPanel] = useState(false);
  const kb = useKeyboard();
  const tall = useRef(PANEL);
  if (kb.height > 0) tall.current = kb.height;

  useEffect(() => {
    if (!editor) return;
    const on = () => {
      setFocused(true);
      setPanel(false);
    };
    const off = () => setFocused(false);
    editor.on('focus', on);
    editor.on('blur', off);
    setFocused(editor.isFocused);
    return () => {
      editor.off('focus', on);
      editor.off('blur', off);
    };
  }, [editor]);

  // The keyboard, or the panel in its place, covers the lower half: the line being written is brought above it. While one
  // is leaving and the other is there already, both take room and nothing is where it will be: wait for the end of that.
  useEffect(() => {
    if (!editor || editor.isDestroyed || !(focused || panel) || (panel && kb.height > 0)) return;
    const t = requestAnimationFrame(() => !editor.isDestroyed && revealCaret(editor));
    return () => cancelAnimationFrame(t);
  }, [editor, focused, panel, kb.height]);
  // The menu of "/" and "@" stands on the keys, so the line that opened it needs more room under it.
  const menu = useEditorState({ editor, selector: ({ editor: e }) => !!e && getSuggest(e.state).active });
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const bottom = menu ? Math.min(236, window.innerHeight * 0.34) + 24 : 40;
    editor.view.setProps({ scrollMargin: { top: 24, bottom, left: 0, right: 0 }, scrollThreshold: { top: 8, bottom: bottom - 8, left: 0, right: 0 } });
    if (menu) editor.view.dispatch(editor.state.tr.scrollIntoView().setMeta('addToHistory', false));
  }, [editor, menu]);

  const show = useCallback(
    (on: boolean) => {
      if (!editor) return;
      if (on) {
        tall.current = keyboardHeight() || tall.current;
        setPanel(true);
        editor.commands.blur();
      } else editor.view.focus();
    },
    [editor],
  );
  const done = useCallback(() => {
    setPanel(false);
    editor?.commands.blur();
  }, [editor]);

  const writing = !!editor && editor.isEditable && (focused || panel);
  return { writing, footer: writing && editor ? <EditorBar editor={editor} panel={panel} height={tall.current} onPanel={show} onDone={done} /> : null };
}

export default function EditorBar({ editor, panel = false, height = PANEL, onPanel, onDone }: { editor: Editor; panel?: boolean; height?: number; onPanel(on: boolean): void; onDone(): void }) {
  const s = useEditorState({ editor, selector: ({ editor: e }) => barState(e.state) });
  const photo = useRef<HTMLInputElement>(null);
  const run = useCallbacks(editor, s, () => photo.current?.click());
  const middle: Tool[] = s.middle === 'marks' ? ['bold', 'link'] : s.middle === 'list' ? ['outdent', 'indent'] : s.middle === 'table' ? ['table', 'photo'] : ['photo', 'mention'];
  // Right after an undo its way back is beside it.
  if (s.canRedo && s.middle !== 'marks') middle[1] = 'redo';
  return (
    // The text keeps the focus, and with it the keyboard and the selection.
    <div className="ph-note-bar" data-panel={panel ? '' : undefined} role="toolbar" aria-label="Writing" onMouseDown={(e) => e.target instanceof HTMLInputElement || e.preventDefault()}>
      <div className="ph-note-keys">
        <Key label="Styles and tools" on={panel} onPress={() => onPanel(!panel)}>
          <span className="ph-note-aa" aria-hidden>
            Aa
          </span>
        </Key>
        <Key label="To-do" on={s.block === 'todo'} disabled={s.code} onPress={() => run.block('todo')}>
          <Icon icon={ListChecks} />
        </Key>
        <Key label="Bulleted list" on={s.block === 'bullet'} disabled={s.code} onPress={() => run.block('bullet')}>
          <Icon icon={List} />
        </Key>
        <i aria-hidden />
        {middle.map((t) => (
          <ToolKey key={t} t={t} s={s} onPress={() => run.tool(t)} />
        ))}
        <i aria-hidden />
        <Key label="Undo" disabled={!s.canUndo} onPress={() => run.tool('undo')}>
          <Icon icon={Undo2} />
        </Key>
        <button type="button" className="ph-note-done" onClick={onDone}>
          Done
        </button>
      </div>
      {panel ? <Panel s={s} height={height} block={run.block} tool={run.tool} /> : null}
      <input
        ref={photo}
        type="file"
        accept="image/*"
        hidden
        tabIndex={-1}
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void addPhoto(editor, file);
        }}
      />
    </div>
  );
}

async function addPhoto(editor: Editor, file: File): Promise<void> {
  try {
    const small = await shrink(file);
    if (!editor.isDestroyed) insertImageFiles(editor, [small instanceof File ? small : new File([small], file.name || 'Photo', { type: small.type })]);
  } catch (e) {
    notify.fromError(e, 'Couldn’t add the photo');
  }
}

type Tool = 'bold' | 'link' | 'indent' | 'outdent' | 'photo' | 'mention' | 'table' | 'undo' | 'redo';
const TOOLS: Record<Tool, { label: string; icon: IconComponent }> = {
  bold: { label: 'Bold', icon: Bold },
  link: { label: 'Link', icon: Link2 },
  indent: { label: 'Indent', icon: IndentIncrease },
  outdent: { label: 'Outdent', icon: IndentDecrease },
  photo: { label: 'Photo', icon: ImageIcon },
  mention: { label: 'Mention', icon: AtSign },
  table: { label: 'Table', icon: Rows3 },
  undo: { label: 'Undo', icon: Undo2 },
  redo: { label: 'Redo', icon: Redo2 },
};
const isOn = (t: Tool, s: BarState): boolean => (t === 'bold' ? s.bold : t === 'link' ? !!s.link : false);
const isOff = (t: Tool, s: BarState): boolean =>
  t === 'indent' ? !s.canIndent : t === 'outdent' ? !s.canOutdent : t === 'undo' ? !s.canUndo : t === 'redo' ? !s.canRedo : t === 'table' ? s.middle !== 'table' : s.code && (t === 'bold' || t === 'link' || t === 'mention');

function useCallbacks(editor: Editor, s: BarState, pickPhoto: () => void) {
  const block = (key: BlockKey) => {
    haptic('tick');
    if (applyBlock(editor, key)) notify.info('The lines inside it are lines of their own now', { action: { label: 'Undo', onClick: () => editor.commands.undo() } });
  };
  const tool = (t: Tool) => {
    switch (t) {
      case 'bold':
        return void editor.commands.toggleBold();
      case 'link':
        primeKeyboard();
        return void openSheet((close) => <LinkSheet editor={editor} href={s.link} onClose={close} />);
      case 'indent':
        return shiftBlock(editor, 1);
      case 'outdent':
        return shiftBlock(editor, -1);
      case 'photo':
        return pickPhoto();
      case 'mention':
        editor.view.focus();
        return startMention(editor);
      case 'undo':
        return void editor.commands.undo();
      case 'redo':
        return void editor.commands.redo();
      case 'table':
        return tableMenu(editor);
    }
  };
  return { block, tool };
}

function tableMenu(editor: Editor): void {
  const { rows, cols } = tableSize(editor);
  const act = (label: string, op: Parameters<typeof changeTableHere>[1], shift = 0, destructive = false) => ({ label, destructive, onPress: () => void changeTableHere(editor, op, shift) });
  actionSheet({
    title: 'Table',
    actions: [
      act('Add a row below', 'insertRow', 1),
      act('Add a column after', 'insertColumn', 1),
      ...(rows > 1 ? [act('Delete this row', 'deleteRow', 0, true)] : []),
      ...(cols > 1 ? [act('Delete this column', 'deleteColumn', 0, true)] : []),
    ],
    note: 'On your Mac: moving rows and columns',
  });
}

function Key({ label, on, disabled, onPress, children }: { label: string; on?: boolean; disabled?: boolean; onPress(): void; children: ReactNode }) {
  return (
    <button type="button" className="ph-note-key" aria-label={label} aria-pressed={on === undefined ? undefined : on} disabled={disabled} onClick={onPress}>
      {children}
    </button>
  );
}

function ToolKey({ t, s, onPress }: { t: Tool; s: BarState; onPress(): void }) {
  return (
    <Key label={TOOLS[t].label} on={t === 'bold' || t === 'link' ? isOn(t, s) : undefined} disabled={isOff(t, s)} onPress={onPress}>
      <Icon icon={TOOLS[t].icon} />
    </Key>
  );
}

const TEXT: { key: BlockKey; label: string }[] = [
  { key: 'paragraph', label: 'Text' },
  { key: 'h1', label: 'Heading 1' },
  { key: 'h2', label: 'Heading 2' },
  { key: 'h3', label: 'Heading 3' },
];
const LINES: { key: BlockKey; label: string; icon: IconComponent }[] = [
  { key: 'todo', label: 'To-do', icon: ListChecks },
  { key: 'bullet', label: 'Bulleted list', icon: List },
  { key: 'numbered', label: 'Numbered list', icon: ListOrdered },
  { key: 'toggle', label: 'Toggle', icon: ListCollapse },
  { key: 'quote', label: 'Quote', icon: Quote },
  { key: 'callout', label: 'Callout', icon: Info },
  { key: 'code', label: 'Code', icon: Code },
  { key: 'divider', label: 'Divider', icon: Minus },
];
const EVERY_TOOL: Tool[] = ['bold', 'link', 'outdent', 'indent', 'photo', 'mention', 'table', 'redo'];

const tall = (height: number) => ({ height });

/** Everything in one fixed place: styles of a line, kinds of a line, tools. */
function Panel({ s, height, block, tool }: { s: BarState; height: number; block(k: BlockKey): void; tool(t: Tool): void }) {
  const line = (l: (typeof LINES)[number]) => (
    <button key={l.key} type="button" className="ph-note-line" aria-pressed={s.block === l.key} onClick={() => block(l.key)}>
      <Icon icon={l.icon} size={18} />
      <span>{l.label}</span>
    </button>
  );
  return (
    <div className="ph-note-panel" style={tall(height)}>
      <div className="ph-note-tools">
        {EVERY_TOOL.map((t) => (
          <ToolKey key={t} t={t} s={s} onPress={() => tool(t)} />
        ))}
      </div>
      <div className="ph-note-styles" role="group" aria-label="Style of the line">
        {TEXT.map((l) => (
          <button key={l.key} type="button" className="ph-note-line" aria-pressed={s.block === l.key} onClick={() => block(l.key)}>
            <span>{l.label}</span>
          </button>
        ))}
      </div>
      <div className="ph-note-lines">{LINES.map(line)}</div>
    </div>
  );
}
