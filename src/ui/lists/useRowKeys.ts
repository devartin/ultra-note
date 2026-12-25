/**
 * A list you can drive from the keyboard (calm plans of Tasks, Investments, Money, databases): one Tab stop for the whole
 * list, arrows to move, Enter opens, Space ticks, Shift+F10 or the menu key opens the row's menu, and any keys of the
 * screen's own. How to use it: any list that has it (Tasks, for one).
 *
 *   const rows = useRowKeys({ ids, onOpen, onToggle, keys: { t: (ids) => today(ids) } });
 *   <ul {...rows.list}>{items.map((x) => <li key={x.id}><button {...rows.row(x.id)}>…</button></li>)}</ul>
 *
 * Moving re-renders nothing: the two rows involved are changed directly (`tabindex`, `data-row-active`), and `row(id)` says
 * the same at the next render, so React and the page agree. The focus never falls out of the list: when its row goes away
 * (ticked, moved, deleted), it goes to the row that takes the place, or to `onEmpty` when that was the last one.
 */
import { useLayoutEffect, useReducer, useRef, type FocusEvent, type KeyboardEvent, type MouseEvent } from "react";
import { isEditableTarget } from "@/app/shortcuts";
import { isMac } from "@/lib/platform";
import { pressed, pressedIn } from "./keys";
import { moveBy, placeOf, rangeOf } from "./rowMoves";

/** "follow": stay with this row when it moves. Anything else: the cursor keeps its place in the list. */
export type RowResult = "follow" | void | Promise<unknown> | boolean | null | undefined;

export interface RowMenuAt {
  x: number;
  y: number;
  row: HTMLElement;
}

export interface RowKeysOptions {
  /** The rows on screen, top to bottom, over all sections (rows of closed sections left out). */
  ids: readonly string[];
  /** Enter. Without it Enter presses the row as a click would. */
  onOpen?: (id: string) => RowResult;
  /** Shift+Enter: at the side. */
  onPeek?: (id: string) => RowResult;
  /** Space. */
  onToggle?: (id: string) => RowResult;
  /** Right (true) and Left (false). */
  onExpand?: (id: string, open: boolean) => RowResult;
  /** Delete and Backspace: the selected rows, or the one with the cursor. */
  onDelete?: (ids: string[]) => RowResult;
  /** Shift+F10, the menu key and "." . Without it the row gets the right-click a mouse would give it. */
  onMenu?: (id: string, at: RowMenuAt) => void;
  /** Keys of your own, by spec ("t", "shift+t", "alt+arrowup"); they get the selected rows, or the one with the cursor. */
  keys?: Readonly<Record<string, (ids: string[]) => RowResult>>;
  /** The last row went away while the list had the focus. */
  onEmpty?: () => void;
  /** Up on the first row (to the field above, for example). */
  onTop?: () => void;
  /** A list that draws only the rows in view: bring this one in. */
  scrollTo?: (index: number) => void;
  /** Several rows at once: Shift+arrows, `x`, Cmd/Ctrl+A, Esc, and the clicks of `rows.click`. */
  multi?: boolean;
  /** The selection, if you keep it yourself (with `onSelect`). */
  selected?: ReadonlySet<string>;
  onSelect?: (selected: ReadonlySet<string>) => void;
  /** J and K move down and up as well. */
  jk?: boolean;
}

export interface RowProps {
  "data-row-key": string;
  "data-row-active"?: "";
  "data-row-selected"?: "";
  "aria-selected"?: boolean;
  tabIndex: 0 | -1;
}

export interface RowKeys {
  /** Spread on one element around all the rows. */
  readonly list: {
    ref: (el: HTMLElement | null) => void;
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
    onKeyUp: (e: KeyboardEvent<HTMLElement>) => void;
    onFocus: (e: FocusEvent<HTMLElement>) => void;
    onBlur: (e: FocusEvent<HTMLElement>) => void;
  };
  /** Spread on the row, or on its title button: the element that takes the focus. */
  row(id: string): RowProps;
  /** For `multi`: spread on the row; a plain click goes to `onPlain`. */
  click(id: string, onPlain?: (e: MouseEvent<HTMLElement>) => void): { onMouseDown: (e: MouseEvent<HTMLElement>) => void; onClick: (e: MouseEvent<HTMLElement>) => void };
  readonly selected: ReadonlySet<string>;
  select(ids: Iterable<string>): void;
  /** The row with the cursor (the one Tab goes to). */
  active(): string | null;
  /** Focus a row, or the one used last. False when the list is empty. */
  focus(id?: string): boolean;
}

const NONE: ReadonlySet<string> = new Set();
const OVERLAY = '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]';
/** How long after a key an id that moved still counts as moved by that key. */
const ACTED_MS = 1500;
const noFocus = () => !document.activeElement || document.activeElement === document.body;

class Controller implements RowKeys {
  options!: RowKeysOptions;
  /** The rows of the render under way, and those of the last one that reached the page. */
  ids: readonly string[] = [];
  private shown: readonly string[] | null = null;
  own: ReadonlySet<string> = NONE;
  private el: HTMLElement | null = null;
  private cursor: string | null = null;
  private anchor: string | null = null;
  /** The focus is in the list, or in a menu or dialog opened from it. */
  private mine = false;
  private acted: { id: string; at: number; until: number } | null = null;
  private wait = 0;

  constructor(private readonly render: () => void) {}

  readonly list: RowKeys["list"] = {
    ref: (el) => {
      if (this.el === el) return;
      this.el = el;
      if (el) document.addEventListener("focusin", this.elsewhere);
      else {
        document.removeEventListener("focusin", this.elsewhere);
        cancelAnimationFrame(this.wait);
        this.mine = false;
      }
    },
    onKeyDown: (e) => this.keydown(e),
    onKeyUp: (e) => {
      // Space presses a button when it comes up; it has done its work on the way down.
      if (e.key === " " && this.options.onToggle && (e.target as HTMLElement).dataset?.rowKey) e.preventDefault();
    },
    onFocus: (e) => {
      if (!this.el?.contains(e.target)) return;
      this.mine = true;
      const id = this.idAt(e.target);
      if (id) this.setCursor(id);
    },
    onBlur: (e) => {
      const to = e.relatedTarget as Element | null;
      if (to ? !this.el?.contains(to) && !to.closest(OVERLAY) : document.hasFocus()) this.mine = false;
    },
  };

  get selected(): ReadonlySet<string> {
    return this.options.selected ?? this.own;
  }

  active = (): string | null => (this.cursor !== null && this.ids.includes(this.cursor) ? this.cursor : (this.ids[0] ?? null));

  row = (id: string): RowProps => {
    const here = this.active() === id;
    const chosen = !!this.options.multi && this.selected.has(id);
    return {
      "data-row-key": id,
      ...(here && this.cursor === id ? { "data-row-active": "" as const } : null),
      ...(chosen ? { "data-row-selected": "" as const } : null),
      ...(this.options.multi ? { "aria-selected": chosen } : null),
      tabIndex: here ? 0 : -1,
    };
  };

  click: RowKeys["click"] = (id, onPlain) => ({
    onMouseDown: (e) => {
      // A Shift+click extends the rows, not the text between them.
      if (this.options.multi && e.shiftKey) e.preventDefault();
    },
    onClick: (e) => {
      if (this.options.multi && (e.shiftKey || (isMac ? e.metaKey : e.ctrlKey))) {
        e.preventDefault();
        e.stopPropagation();
        if (e.shiftKey) this.extendTo(id);
        else this.flip(id);
        this.focus(id);
        return;
      }
      onPlain?.(e);
    },
  });

  select = (ids: Iterable<string>): void => {
    const next = new Set(ids);
    this.options.onSelect?.(next);
    if (!this.options.selected) {
      this.own = next;
      this.render();
    }
  };

  focus = (id?: string): boolean => {
    const to = id !== undefined && this.ids.includes(id) ? id : this.active();
    if (to === null) return false;
    this.reach(to);
    return true;
  };

  /** Called at every commit: keeps the focus in the list when its row went away or moved off under a key. */
  update(options: RowKeysOptions): void {
    this.options = options;
    const ids = (this.ids = options.ids);
    const before = this.shown;
    this.shown = ids;
    if (!before || before === ids) return;
    if (before.length === ids.length && before.every((id, i) => id === ids[i])) return;
    if (!options.selected && this.own.size) {
      const left = new Set(ids);
      const kept = [...this.own].filter((id) => left.has(id));
      if (kept.length !== this.own.size) this.select(kept);
    }
    const cur = this.cursor;
    if (cur === null) return;
    const gone = !ids.includes(cur);
    const acted = this.acted && this.acted.id === cur && performance.now() < this.acted.until ? this.acted : null;
    // With this row where it was, compared with the rows around it, nothing has moved.
    const movedOff = !gone && !!acted && placeOf(cur, before, ids) !== placeOf(cur, ids, ids);
    if (!gone && !movedOff) return;
    this.acted = null;
    const next = placeOf(cur, before, ids);
    if (!this.mine) {
      if (gone) this.cursor = next;
      return;
    }
    if (next === null) {
      if (gone) this.settle(null);
      return;
    }
    this.setCursor(next);
    this.settle(next);
  }

  // ── inside

  private elsewhere = (e: globalThis.FocusEvent): void => {
    const t = e.target as Element | null;
    if (this.mine && t && !this.el?.contains(t) && !t.closest?.(OVERLAY)) this.mine = false;
  };

  private find(id: string): HTMLElement | null {
    return this.el?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(id)}"]`) ?? null;
  }

  /** The row an element belongs to: around it, or beside it when `row()` sits on the title button. */
  private idAt(target: EventTarget | null): string | null {
    let el = target instanceof HTMLElement ? target : null;
    const around = el?.closest<HTMLElement>("[data-row-key]");
    if (around && this.el?.contains(around)) return around.dataset.rowKey ?? null;
    for (; el && el !== this.el; el = el.parentElement) {
      const inside = el.querySelectorAll<HTMLElement>("[data-row-key]");
      if (inside.length) return inside.length === 1 ? (inside[0].dataset.rowKey ?? null) : null;
    }
    return null;
  }

  private setCursor(id: string): void {
    const was = this.active();
    if (was !== null && was !== id) {
      const el = this.find(was);
      el?.setAttribute("tabindex", "-1");
      el?.removeAttribute("data-row-active");
    }
    this.cursor = id;
    const el = this.find(id);
    el?.setAttribute("tabindex", "0");
    el?.setAttribute("data-row-active", "");
  }

  /** Focus a row, drawing it first in a list that shows only what is in view. */
  private reach(id: string): void {
    cancelAnimationFrame(this.wait);
    this.setCursor(id);
    const go = (tries: number) => {
      const el = this.find(id);
      if (el) {
        this.mine = true;
        el.setAttribute("tabindex", "0");
        el.setAttribute("data-row-active", "");
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: "nearest" });
        return;
      }
      if (tries === 20) this.options.scrollTo?.(this.ids.indexOf(id));
      if (tries > 0) this.wait = requestAnimationFrame(() => go(tries - 1));
    };
    go(20);
  }

  /** The same once a menu or dialog that did it has closed; not if the person has gone somewhere else meanwhile. */
  private settle(id: string | null, tries = 90): void {
    cancelAnimationFrame(this.wait);
    const at = document.activeElement;
    if (at?.closest(OVERLAY) && !this.el?.closest(OVERLAY)) {
      if (tries > 0) this.wait = requestAnimationFrame(() => this.settle(id, tries - 1));
      return;
    }
    if (!noFocus() && !this.el?.contains(at)) return;
    if (id === null) {
      this.cursor = null;
      this.options.onEmpty?.();
    } else this.reach(id);
  }

  private targets(id: string): string[] {
    const sel = this.selected;
    return this.options.multi && sel.has(id) ? this.ids.filter((x) => sel.has(x)) : [id];
  }

  private flip(id: string): void {
    const next = new Set(this.selected);
    if (!next.delete(id)) next.add(id);
    this.anchor = id;
    this.select(next);
  }

  private extendTo(id: string): void {
    const from = this.anchor !== null && this.ids.includes(this.anchor) ? this.anchor : (this.active() ?? id);
    this.anchor = from;
    this.select(rangeOf(this.ids, from, id));
  }

  private act(id: string, run: () => RowResult): void {
    const acted = { id, at: this.ids.indexOf(id), until: performance.now() + ACTED_MS };
    this.acted = acted;
    if (run() === "follow" && this.acted === acted) this.acted = null;
  }

  private openMenu(id: string, row: HTMLElement): void {
    const r = row.getBoundingClientRect();
    const at = { x: Math.round(r.left + Math.min(24, r.width / 2)), y: Math.round(r.top + r.height / 2), row };
    if (this.options.onMenu) this.options.onMenu(id, at);
    else row.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: at.x, clientY: at.y }));
  }

  private keydown(e: KeyboardEvent<HTMLElement>): void {
    const { options: o, el: list } = this;
    const target = e.target as HTMLElement;
    // Keys from a menu opened by a row travel up through React although the menu is not in the list.
    if (!list || e.defaultPrevented || e.nativeEvent.isComposing || !list.contains(target) || isEditableTarget(target)) return;
    const id = this.idAt(target) ?? this.active();
    if (id === null) return;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    const row = this.find(id);

    // The screen's own keys first, on the row itself (a button inside it keeps its own).
    const onRow = !!row && target === row;
    const own = onRow || !target.closest("button, a, [role='button'], [role='checkbox']") ? pressedIn(e.nativeEvent, o.keys) : undefined;
    if (own) {
      done();
      if (!e.repeat) this.act(id, () => own(this.targets(id)));
      return;
    }

    if ((e.key === "F10" && e.shiftKey && plain) || (e.key === "ContextMenu" && plain) || (onRow && pressed(e.nativeEvent, "."))) {
      if (row) (done(), this.openMenu(id, row));
      return;
    }
    if (o.multi && (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey && e.code === "KeyA") return done(), this.select(this.ids);
    if (!plain) return;

    const step =
      e.key === "ArrowDown" || (o.jk && !e.shiftKey && pressed(e.nativeEvent, "j")) ? 1
      : e.key === "ArrowUp" || (o.jk && !e.shiftKey && pressed(e.nativeEvent, "k")) ? -1
      : e.key === "Home" ? -Infinity
      : e.key === "End" ? Infinity
      : e.key === "PageDown" ? this.page(row)
      : e.key === "PageUp" ? -this.page(row)
      : 0;
    if (step) {
      done();
      const to = step === -Infinity ? this.ids[0] : step === Infinity ? this.ids[this.ids.length - 1] : moveBy(this.ids, id, step);
      if (!to) return;
      if (to === id && step === -1 && !e.shiftKey && o.onTop) return o.onTop();
      if (o.multi && e.shiftKey) {
        if (this.anchor === null || !this.selected.has(id)) this.anchor = id;
        this.extendTo(to);
      } else this.anchor = null;
      this.reach(to);
      return;
    }

    if (!onRow) return;
    if (e.key === "Enter") {
      if (e.shiftKey && !o.onPeek) return;
      done();
      if (e.repeat) return;
      if (e.shiftKey) this.act(id, () => o.onPeek?.(id));
      else if (o.onOpen) this.act(id, () => o.onOpen?.(id));
      else row?.click();
    } else if (e.key === " " && !e.shiftKey && (o.onToggle || o.multi)) {
      done();
      if (e.repeat) return;
      if (o.onToggle) this.act(id, () => o.onToggle?.(id));
      else this.flip(id);
    } else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && !e.shiftKey && o.onExpand) {
      done();
      o.onExpand(id, e.key === "ArrowRight");
    } else if ((e.key === "Delete" || e.key === "Backspace") && !e.shiftKey && o.onDelete) {
      done();
      if (!e.repeat) this.act(id, () => o.onDelete?.(this.targets(id)));
    } else if (o.multi && pressed(e.nativeEvent, "x")) {
      done();
      this.flip(id);
    } else if (e.key === "Escape" && o.multi && this.selected.size) {
      done();
      this.anchor = null;
      this.select(NONE);
    }
  }

  /** About one screen of rows. */
  private page(row: HTMLElement | null): number {
    const h = row?.closest("li, tr, [role='row']")?.getBoundingClientRect().height || row?.getBoundingClientRect().height || 36;
    return Math.max(1, Math.floor((window.innerHeight * 0.7) / h));
  }
}

export function useRowKeys(options: RowKeysOptions): RowKeys {
  const [, render] = useReducer((n: number) => n + 1, 0);
  const ref = useRef<Controller | null>(null);
  const c = (ref.current ??= new Controller(render));
  // Read while rendering (`row`, `selected`), so they are this render's own; what follows from a change waits for the commit.
  c.options = options;
  c.ids = options.ids;
  useLayoutEffect(() => c.update(options));
  return c;
}
