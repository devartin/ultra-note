/** Choosing a category for a transaction: one popover, used by the list, the Overview, the import and the selection bar. */
import { ArrowLeftRight, Check, ChevronDown, Search } from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import type { Id } from "@/backend/types";
import { hue } from "@/charts/hue";
import { Popover, PopoverContent, PopoverTrigger } from "@/ui/Popover";
import { categoryHues } from "../shared/categoryColor";
import { isIncomeGroup } from "../shared/figures";
import type { Account, Category } from "./ledger";

/** Categories as a list offers them: what money goes out on first and income last, the other way round for money that came in. */
export function inOrder<C extends { group: string }>(categories: readonly C[], income = false): C[] {
  const [into, out] = [categories.filter((c) => isIncomeGroup(c.group)), categories.filter((c) => !isIncomeGroup(c.group))];
  return income ? [...into, ...out] : [...out, ...into];
}

/**
 * Searchable, grouped category picker (popover). With `transfer`, its first row says the money went to (or came from)
 * another of the person's accounts, and lists them: that is not spending, so it needs no category.
 */
export function CategoryPicker({ categories: all, value, onChange, trigger, transfer, income = false }: { categories: Category[]; value: Id | null; onChange: (id: Id | null) => void; trigger: React.ReactElement; transfer?: { accounts: Account[]; out: boolean; onPick: (accountId: Id) => void }; /** Money that came in: its categories come first instead of last. */ income?: boolean }) {
  const [open, setOpen] = useState(false);
  const [moving, setMoving] = useState(false);
  const [q, setQ] = useState("");
  // Nothing is picked before a key or a letter says what: Return on a fresh list does nothing.
  const [hi, setHi] = useState(-1);
  const categories = useMemo(() => inOrder(all, income), [all, income]);
  const groups = useMemo(() => {
    const n = q.trim().toLowerCase();
    const m = new Map<string, Category[]>();
    for (const c of categories) {
      if (n && !c.name.toLowerCase().includes(n) && !c.group.toLowerCase().includes(n)) continue;
      const g = m.get(c.group) ?? [];
      g.push(c);
      m.set(c.group, g);
    }
    return [...m.entries()];
  }, [categories, q]);
  // In the order they are shown, so the arrow keys move down the list as it reads.
  const list = useMemo(() => groups.flatMap(([, cs]) => cs), [groups]);
  const hues = useMemo(() => categoryHues(categories), [categories]);
  const pick = (id: Id | null) => {
    onChange(id);
    setOpen(false);
    setQ("");
  };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); setMoving(false); if (!o) setQ(""); setHi(-1); }}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent className="fh-catpick" align="start">
        <div className="fh-catpick-search">
          <Search size={14} className="text-tertiary" />
          <input
            autoFocus
            value={q}
            placeholder="Find a category"
            onChange={(e) => {
              setQ(e.target.value);
              setHi(e.target.value.trim() ? 0 : -1);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setHi((h) => Math.min(list.length - 1, h + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHi((h) => Math.max(0, h - 1));
              } else if (e.key === "Enter" && list[hi]) {
                e.preventDefault();
                pick(list[hi].id);
              }
            }}
            aria-label="Find a category"
          />
        </div>
        {transfer?.accounts.length && !q ? (
          <button type="button" className="fh-catpick-item fh-catpick-move" aria-expanded={moving} onClick={() => setMoving((v) => !v)}>
            <ArrowLeftRight size={14} className="text-tertiary" />
            <span className="flex-1">{transfer.out ? "Transfer to my account" : "Transfer from my account"}</span>
            <ChevronDown size={12} className="fh-catpick-caret" aria-hidden />
          </button>
        ) : null}
        {moving && transfer && !q
          ? transfer.accounts.map((a) => (
              <button
                key={a.id}
                type="button"
                className="fh-catpick-item pl-8"
                onClick={() => {
                  setOpen(false);
                  transfer.onPick(a.id);
                }}
              >
                <span className="flex-1 truncate">{a.name}</span>
              </button>
            ))
          : null}
        <div className="fh-catpick-list" role="listbox">
          {groups.map(([g, cs]) => (
            <div key={g}>
              <div className="fh-catpick-group">{g}</div>
              {cs.map((c) => {
                const i = list.indexOf(c);
                return (
                  <button key={c.id} type="button" role="option" aria-selected={c.id === value} className="fh-catpick-item" data-hi={i === hi ? "" : undefined} onMouseEnter={() => setHi(i)} onClick={() => pick(c.id)}>
                    <i className="mo-dot" style={{ "--c": hue(hues.get(c.id)) } as React.CSSProperties} aria-hidden />
                    <span className="flex-1 truncate">{c.name}</span>
                    {c.id === value ? <Check size={14} className="text-accent-text" /> : null}
                  </button>
                );
              })}
            </div>
          ))}
          {!list.length ? <div className="px-3 py-6 text-center text-caption text-tertiary">No category matches</div> : null}
        </div>
        {value ? (
          <button type="button" className="fh-catpick-clear" onClick={() => pick(null)}>
            Clear category
          </button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
