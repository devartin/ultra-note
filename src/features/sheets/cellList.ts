/**
 * Choosing from a cell's dropdown list while typing: the choices, which ones the typed text leaves, and the marked one.
 * The keyboard stays in the cell; the list under it is only drawn (CellListPop.tsx).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/backend';
import { listAt } from './engine/listAt';
import type { GridController } from './GridController';
import { regionChoice } from './region';

export interface ListState {
  shown: string[];
  index: number;
  strict: boolean;
  /** The list is on screen. */
  open: boolean;
}

/** The choices that go on or contain what is typed, the ones that begin with it first. */
export function matching(values: string[], typed: string): string[] {
  const q = typed.trim().toLowerCase();
  if (!q) return values;
  const begins = values.filter((v) => v.toLowerCase().startsWith(q));
  return [...begins, ...values.filter((v) => !begins.includes(v) && v.toLowerCase().includes(q))];
}

/** The list for a text. Nothing typed yet: all of them, with the cell's own value marked. */
export function listFor(values: string[], strict: boolean, text: string, original: string, all: boolean): Omit<ListState, 'open' | 'strict'> {
  if (all) return { shown: values, index: Math.max(strict ? 0 : -1, values.findIndex((v) => v.toLowerCase() === original.trim().toLowerCase())) };
  const shown = matching(values, text);
  const exact = shown.findIndex((v) => v.toLowerCase() === text.trim().toLowerCase());
  // A free list never swaps a new word for one that only looks like it: Enter takes what was typed.
  return { shown, index: exact >= 0 ? exact : strict && shown.length ? 0 : -1 };
}

export function useCellList(ctrl: GridController) {
  const { r, c } = ctrl.edit && ctrl.edit.sheetId === ctrl.sheetId ? ctrl.edit : ctrl.active;
  const here = listAt(ctrl.lists, r, c);
  const edit = ctrl.edit?.origin === 'cell' && ctrl.edit.sheetId === ctrl.sheetId ? ctrl.edit : null;
  const [loaded, setLoaded] = useState<{ key: string; values: string[]; strict: boolean } | null>(null);
  const [moved, setMoved] = useState<{ text: string; index: number } | null>(null);
  const [closed, setClosed] = useState(false);
  const key = here ? `${ctrl.sheetId}:${r}:${c}` : '';
  const version = ctrl.dataVersion;
  useEffect(() => {
    if (!key) return;
    let live = true;
    void api.sheet
      .listValues({ sheetId: ctrl.sheetId, row: r, col: c })
      .then((v) => live && setLoaded(v ? { key, strict: v.strict, values: v.values.map(regionChoice) } : null))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, version, ctrl]);
  const editing = !!edit;
  useEffect(() => {
    if (!editing) {
      setClosed(false);
      setMoved(null);
    }
  }, [editing]);
  const ready = here && loaded?.key === key ? loaded : null;
  const strict = ready?.strict ?? true;
  /** For the text as it is now: keys can come faster than renders. */
  const at = useRef<(text: string) => ListState>(() => ({ shown: [], index: -1, strict: true, open: false }));
  at.current = (text) => {
    if (!edit || !ready || closed || text.startsWith('=')) return { shown: [], index: -1, strict, open: false };
    const all = text === edit.original || !text.trim();
    const base = listFor(ready.values, strict, text, edit.original, all);
    const index = moved && moved.text === text ? Math.min(moved.index, base.shown.length - 1) : base.index;
    return { shown: base.shown, index, strict, open: base.shown.length > 0 && !(base.shown.length === 1 && base.shown[0] === text) };
  };
  const text = edit?.text ?? '';
  const state = useMemo(() => at.current(text), [text, ready, closed, moved, edit?.original, editing]); // eslint-disable-line react-hooks/exhaustive-deps

  const pick = (value: string) => {
    if (!ctrl.edit) return;
    ctrl.setEditText(value, value.length);
    void ctrl.commitEdit('down');
  };
  /** The keys of an open list; true when it was one of them. */
  const onKey = (e: { key: string; altKey: boolean; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): boolean => {
    if (!ctrl.edit) return false;
    const now = at.current(ctrl.edit.text);
    if (!now.open) return false;
    const n = now.shown.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (e.altKey && e.key === 'ArrowUp') setClosed(true);
      else setMoved({ text: ctrl.edit.text, index: now.index < 0 ? (e.key === 'ArrowDown' ? 0 : n - 1) : (now.index + (e.key === 'ArrowDown' ? 1 : n - 1)) % n });
      return true;
    }
    if (e.key === 'Escape') {
      setClosed(true);
      return true;
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.altKey && !e.metaKey && !e.ctrlKey && now.index >= 0) {
      ctrl.setEditText(now.shown[now.index], now.shown[now.index].length);
      void ctrl.commitEdit(e.key === 'Tab' ? (e.shiftKey ? 'left' : 'right') : e.shiftKey ? 'up' : 'down', { tab: e.key === 'Tab' });
      return true;
    }
    return false;
  };
  return { here: !!here, state, pick, onKey, mark: (index: number) => setMoved({ text, index }) };
}
