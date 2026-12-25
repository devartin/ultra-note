/**
 * Sheets and action sheets opened from anywhere. MobileRoot, MobileLock and MobileOnboarding render `<PhoneHost/>`,
 * which shows them; nothing here renders.
 */
import { create } from 'zustand';
import type { ReactNode } from 'react';
import type { IconComponent } from './icon';
import { primeKeyboard } from './keyboard';

export type CaptureKind = 'todo' | 'note' | 'expense' | 'photo';

export interface HostedSheet {
  id: number;
  render: (close: () => void) => ReactNode;
  closing: boolean;
}

export interface ActionSheetOptions {
  title?: string;
  message?: string;
  actions: {
    label: string;
    icon?: IconComponent;
    destructive?: boolean;
    /** Quiet, at the right: how many are in a list. */
    detail?: string;
    /** Leave it out where nothing is chosen; true for the one that is. */
    on?: boolean;
    /** What it opens starts with typing: iOS raises the keyboard only during the press, not when the sheet has gone. */
    types?: boolean;
    onPress(): void;
  }[];
  /** Quiet last line under the actions: what only the Mac can do ("On your Mac: import, rules"). Once per screen. */
  note?: string;
  /** The last button; "Cancel" when left out. */
  cancelLabel?: string;
  /** Closed without choosing. */
  onCancel?(): void;
}

interface OverlayState {
  sheets: HostedSheet[];
  action: (ActionSheetOptions & { id: number; closing: boolean }) | null;
  /** Sheets on screen, hosted here or rendered in place: the app behind them is inert. */
  open: number;
}

let seq = 0;
export const useOverlays = create<OverlayState>()(() => ({ sheets: [], action: null, open: 0 }));

/** Show a sheet. `node` renders a `PhoneSheet` with `open` and `onClose={close}`; it leaves after its own exit. */
export function openSheet(render: (close: () => void) => ReactNode): () => void {
  const id = ++seq;
  useOverlays.setState((s) => ({ sheets: [...s.sheets, { id, render, closing: false }] }));
  return () => closeSheet(id);
}

export function closeSheet(id: number): void {
  useOverlays.setState((s) => (s.sheets.some((x) => x.id === id && !x.closing) ? { sheets: s.sheets.map((x) => (x.id === id ? { ...x, closing: true } : x)) } : s));
}

/** The sheet's exit has played: take it away. */
export function removeSheet(id: number): void {
  useOverlays.setState((s) => (s.sheets.some((x) => x.id === id) ? { sheets: s.sheets.filter((x) => x.id !== id) } : s));
}

/** A short list of choices from the bottom, with Cancel. For one question ("Delete this page?") or a More menu. */
export function actionSheet(o: ActionSheetOptions): void {
  useOverlays.setState({ action: { ...o, id: ++seq, closing: false } });
}

export function closeActionSheet(): void {
  useOverlays.setState((s) => (s.action && !s.action.closing ? { action: { ...s.action, closing: true } } : s));
}

export function removeActionSheet(id: number): void {
  useOverlays.setState((s) => (s.action?.id === id ? { action: null } : s));
}

export function sheetShown(delta: 1 | -1): void {
  useOverlays.setState((s) => ({ open: Math.max(0, s.open + delta) }));
}

let renderCapture: ((p: { kind?: CaptureKind; text?: string; onClose(): void }) => ReactNode) | null = null;
/** MobileRoot hands over the (lazy) capture sheet, so this file does not import it. */
export function setCaptureRenderer(fn: typeof renderCapture): void {
  renderCapture = fn;
}

let captureOpen = false;
/** The capture sheet. Call it straight from the handler of the press: it brings the keyboard up. */
export function openCapture(kind?: CaptureKind, text?: string): void {
  if (!renderCapture || captureOpen) return;
  const render = renderCapture;
  if (kind !== 'photo') primeKeyboard();
  captureOpen = true;
  const close = openSheet((done) =>
    render({
      kind,
      text,
      onClose: () => {
        captureOpen = false;
        done();
      },
    }),
  );
  void close;
}

/** Lock, a new workspace: nothing stays open. */
export function clearOverlays(): void {
  captureOpen = false;
  useOverlays.setState({ sheets: [], action: null });
}
