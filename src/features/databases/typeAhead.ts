/**
 * Type-ahead for a new row: keys typed between "New" and the new row's title taking focus (the row is created, the
 * peek opens and loads it) name the row instead of being lost or pressing the focused "New" button again (Space,
 * Enter). `startTypeAhead` is called by `newRow({ open: true })`; the row page takes the text when it focuses the
 * title of a new row. Keys aimed at a field, shortcuts, a click, Tab or Esc, or 2.5 s without the title, end it.
 */

let active: { text: string; until: number; end: () => void } | null = null;

const isField = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));

export function stopTypeAhead(): void {
  active?.end();
  active = null;
}

/** `first`: a letter that asked for the row itself. */
export function startTypeAhead(ms = 2500, first = ''): void {
  stopTypeAhead();
  const onKey = (e: KeyboardEvent) => {
    if (!active) return;
    if (performance.now() > active.until) return stopTypeAhead();
    if (isField(e.target) || e.isComposing) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' || e.key === 'Tab') return stopTypeAhead();
    if (e.key.length === 1) active.text += e.key;
    else if (e.key === 'Backspace') active.text = active.text.slice(0, -1);
    else if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
  };
  const onPointer = () => stopTypeAhead();
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', onPointer, true);
  active = {
    text: first,
    until: performance.now() + ms,
    end: () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    },
  };
}

/** A new row is being created and opened (a type-ahead is running): the row page is a fresh row, not one reopened. */
export function typingAhead(): boolean {
  return !!active && performance.now() <= active.until;
}

/** The text typed ahead (and the end of the type-ahead). */
export function takeTypeAhead(): string {
  const text = active && performance.now() <= active.until ? active.text : '';
  stopTypeAhead();
  return text;
}
