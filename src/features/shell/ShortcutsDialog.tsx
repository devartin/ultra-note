/**
 * Keyboard shortcut cheat sheet (§8.7): ⌘/ (no block selected) or `?` outside text. Platform labels (⌘ on macOS,
 * Ctrl elsewhere), filterable, grouped by where they work. The keys that work everywhere and those of the screen behind
 * are open; the other groups are one press away. The filter looks through all of them, by what a key does and by the key
 * itself ("⌘K", "ctrl d").
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { keysOf, scopesOfScreen, type ShortcutScope } from "@/app/shortcuts";
import { useUi } from "@/stores/ui";
import { Dialog } from "@/ui/Dialog";
import { Caret } from "@/ui/Disclosure";
import { Kbd } from "@/ui/Kbd";
import { SearchField } from "@/ui/SearchField";

const HIDDEN = new Set(["app.undo", "app.redo", "region.prev"]);

// The list of every screen's keys and the search by name load when the dialog is first opened, not at start.
type Lists = typeof import("@/features/search/shortcutList") & Pick<typeof import("@/features/search/names"), "searchNames">;
let lists: Lists | null = null;
function useLists(open: boolean): Lists | null {
  const [ready, setReady] = useState(lists);
  useEffect(() => {
    if (!open || ready) return;
    let live = true;
    void Promise.all([import("@/features/search/shortcutList"), import("@/features/search/names")]).then(([a, b]) => {
      lists = { ...a, searchNames: b.searchNames };
      if (live) setReady(lists);
    });
    return () => {
      live = false;
    };
  }, [open, ready]);
  return ready;
}

export function ShortcutsDialog() {
  const open = useUi((s) => s.shortcutsOpen);
  const setOpen = useUi((s) => s.setShortcutsOpen);
  const [q, setQ] = useState("");
  /** Groups opened (true) or closed (false) by hand; the rest follow the screen. */
  const [toggled, setToggled] = useState<Partial<Record<ShortcutScope, boolean>>>({});
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read as the dialog opens
  const here = useMemo(() => new Set<ShortcutScope>(["app", ...scopesOfScreen()]), [open]);
  const lists = useLists(open);
  const [edge, setEdge] = useState({ top: true, bottom: false });
  const groups = useMemo(() => {
    if (!open || !lists) return [];
    const { ALL_SHORTCUTS, SHORTCUT_SCOPES, keyWords, searchNames } = lists;
    const rows = ALL_SHORTCUTS.filter((d) => !HIDDEN.has(d.id)).map((d) => ({ d, title: d.description, keywords: [...keyWords(d), ...(d.words ?? []), SHORTCUT_SCOPES.find((s) => s.id === d.scope)?.title ?? ""] }));
    const found = q.trim() ? new Set(searchNames(q, rows).map((h) => h.item)) : null;
    // App-wide bindings, so a row of a screen that reuses one (⌘K for links in a document) can say where it applies.
    const appKeys = new Set(ALL_SHORTCUTS.filter((d) => d.scope === "app").flatMap((d) => keysOf(d)));
    // The keys that work everywhere, then the open screen's, then the rest.
    const rank = (id: ShortcutScope) => (id === "app" ? 0 : here.has(id) ? 1 : 2);
    return [...SHORTCUT_SCOPES]
      .sort((a, b) => rank(a.id) - rank(b.id))
      .map((s) => ({
        ...s,
        items: rows.filter((r) => r.d.scope === s.id && (!found || found.has(r))).map(({ d }) => ({ d, keys: keysOf(d), clash: s.id !== "app" && keysOf(d).some((k) => appKeys.has(k)) })),
      }))
      .filter((g) => g.items.length);
  }, [open, lists, q, here]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const measure = () => {
    const el = scrollRef.current;
    if (!el) return;
    const next = { top: el.scrollTop < 2, bottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 2 };
    setEdge((cur) => (cur.top === next.top && cur.bottom === next.bottom ? cur : next));
  };
  useEffect(() => {
    if (!open) return;
    const r = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(r);
  }, [open, groups, toggled]);

  return (
    <Dialog open={open} onOpenChange={(o) => (setOpen(o), o || (setQ(""), setToggled({})))} size="lg" title="Keyboard shortcuts">
      <SearchField value={q} onChange={(e) => setQ(e.currentTarget.value)} onClear={() => setQ("")} placeholder="Filter shortcuts" shortcut={null} autoFocus data-autofocus aria-label="Filter shortcuts" />
      {/* Each section spans both columns: its header first, then its rows filling the left column top-down and then
          the right, so the two columns always start level. The body fades under its edges while it can scroll. */}
      <div ref={scrollRef} className="emp-keys-scroll mt-4" data-at-top={edge.top ? "" : undefined} data-at-end={edge.bottom ? "" : undefined} onScroll={measure}>
        {groups.map((g) => {
          const rows = Math.ceil(g.items.length / 2);
          const shown = !!q.trim() || (toggled[g.id] ?? here.has(g.id));
          return (
            <section key={g.id} className="emp-keys-group" aria-label={g.title}>
              <h3 className="emp-keys-head">
                <button type="button" className="emp-keys-toggle" aria-expanded={shown} disabled={!!q.trim()} onClick={() => setToggled((t) => ({ ...t, [g.id]: !shown }))}>
                  {g.title}
                  {g.id === "formatting" || g.id === "blocks" ? <span className="emp-keys-where">{g.where}</span> : null}
                  {q.trim() ? null : <Caret open={shown} size={13} />}
                </button>
              </h3>
              {shown ? <div className="emp-keys-cols" style={{ ["--rows" as string]: rows }}>
                {g.items.map(({ d, keys, clash }, i) => (
                  <div key={d.id} className="emp-keys-row" data-col-end={i === rows - 1 || i === g.items.length - 1 ? "" : undefined}>
                    <span className="min-w-0 truncate">
                      {d.description}
                      {clash ? <span className="emp-keys-scope">{g.where}</span> : null}
                    </span>
                    <span className="flex flex-none items-center gap-1.5">
                      {keys.slice(0, 2).map((k, j) => (
                        <span key={k} className="flex items-center gap-1.5">
                          {j > 0 ? <span className="text-caption text-disabled">or</span> : null}
                          <Kbd keys={k} size="xs" />
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
              </div> : null}
            </section>
          );
        })}
        {lists && !groups.length ? <p className="py-6 text-center text-body-sm text-tertiary">No shortcuts match “{q}”.</p> : null}
      </div>
    </Dialog>
  );
}

export default ShortcutsDialog;
