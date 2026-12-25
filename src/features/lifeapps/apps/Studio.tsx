/**
 * Spreadsheet Studio hub (§16.5): start from a template that already works (`lifeapp_add_workbook`: a new, ordinary
 * spreadsheet next to the hub on every press), from a blank one, or from a file or a Google Sheet; and pick up any
 * spreadsheet of the workspace. The templates are the manifest's `intent` step (the same on both backends), in the order
 * people reach for them; this file adds their glyphs.
 */
import { CircleHelp, FileInput, FileSpreadsheet, FileUp, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { createSheetAndOpen } from "@/app/commands";
import { navigate } from "@/app/router";
import { api } from "@/backend";
import type { LifeAppInstance } from "@/backend/types";
import { GoogleImportDialog } from "@/features/integrations/GoogleImport";
import { PageIcon } from "@/features/shell/PageIcon";
import { formatRelative } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/Menu";
import { Spinner } from "@/ui/Spinner";
import { AppHeader } from "../AppHeader";
import { useManifest } from "../data";
import { iconByName, identity } from "../identity";
import "./studio.css";

const GLYPHS: Record<string, string> = {
  budget: "wallet",
  loan: "landmark",
  compound: "sprout",
  split: "split",
  timesheet: "clock",
  project: "hammer",
  decision: "scale",
  inventory: "package",
  blank: "table-2",
};
const ORDER = Object.keys(GLYPHS);
/** Spreadsheets listed at rest; the rest opens in place, a page of them at a time. */
const REST = 5;
const PAGE = 50;

export default function Studio({ instance }: { instance: LifeAppInstance }) {
  const [creating, setCreating] = useState<string | null>(null);
  // The shared Google Sheets import (link check, connect guidance, the password step on an encrypted workspace,
  // progress, Cancel and Open).
  const [gsOpen, setGsOpen] = useState(false);
  const [howOpen, setHowOpen] = useState(false);
  const [count, setCount] = useState(REST);
  const manifest = useManifest(instance.appId);
  const templates = useMemo(() => {
    const all = manifest?.steps.find((st) => st.id === "intent")?.options ?? [];
    return ORDER.flatMap((v) => all.filter((o) => o.value === v));
  }, [manifest]);
  const byId = useTree((s) => s.byId);
  /** Every live spreadsheet in the workspace (what the backend's `workbook_count` counts), newest first; kept live by the tree. */
  const sheets = useMemo(() => {
    const out = [];
    for (const p of byId.values()) if (p.kind === "sheet" && !p.deletedAt) out.push(p);
    return out.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [byId]);
  const homeOf = (id: string) => {
    const parent = byId.get(byId.get(id)?.parentId ?? "");
    return parent ? `in ${parent.title || "Untitled"}` : "";
  };

  // New and imported spreadsheets go where Studio's templates go: next to the hub (inside the project that holds it, or
  // at the top level), so they list under Spreadsheets like any other.
  const hub = byId.get(instance.rootPageId);
  const sheetParent = hub?.parentId && byId.get(hub.parentId) && !byId.get(hub.parentId)?.deletedAt ? hub.parentId : null;

  const make = async (key: string, run: () => Promise<unknown>) => {
    setCreating(key);
    try {
      await run();
    } catch (e) {
      notify.fromError(e, "Couldn’t create the spreadsheet");
    } finally {
      setCreating(null);
    }
  };
  // The new spreadsheet opening is the answer: no message on top of it.
  const create = (intent: string) =>
    make(intent, async () => {
      const meta = await api.lifeapp.addWorkbook({ instanceId: instance.id, intent });
      navigate({ t: "page", id: meta.id });
    });

  const left = sheets.length - count;
  return (
    <div className="la-hub">
      <AppHeader
        instance={instance}
        title={identity("spreadsheet-studio").name}
        subtitle={sheets.length ? undefined : "Blue cells are yours to fill in. Bold cells are worked out for you."}
        actions={
          <>
            <Menu>
              <MenuTrigger asChild>
                <Button variant="ghost" icon={FileInput}>
                  Import
                </Button>
              </MenuTrigger>
              <MenuContent align="end" width={216}>
                <MenuItem icon={FileUp} onSelect={() => useUi.getState().setImportOpen(true)}>
                  A file…
                </MenuItem>
                <MenuItem icon={FileSpreadsheet} onSelect={() => window.setTimeout(() => setGsOpen(true), 0)}>
                  Google Sheets…
                </MenuItem>
              </MenuContent>
            </Menu>
            <Button variant="primary" icon={Plus} loading={creating === "new"} disabled={!!creating && creating !== "new"} onClick={() => void make("new", () => createSheetAndOpen(sheetParent))}>
              New spreadsheet
            </Button>
          </>
        }
        menuItems={
          <MenuItem icon={CircleHelp} onSelect={() => window.setTimeout(() => setHowOpen(true), 0)}>
            How these are built
          </MenuItem>
        }
        setupLabel="Choose what templates include…"
      />
      <div className="st-hub">
        <section aria-labelledby="st-templates">
          <h2 id="st-templates">Start from a template</h2>
          <div className="st-grid">
            {!manifest ? ORDER.map((k) => <div key={k} className="st-tpl" aria-hidden />) : null}
            {templates.map((t) => {
              const Icon = iconByName(GLYPHS[t.value]) ?? FileSpreadsheet;
              return (
                <button key={t.value} type="button" className="st-tpl" aria-busy={creating === t.value || undefined} onClick={() => void create(t.value)} disabled={!!creating}>
                  {creating === t.value ? <Spinner size={16} /> : <Icon size={18} strokeWidth={1.75} aria-hidden />}
                  <b>{t.label}</b>
                  <span>{t.description}</span>
                </button>
              );
            })}
          </div>
        </section>
        {sheets.length ? (
          <section aria-labelledby="st-recent">
            <h2 id="st-recent">Recent</h2>
            <ul className="st-recent">
              {sheets.slice(0, count).map((p) => (
                <li key={p.id}>
                  <button type="button" className="st-wb-row" onClick={() => navigate({ t: "page", id: p.id })}>
                    <PageIcon icon={p.icon} kind="sheet" size={16} />
                    <b>{p.title || "Untitled"}</b>
                    <small>{homeOf(p.id)}</small>
                    <time>{formatRelative(p.updatedAt)}</time>
                  </button>
                </li>
              ))}
            </ul>
            {left > 0 ? (
              <Button size="sm" variant="ghost" onClick={() => setCount((n) => (n === REST ? PAGE : n + PAGE))}>
                {`${left} more`}
              </Button>
            ) : null}
          </section>
        ) : null}
      </div>
      <GoogleImportDialog open={gsOpen} onOpenChange={setGsOpen} kind="sheet" parentId={sheetParent} />
      <Dialog open={howOpen} onOpenChange={setHowOpen} size="sm" title="How these are built" footer={<Button variant="secondary" onClick={() => setHowOpen(false)}>Done</Button>}>
        <ul className="st-how">
          <li>Blue cells are yours to change.</li>
          <li>Bold cells are the answers.</li>
          <li>The Checks tab says if something is off.</li>
          <li>Headings stay in view as you scroll.</li>
        </ul>
      </Dialog>
    </div>
  );
}
