/**
 * Trash (§11.3 trash_list / page_restore / page_purge / trash_rows / db_rows_restore / trash_empty): for getting something
 * back. One 40px line per page or deleted row (a task, a transaction, a contact; many of one database deleted in one go
 * are one line): its name, then where it was and when it was deleted, then Restore, then "…" (open to read, delete
 * forever). A database's menu opens it on that database's rows only. From eight things there is a search field and a head per day; under that one plain list says it all. Restore puts a page back with
 * its original parent (or at the top level if that is gone); deleting forever is confirmed; Empty Trash is a job with
 * progress. More than one comes back at once: "Restore all" beside a day, or a range picked with Shift-click (or
 * Shift+arrows), then Restore in the bar; one ⌘Z puts them in Trash again. Only the rows in view are drawn once there are
 * many. Pages are purged after the retention window. A document's title opens it read-only with a "This page is in
 * Trash" banner and Restore (ED-23). The list follows deletes and restores made anywhere else while it is open
 * (`tree:changed`), so it never shows an older answer.
 */
import { useVirtualizer } from "@tanstack/react-virtual";
import { Ellipsis, Eye, RotateCcw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { navigate } from "@/app/router";
import { api, latestRequest, listen } from "@/backend";
import type { Id, PageMeta } from "@/backend/types";
import { appRequest } from "@/features/search/appRequest";
import { cn } from "@/lib/cn";
import { formatRelative, isToday } from "@/lib/dates";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useUndo, type UndoCommand } from "@/stores/undo";
import { useWorkspace } from "@/stores/workspace";
import { AlertDialog } from "@/ui/AlertDialog";
import { Button } from "@/ui/Button";
import { EmptyState } from "@/ui/EmptyState";
import { SearchField } from "@/ui/SearchField";
import { IconButton } from "@/ui/IconButton";
import { useRowKeys, type RowKeys } from "@/ui/lists/useRowKeys";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/Menu";
import { SectionHead } from "@/ui/Section";
import { PageBand } from "./PageBand";
import { PageIcon } from "./PageIcon";
import { nameOf, purgeRows, restorePages, restoreRows, rowsAgain, thingsOf, trashedAbove, wordFor, type TrashThing } from "./trashActions";
import "./shell.css";

/** The sidebar section a top-level page lists in, by its 1.0 name (Projects, Spreadsheets, Apps, Documents). */
function sectionOf(p: Pick<PageMeta, "kind" | "flags" | "appInstanceId">): string {
  if (p.flags.project) return "Projects";
  if (p.appInstanceId) return "Apps";
  return p.kind === "sheet" ? "Spreadsheets" : "Documents";
}

/** From this many pages there is something to search, and days worth a head. */
const MANY = 8;

/** Up to this many pages come back without a question. */
const ASK_ABOVE = 20;
/** With more lines than this only the ones in view are drawn (1,500 pages were 31,000 elements). */
const DRAW_ALL = 120;
const ROW_H = 40;
const HEAD_H = 56;

export const trashRequest = appRequest<{ do: "restoreAll" } | { do: "rowsOf"; id: Id; title: string }>(() => ({ t: "trash" }));

const DAY = 86_400_000;

function groupOf(ts: number, now: number): string {
  if (isToday(ts)) return "Today";
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  const start = d.getTime();
  if (ts >= start - DAY) return "Yesterday";
  if (ts >= start - 6 * DAY) return "Earlier this week";
  if (ts >= start - 29 * DAY) return "Earlier this month";
  return "Older";
}

export default function TrashPage() {
  const wsId = useWorkspace((s) => s.workspace?.id);
  const retention = useSettings((s) => s.vault?.trashRetentionDays ?? 30);
  const [items, setItems] = useState<TrashThing[] | null>(null);
  const [q, setQ] = useState("");
  /** Only the deleted rows of this database (its "…" menu, "Deleted rows"). */
  const [only, setOnly] = useState<{ id: Id; title: string } | null>(null);
  const [confirm, setConfirm] = useState<null | { kind: "one"; thing: TrashThing } | { kind: "all"; count: number } | { kind: "restore"; things: TrashThing[] }>(null);
  const [emptying, setEmptying] = useState<number | null>(null);
  const latest = useMemo(() => latestRequest(), []);

  const load = useCallback(
    (query: string) => {
      if (!wsId) return;
      const reqId = latest.next();
      thingsOf(wsId, query, only?.id)
        .then((r) => latest.isLatest(reqId) && setItems(r))
        .catch((e) => {
          if (latest.isLatest(reqId)) setItems([]);
          notify.fromError(e, "Couldn’t load Trash");
        });
    },
    [latest, wsId, only?.id],
  );

  useEffect(() => {
    const t = window.setTimeout(() => load(q), q ? 120 : 0);
    return () => window.clearTimeout(t);
  }, [load, q]);

  // Pages deleted or restored elsewhere (the sidebar, a page menu, another window, an import undo) while Trash is open:
  // ask again once the burst is over. Only a change in this workspace that trashes, restores or removes pages counts.
  const query = useRef(q);
  query.current = q;
  const listed = useRef<Set<Id>>(new Set());
  listed.current = new Set((items ?? []).map((t) => t.id));
  useEffect(() => {
    if (!wsId) return;
    let t: number | null = null;
    const soon = () => {
      if (t !== null) window.clearTimeout(t);
      t = window.setTimeout(() => load(query.current), 150);
    };
    const off = listen("tree:changed", (e) => {
      if (e.workspaceId !== wsId) return;
      // Trashed (deletedAt set), purged (removed) or restored (a listed page comes back without deletedAt).
      if (e.removed.length || e.upserted.some((m) => m.deletedAt || listed.current.has(m.id))) soon();
    });
    const offRows = listen("db:changed", soon);
    return () => {
      off();
      offRows();
      if (t !== null) window.clearTimeout(t);
    };
  }, [wsId, load]);

  const byId = useTree((s) => s.byId);
  const now = Date.now();
  const [many, setMany] = useState(false);
  // Decided by the whole list, not by what a search leaves of it.
  useEffect(() => {
    if (items && !q.trim()) setMany(items.length >= MANY);
  }, [items, q]);
  const groups = useMemo(() => {
    if (!many) return items?.length ? [{ label: "", items }] : [];
    const out: { label: string; items: TrashThing[] }[] = [];
    for (const p of items ?? []) {
      const label = groupOf(p.at, now);
      const g = out.find((x) => x.label === label);
      if (g) g.items.push(p);
      else out.push({ label, items: [p] });
    }
    return out;
  }, [items, now, many]);

  const removeLocal = (gone: readonly TrashThing[]) => {
    const ids = new Set(gone.map((t) => t.id));
    setItems((cur) => (cur ? cur.filter((t) => !ids.has(t.id)) : cur));
  };

  const back = async (things: TrashThing[]) => {
    removeLocal(things);
    setPicked(new Set());
    const pages = things.flatMap((t) => (t.page ? [t.page] : []));
    const rows = things.flatMap((t) => (t.rows ? [t.rows] : []));
    // Asked before it moves: once it is back at the top level it no longer says where it belonged.
    const above = things.length === 1 && pages.length ? await trashedAbove(pages[0]).catch(() => null) : null;
    try {
      const restored = pages.length ? await restorePages(pages.map((p) => p.id)) : [];
      const rowIds = rows.flatMap((r) => r.ids);
      await restoreRows(rowIds);
      const main = pages.length ? (restored.find((r) => r.id === pages[0].id) ?? restored[0]) : undefined;
      const ids = restored.map((r) => r.id);
      const again = async (undo: boolean) => {
        if (undo) {
          if (ids.length) await api.page.delete({ ids });
          await rowsAgain(rows);
        } else {
          if (ids.length) await restorePages(ids);
          await restoreRows(rowIds);
        }
        load(query.current);
      };
      const step: UndoCommand = { label: `Restore ${things.length === 1 && !rows[0]?.count ? "page" : wordFor(things)}`, do: () => again(false), undo: () => again(true) };
      useUndo.getState().push(step);
      if (things.length > 1) {
        step.toastId = notify.success(`Restored ${wordFor(things)}`, { description: "Each is back where it was." });
        return;
      }
      const name = nameOf(things[0]);
      if (rows.length) {
        const r = rows[0];
        const many = r.count > 1;
        step.toastId = notify.success(many ? `Restored ${wordFor(things)}` : `Restored “${name}”`, {
          description: `Back in ${r.databaseTitle || "Untitled"}.`,
          action: { label: "Open", onClick: () => navigate(many ? { t: "db", id: r.databaseId } : { t: "row", id: r.ids[0] }) },
        });
        return;
      }
      if (main) useTree.getState().reveal(main.id);
      const parent = main?.parentId ? useTree.getState().byId.get(main.parentId) : null;
      if (above && main && !main.parentId) {
        // Its page was deleted too: both can come back, one inside the other as before.
        const outer = above.parent.title || "Untitled";
        step.toastId = notify.success(`Restored “${name}”`, {
          description: `Its page “${outer}” is in Trash too.`,
          duration: 10_000,
          action: {
            label: "Restore both",
            onClick: () =>
              void (async () => {
                await restorePages([above.root.id]);
                useTree.getState().upsert([await api.page.move({ id: main.id, parentId: above.parent.id })]);
                load(query.current);
                notify.success(`Restored “${outer}”`, { description: `“${name}” is inside it again.` });
              })().catch((e) => notify.fromError(e, "Couldn’t restore the page")),
          },
        });
        return;
      }
      step.toastId = notify.success(`Restored “${name}”`, {
        description: `Back in ${parent ? parent.title || "Untitled" : sectionOf(main ?? pages[0])}.`,
        action: main ? { label: "Open", onClick: () => navigate({ t: "page", id: main.id }) } : undefined,
      });
    } catch (e) {
      notify.fromError(e, things.length > 1 ? "Couldn’t restore them all" : `Couldn’t restore “${nameOf(things[0])}”`);
      load(query.current);
    }
  };
  /** Many at once is a question first. */
  const restore = (things: TrashThing[]) => {
    if (!things.length) return;
    if (things.length > ASK_ABOVE) setConfirm({ kind: "restore", things });
    else void back(things);
  };

  const purge = async (thing: TrashThing) => {
    removeLocal([thing]);
    try {
      if (thing.page) await api.page.purge({ ids: [thing.id] });
      else await purgeRows(thing.rows!.ids);
      notify.info(thing.rows && thing.rows.count > 1 ? `Deleted ${wordFor([thing])} forever` : `Deleted “${nameOf(thing)}” forever`);
    } catch (e) {
      notify.fromError(e, `Couldn’t delete “${nameOf(thing)}”`);
      load(q);
    }
  };

  const emptyTrash = async () => {
    if (!wsId) return;
    setEmptying(0);
    try {
      const job = await api.trash.empty({ workspaceId: wsId, onEvent: (e) => e.kind === "progress" && setEmptying(e.total ? e.done / e.total : 0) });
      const { purged } = await job.result;
      setItems([]);
      notify.success("Trash emptied", { description: `${purged.toLocaleString()} ${purged === 1 ? "thing" : "things"} deleted forever.` });
    } catch (e) {
      notify.fromError(e, "Couldn’t empty Trash");
      load(q);
    } finally {
      setEmptying(null);
    }
  };

  const count = items?.length ?? 0;
  /** Empty Trash takes everything, also what a search or one database leaves out of the list. */
  const askEmpty = async () => {
    const all = wsId ? await thingsOf(wsId, "").catch(() => items ?? []) : [];
    setConfirm({ kind: "all", count: all.reduce((n, t) => n + (t.rows?.count ?? 1), 0) });
  };

  // The screen as lines, heads and pages alike, so any part of it can be drawn alone.
  const lines = useMemo(() => groups.flatMap((g) => [...(g.label ? [{ key: `head:${g.label}`, label: g.label, things: g.items }] : []), ...g.items.map((thing) => ({ key: thing.id, thing }))]), [groups]);
  const lineOf = useMemo(() => new Map(lines.map((l, i) => [l.key, i])), [lines]);
  const ids = useMemo(() => groups.flatMap((g) => g.items.map((p) => p.id)), [groups]);
  const thingOf = useMemo(() => new Map((items ?? []).map((t) => [t.id, t])), [items]);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const chosen = ids.filter((id) => picked.has(id)).map((id) => thingOf.get(id) as TrashThing);
  useEffect(() => {
    // Only what is listed can be picked: a search or a change elsewhere takes the rest out.
    if ([...picked].some((id) => !thingOf.has(id))) setPicked(new Set([...picked].filter((id) => thingOf.has(id))));
  }, [thingOf, picked]);

  const list = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const scroller = () => list.current?.closest<HTMLElement>('[data-region="content"]') ?? null;
  const windowed = lines.length > DRAW_ALL;
  const v = useVirtualizer({
    count: windowed ? lines.length : 0,
    getScrollElement: scroller,
    estimateSize: (i) => ("thing" in lines[i] ? ROW_H : HEAD_H),
    getItemKey: (i) => lines[i].key,
    overscan: 12,
    scrollMargin: margin,
  });
  useLayoutEffect(() => {
    const box = scroller();
    if (windowed && box && list.current) setMargin(list.current.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop);
  }, [windowed, many, q]);
  const rows = useRowKeys({
    ids,
    multi: true,
    selected: picked,
    onSelect: setPicked,
    onOpen: (id) => {
      const p = thingOf.get(id)?.page;
      if (p && opens(p)) navigate({ t: "page", id });
    },
    keys: { r: (some) => restore(some.map((id) => thingOf.get(id)).filter((t): t is TrashThing => !!t)) },
    scrollTo: windowed ? (i) => v.scrollToIndex(lineOf.get(ids[i]) ?? 0) : undefined,
  });
  trashRequest.useRequest(null, (r) => {
    if (r.do === "restoreAll") return void restoreAll();
    setQ("");
    setOnly({ id: r.id, title: r.title });
  });
  const restoreAll = async () => {
    // Asked for by name, perhaps before the list is here: the whole of Trash, not what a search leaves of it.
    const all = wsId ? await thingsOf(wsId, "").catch(() => []) : [];
    if (all.length) setConfirm({ kind: "restore", things: all });
    else notify.info("Trash is empty");
  };

  const line = (l: (typeof lines)[number]) =>
    "thing" in l ? (
      <TrashRow thing={l.thing} now={now} parentTitle={l.thing.page?.parentId ? (byId.get(l.thing.page.parentId)?.title ?? null) : undefined} rows={rows} onRestore={() => restore([l.thing])} onDelete={() => setConfirm({ kind: "one", thing: l.thing })} />
    ) : (
      <SectionHead
        className="emp-trash-head"
        title={l.label}
        action={
          <Button size="sm" variant="ghost" onClick={() => restore(l.things)} aria-label={`Restore all ${l.things.length} from ${l.label.toLowerCase()}`}>
            Restore all
          </Button>
        }
      />
    );

  return (
    <div>
      <PageBand
        title="Trash"
        sentence={
          <>
            Kept for {retention} days, then deleted.{" "}
            <button type="button" className="emp-link" onClick={() => navigate({ t: "settings", section: "data:trash-retention" })}>
              Change
            </button>
          </>
        }
        actions={
          count || emptying !== null ? (
            <Button variant="ghost" icon={Trash2} disabled={emptying !== null} loading={emptying !== null} onClick={() => void askEmpty()} data-trash-empty="">
              Empty Trash…
            </Button>
          ) : null
        }
        menu={
          count ? (
            <Menu>
              <MenuTrigger asChild>
                <IconButton icon={Ellipsis} label="More for Trash" />
              </MenuTrigger>
              <MenuContent align="end">
                <MenuItem icon={RotateCcw} onSelect={() => void restoreAll()}>
                  Restore everything…
                </MenuItem>
              </MenuContent>
            </Menu>
          ) : null
        }
      />
      <div className="emp-trash">
        {only ? (
          <p className="emp-trash-only">
            Only rows deleted from “{only.title || "Untitled"}”.{" "}
            <button type="button" className="emp-link" onClick={() => setOnly(null)}>
              Show all
            </button>
          </p>
        ) : null}
        {many || q ? <SearchField value={q} onChange={(e) => setQ(e.currentTarget.value)} onClear={() => setQ("")} placeholder="Search Trash" shortcut={null} aria-label="Search Trash" /> : null}

        {/* Until the list arrives the route reports busy (routeReady.ts), so it appears whole at its first frame. */}
        {items === null ? (
          <span data-route-busy="" hidden />
        ) : count === 0 ? (
          <div className="mt-6">
            <EmptyState icon={Trash2} title={q ? "Nothing matches" : "Nothing here"} body={q ? `Nothing deleted is called “${q}”.` : only ? `No row of “${only.title || "Untitled"}” was deleted in the last ${retention} days.` : `What you delete waits here for ${retention} days, in case you change your mind.`} />
          </div>
        ) : (
          <div ref={list} className={cn((many || q) && "mt-5")}>
            <div
              {...rows.list}
              role="list"
              aria-label="Deleted things. Shift and the arrows pick several, R restores them."
              className="emp-trash-list"
              style={windowed ? { ["--h" as string]: `${v.getTotalSize()}px` } : undefined}
              data-windowed={windowed ? "" : undefined}
            >
              {windowed
                ? v.getVirtualItems().map((it) => (
                    <div key={it.key} ref={v.measureElement} data-index={it.index} className="emp-trash-line" style={{ ["--y" as string]: `${it.start - margin}px` }}>
                      {line(lines[it.index])}
                    </div>
                  ))
                : lines.map((l) => <div key={l.key}>{line(l)}</div>)}
            </div>
          </div>
        )}
      </div>

      {chosen.length > 1 ? (
        <div className="emp-pick-bar" role="toolbar" aria-label="Picked things">
          <span className="tabular">{chosen.length.toLocaleString()} picked</span>
          <Button size="sm" variant="primary" icon={RotateCcw} onClick={() => restore(chosen)}>
            Restore
          </Button>
          <IconButton size="sm" icon={X} label="Clear" onClick={() => setPicked(new Set())} />
        </div>
      ) : null}

      <AlertDialog
        open={confirm?.kind === "restore"}
        onOpenChange={(o) => !o && setConfirm(null)}
        title={`Restore ${confirm?.kind === "restore" ? wordFor(confirm.things) : ""}?`}
        description="Each goes back where it was, with what was inside it."
        confirmLabel="Restore"
        onConfirm={() => {
          const c = confirm;
          setConfirm(null);
          if (c?.kind === "restore") void back(c.things);
        }}
      />
      <AlertDialog
        open={!!confirm && confirm.kind !== "restore"}
        onOpenChange={(o) => !o && setConfirm(null)}
        tone="danger"
        title={confirm?.kind === "all" ? `Delete ${confirm.count.toLocaleString()} ${confirm.count === 1 ? "thing" : "things"} forever?` : confirm?.kind === "one" ? `Delete ${confirm.thing.rows && confirm.thing.rows.count > 1 ? wordFor([confirm.thing]) : `“${nameOf(confirm.thing)}”`} forever?` : ""}
        description={
          confirm?.kind === "all"
            ? "Everything in Trash, with sub-pages, notes and attachments only they use, is removed from this computer. This can’t be undone."
            : confirm?.kind === "one" && confirm.thing.rows
              ? "The values and the notes are removed from this computer. This can’t be undone."
              : "The page, its sub-pages and attachments only they use are removed from this computer. This can’t be undone."
        }
        confirmLabel="Delete forever"
        onConfirm={async () => {
          const c = confirm;
          setConfirm(null);
          if (c?.kind === "all") await emptyTrash();
          else if (c?.kind === "one") await purge(c.thing);
        }}
      />
    </div>
  );
}

/** A document opens read-only with Restore (PageView); databases, spreadsheets and projects are restored first. */
const opens = (p: PageMeta) => p.kind === "doc" && !p.flags.project && !p.appInstanceId;

/** `parentTitle`: the page it was inside; null when that is gone too; undefined at the top level. */
function TrashRow({ thing: t, now, parentTitle, rows, onRestore, onDelete }: { thing: TrashThing; now: number; parentTitle: string | null | undefined; rows: RowKeys; onRestore: () => void; onDelete: () => void }) {
  const p = t.page;
  // Where it was: its database, the page it was inside, or the sidebar section it listed in.
  const from = t.rows ? t.rows.databaseTitle || "Untitled" : parentTitle === undefined ? sectionOf(p!) : parentTitle === null ? "a deleted page" : parentTitle || "Untitled";
  const when = formatRelative(t.at ?? now);
  const canOpen = !!p && opens(p);
  const name = nameOf(t);
  const many = !!t.rows && t.rows.count > 1;
  const open = () => navigate({ t: "page", id: t.id });
  const body = (
    <>
      <span className="emp-trash-glyph">
        {p ? <PageIcon page={p} size={16} /> : <PageIcon icon={t.rows?.icon ?? t.rows?.databaseIcon} kind="database" size={16} />}
      </span>
      <span className="title">{name}</span>
      <span className="where">
        {many ? wordFor([t]) : from}, {when}
        {p?.hasChildren ? ", with the pages inside it" : ""}
      </span>
    </>
  );
  return (
    <div role="listitem" className="emp-trash-row" aria-label={`${name}, deleted ${when}, from ${from}`} {...rows.click(t.id, () => canOpen && open())}>
      {canOpen ? (
        <a
          {...rows.row(t.id)}
          href={`#/page/${encodeURIComponent(t.id)}`}
          className="emp-trash-open"
          onClick={(e) => e.preventDefault()}
          aria-label={`Open “${name}” (read-only)`}
          data-trash-open=""
        >
          {body}
        </a>
      ) : (
        <span {...rows.row(t.id)} className="emp-trash-open">
          {body}
        </span>
      )}
      <span className="keys" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
        <Button size="sm" variant="ghost" onClick={onRestore} aria-label={`Restore “${name}”`}>
          Restore
        </Button>
        <Menu>
          <MenuTrigger asChild>
            <IconButton size="sm" icon={Ellipsis} label={`More for “${name}”`} noTooltip />
          </MenuTrigger>
          <MenuContent align="end">
            {canOpen ? (
              <MenuItem icon={Eye} onSelect={open}>
                Open to read
              </MenuItem>
            ) : null}
            <MenuItem icon={Trash2} destructive onSelect={onDelete}>
              Delete forever…
            </MenuItem>
          </MenuContent>
        </Menu>
      </span>
    </div>
  );
}
