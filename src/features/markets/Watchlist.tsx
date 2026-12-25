/**
 * The list at the left of Markets (§11.3 watchlist_*, calm plan D). Its head is the list's name: a menu that switches,
 * makes and renames lists, and turns the small charts on for those who want them. "+" opens the add field in the head's
 * place. The rows are one Tab stop: Up and Down walk the list and show each symbol, A sets an alert, Delete removes it
 * (Undo brings its alerts back too).
 */
import { Bell, BellRing, ChevronDown, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SymbolKey, WatchlistSymbol } from "@/backend/types";
import { currencySymbol, formatNumber } from "@/lib/format";
import { useMarket, useQuote } from "@/stores/market";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { useRowKeys } from "@/ui/lists/useRowKeys";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { NumberField } from "@/ui/NumberField";
import { Skeleton } from "@/ui/Skeleton";
import { baseCurrency } from "../finance/shared/currency";
import { useRemembered } from "../finance/shared/Fold";
import { isMoneyPrice, ticker, useWatchlists, useWatchlistsLoaded } from "./data";
import { quotePrice, QuoteRow } from "./QuoteTile";
import { SymbolSearch } from "./SymbolSearch";

/** The Markets page's own remembered choices (it is not an app, so it has no instance id). */
export const MARKETS = "markets";

/** Passing by a symbol with the arrow keys loads nothing; resting on it does. */
const FOLLOW_MS = 120;

export function WatchlistPanel({ selected, onSelect, unavailable, active, onActive, naming, onNaming: setNaming }: { selected?: SymbolKey; onSelect: (s: SymbolKey) => void; unavailable?: boolean; active: string | null; onActive: (id: string) => void; /** The name dialog: a new list, or this one again. */ naming: "new" | "rename" | null; onNaming: (v: "new" | "rename" | null) => void }) {
  const lists = useWatchlistsLoaded();
  const loaded = useWatchlists((s) => s.loaded);
  const [alertFor, setAlertFor] = useState<WatchlistSymbol | null>(null);
  const [adding, setAdding] = useState(false);
  const [detail, setDetail] = useRemembered(MARKETS, "detail");
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const list = lists.find((l) => l.id === active) ?? lists[0];
  const rows = list?.symbols ?? [];
  const follow = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(follow.current), []);
  const remove = (which: readonly string[]) => {
    if (!list) return;
    const before = list;
    const gone = list.symbols.filter((s) => which.includes(s.key));
    if (!gone.length) return;
    void useWatchlists
      .getState()
      .save({ ...list, symbols: list.symbols.filter((s) => !which.includes(s.key)) })
      .then(() => notify.undo(gone.length === 1 ? `${ticker(gone[0].key)} removed from ${list.name}` : `${gone.length} removed from ${list.name}`, () => useWatchlists.getState().save(before)));
  };
  const keys = useRowKeys({
    ids: rows.map((s) => s.key),
    onOpen: (id) => onSelect(id),
    onDelete: remove,
    onMenu: (id) => setMenuFor(id),
    keys: { a: ([id]) => setAlertFor(rows.find((s) => s.key === id) ?? null) },
  });
  const add = async (s: SymbolKey) => {
    if (list) await useWatchlists.getState().add(list.id, s);
    else await useWatchlists.getState().create("Watching", [{ key: s }]);
    onSelect(s);
  };
  return (
    <section className="mk-watch" aria-label="Watchlist">
      <div className="mk-watch-head">
        {adding ? (
          <SymbolSearch
            autoFocus
            placeholder={`Add to ${list?.name ?? "Watching"}`}
            className="flex-1"
            onPick={(s) => {
              setAdding(false);
              void add(s);
            }}
            onClose={() => setAdding(false)}
          />
        ) : (
          <>
            <Menu>
              <MenuTrigger asChild>
                <button type="button" className="mk-watch-name">
                  <h2>{list?.name ?? "Watching"}</h2>
                  <ChevronDown size={14} aria-hidden />
                </button>
              </MenuTrigger>
              <MenuContent align="start" width={220}>
                {lists.map((l) => (
                  <MenuCheckboxItem key={l.id} checked={l.id === list?.id} onCheckedChange={() => onActive(l.id)}>
                    {l.name}
                  </MenuCheckboxItem>
                ))}
                {lists.length ? <MenuSeparator /> : null}
                <MenuItem icon={Plus} onSelect={() => setNaming("new")}>
                  New list…
                </MenuItem>
                {list ? (
                  <MenuItem icon={Pencil} onSelect={() => setNaming("rename")}>
                    Rename list…
                  </MenuItem>
                ) : null}
                <MenuSeparator />
                <MenuCheckboxItem checked={detail} onCheckedChange={() => setDetail(!detail)}>
                  Small charts
                </MenuCheckboxItem>
              </MenuContent>
            </Menu>
            <IconButton icon={Plus} size="sm" label={`Add to ${list?.name ?? "Watching"}`} onClick={() => setAdding(true)} />
          </>
        )}
      </div>
      <div
        className="mk-watch-rows"
        {...keys.list}
        onFocus={(e) => {
          keys.list.onFocus(e);
          const id = (e.target as HTMLElement).dataset.rowKey;
          if (!id || id === selected || !(e.target as HTMLElement).matches(":focus-visible")) return;
          window.clearTimeout(follow.current);
          follow.current = window.setTimeout(() => onSelect(id), FOLLOW_MS);
        }}
      >
        {!loaded ? (
          Array.from({ length: 6 }, (_, k) => (
            <span key={k} className="flex items-center h-12">
              <Skeleton height={14} width="70%" />
            </span>
          ))
        ) : !rows.length ? (
          <p className="mo-none">
            Nothing here yet.{" "}
            <button type="button" className="mo-inline" onClick={() => setAdding(true)}>
              Add a symbol
            </button>
          </p>
        ) : (
          rows.map((s) => {
            const alert = !!(s.alertAbove || s.alertBelow || s.alertPct);
            return (
              <QuoteRow
                key={s.key}
                symbol={s.key}
                unavailable={unavailable}
                selected={s.key === selected}
                chart={detail}
                mark={
                  alert ? (
                    <span className="mk-alert-on" role="img" title={alertText(s)} aria-label={alertText(s)}>
                      <BellRing size={12} aria-hidden />
                    </span>
                  ) : null
                }
                row={keys.row(s.key)}
                onClick={() => onSelect(s.key)}
                trailing={
                  <span className="mk-row-end" onClick={(e) => e.stopPropagation()}>
                    <Menu open={menuFor === s.key} onOpenChange={(o) => setMenuFor(o ? s.key : null)}>
                      <MenuTrigger asChild>
                        <IconButton icon={MoreHorizontal} size="sm" tabIndex={-1} label={`More for ${ticker(s.key)}`} className="mk-row-more" />
                      </MenuTrigger>
                      <MenuContent align="end" width={200}>
                        <MenuItem icon={Bell} shortcut="A" onSelect={() => setAlertFor(s)}>
                          Price alert…
                        </MenuItem>
                        <MenuSeparator />
                        <MenuItem icon={Trash2} destructive onSelect={() => remove([s.key])}>
                          Remove from {list!.name}
                        </MenuItem>
                      </MenuContent>
                    </Menu>
                  </span>
                }
              />
            );
          })
        )}
      </div>
      {alertFor && list ? <AlertDialog listId={list.id} item={alertFor} onClose={() => setAlertFor(null)} /> : null}
      {naming ? <ListNameDialog list={naming === "rename" ? list : undefined} onClose={() => setNaming(null)} onCreated={onActive} /> : null}
    </section>
  );
}

export function alertText(s: WatchlistSymbol): string {
  const parts: string[] = [];
  // In the currency the symbol trades in, which need not be the workspace's.
  const cur = useMarket.getState().quotes[s.key]?.currency;
  if (s.alertAbove) parts.push(`above ${quotePrice(s.key, s.alertAbove, cur)}`);
  if (s.alertBelow) parts.push(`below ${quotePrice(s.key, s.alertBelow, cur)}`);
  if (s.alertPct) parts.push(`moves ${s.alertPct}% in a day`);
  return parts.length ? `Alert when ${parts.join(", or ")}` : "No alerts";
}

export function AlertDialog({ listId, item, onClose }: { listId: string; item: WatchlistSymbol; onClose: () => void }) {
  const q = useQuote(item.key);
  // An index and a currency pair are not amounts of money: no sign in their fields.
  const unit = isMoneyPrice(item.key) ? currencySymbol(q?.currency ?? baseCurrency()).trim() : undefined;
  const near = (k: number) => (q ? formatNumber(q.price * k, { maximumFractionDigits: item.key.endsWith(":FX") ? 4 : 2 }) : "");
  const [above, setAbove] = useState<number | null>(item.alertAbove ?? null);
  const [below, setBelow] = useState<number | null>(item.alertBelow ?? null);
  const [pct, setPct] = useState<number | null>(item.alertPct ?? null);
  const save = async () => {
    await useWatchlists.getState().setAlerts(listId, item.key, { ...(above ? { alertAbove: above } : {}), ...(below ? { alertBelow: below } : {}), ...(pct ? { alertPct: pct } : {}) });
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Price alert for ${ticker(item.key)}`}
      description={q ? `Now ${quotePrice(item.key, q.price, q.currency)}. It tells you at most once a day.` : "It tells you at most once a day."}
      size="sm"
      footer={
        <>
          <Button variant="ghost" className="mr-auto" onClick={() => { setAbove(null); setBelow(null); setPct(null); }}>
            Clear
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <NumberField label="Price rises above" value={above} onChange={setAbove} min={0} step={1} prefix={unit} placeholder={near(1.05)} />
        <NumberField label="Price falls below" value={below} onChange={setBelow} min={0} step={1} prefix={unit} placeholder={near(0.95)} />
        <NumberField label="Moves more than (in a day)" value={pct} onChange={setPct} min={0} max={100} step={0.5} suffix="%" />
      </div>
    </Dialog>
  );
}

function ListNameDialog({ list, onClose, onCreated }: { list?: { id: string; name: string; symbols: WatchlistSymbol[] }; onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState(list?.name ?? "");
  const save = async () => {
    if (!name.trim()) return;
    if (list) await useWatchlists.getState().save({ ...list, name: name.trim() });
    else {
      const id = await useWatchlists.getState().create(name.trim());
      if (id) onCreated(id);
    }
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={list ? "Rename list" : "New list"}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!name.trim()} onClick={() => void save()}>
            {list ? "Rename" : "Create"}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <Input label="Name" value={name} onChange={(e) => setName(e.target.value)} placeholder="For example, dividend ideas" autoFocus />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
