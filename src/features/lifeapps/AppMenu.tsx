/**
 * The app menu of an installed app (sample data, detach, uninstall), with its confirmation dialog. Every hub header
 * carries it: AppHeader (Tasks, Habits, Spreadsheet Studio) and the finance hubs (Money, Investments, Taxes), so
 * sample rows added at setup ("Remove them in one click later") can always be removed, and every app uninstalled.
 * Only what works is offered: sample data for apps that have some (`SAMPLE_APPS`), Detach for apps whose hub works
 * without the app link (`DETACHABLE_APPS`; the finance hubs don't, Rust refuses to detach them).
 */
import { Database, Ellipsis, FlaskConical, Trash2, Unlink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api, errorMessage } from "@/backend";
import type { LifeAppInstance } from "@/backend/types";
import { navigate } from "@/app/router";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { Dialog } from "@/ui/Dialog";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/Menu";
import { DETACHABLE_APPS, SAMPLE_APPS, identity } from "./identity";

export function AppMenu({ instance, title, extra }: { instance: LifeAppInstance; title: string; extra?: ReactNode }) {
  const id = identity(instance.appId);
  const [confirm, setConfirm] = useState<null | "uninstall" | "detach">(null);
  const [keep, setKeep] = useState(true);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  // Where the hub page lives (uninstalling with "Keep" leaves it there, an ordinary page with its pages under it).
  const hubTitle = useTree((s) => s.byId.get(instance.rootPageId)?.title) || id.name;
  // A detached hub of the app kind becomes a page listing what the app made; a document hub (Spreadsheet Studio's
  // guide) stays the document it is.
  const hubLists = useTree((s) => s.byId.get(instance.rootPageId)?.kind) !== "doc";

  const sample = async (on: boolean) => {
    try {
      const r = await api.lifeapp.sampleData({ instanceId: instance.id, on });
      const n = r.rows.toLocaleString();
      notify.success(on ? "Sample data added" : "Sample data removed", { description: `${n} ${r.rows === 1 ? "row" : "rows"}` });
      // The menu offers Add or Remove depending on whether sample rows are there (`hasSampleData`).
      await useWorkspace.getState().refreshLifeapps();
    } catch (e) {
      notify.fromError(e, "Couldn’t change sample data");
    }
  };
  const run = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm === "detach") {
        await api.lifeapp.detach({ instanceId: instance.id });
        // The hub becomes an ordinary page listing what the app made (AppPage's kept view), right here.
        notify.success(`${title} detached`, { description: hubLists ? `Its pages and databases are ordinary ones now, listed under “${hubTitle}”.` : "Its spreadsheets and pages are ordinary ones now." });
      } else {
        await api.lifeapp.uninstall({ instanceId: instance.id, keepContent: keep });
        // Rust keeps the hub page where it was (an ordinary page now, its pages and databases under it); without
        // "Keep", everything it created goes to Trash.
        notify.success(`${id.name} uninstalled`, {
          description: keep ? `Its pages and databases stay in your sidebar, under “${hubTitle}”.` : "Everything it created was moved to Trash.",
        });
        // With "Keep", go to the hub page: it lists what the app made (AppPage's kept view). Without it, the hub is
        // in Trash, so go to the apps gallery. The instance leaves the app list in the same step as the route, so no
        // frame shows the hub without its app; then the list is reloaded from the backend.
        useWorkspace.setState((s) => ({ lifeapps: s.lifeapps.filter((i) => i.id !== instance.id) }));
        navigate(keep ? { t: "page", id: instance.rootPageId } : { t: "lifeapps" }, { replace: true });
        setConfirm(null);
        void useWorkspace.getState().refreshLifeapps();
        return;
      }
      await useWorkspace.getState().refreshLifeapps();
      setConfirm(null);
    } catch (e) {
      notify.error("Something went wrong", { description: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <IconButton icon={Ellipsis} label="App menu" size="sm" />
        </MenuTrigger>
        <MenuContent align="end" width={232}>
          {/* The hub's own maintenance actions come first (e.g. Investments' Recalculate lots, fix1 walk-plain#14). */}
          {extra ? (
            <>
              {extra}
              <MenuSeparator />
            </>
          ) : null}
          {/* One of the two, by whether sample rows are there now ("Remove" whenever some are, whatever the app). */}
          {instance.hasSampleData ? (
            <MenuItem icon={Database} onSelect={() => void sample(false)}>
              Remove sample data
            </MenuItem>
          ) : SAMPLE_APPS.has(instance.appId) ? (
            <MenuItem icon={FlaskConical} onSelect={() => void sample(true)}>
              Add sample data
            </MenuItem>
          ) : null}
          {instance.hasSampleData || SAMPLE_APPS.has(instance.appId) ? <MenuSeparator /> : null}
          {!instance.detached && DETACHABLE_APPS.has(instance.appId) ? (
            <MenuItem icon={Unlink} onSelect={() => setConfirm("detach")}>
              Detach from app…
            </MenuItem>
          ) : null}
          <MenuItem icon={Trash2} destructive onSelect={() => setConfirm("uninstall")}>
            Uninstall {id.name}…
          </MenuItem>
        </MenuContent>
      </Menu>
      <Dialog
        open={!!confirm}
        onOpenChange={(o) => !o && setConfirm(null)}
        size="sm"
        title={confirm === "detach" ? `Detach ${title}?` : `Uninstall ${id.name}?`}
        description={confirm === "detach" ? `What it made stays exactly as it is, yours to edit like any other page: the ${id.name} screens, tune-ups and upgrades stop.${hubLists ? " This page then lists it all." : ""}` : "Choose what happens to what it created."}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
            <Button variant={confirm === "detach" ? "primary" : "destructive"} loading={busy} disabled={confirm === "uninstall" && !keep && typed.trim().toLowerCase() !== id.name.toLowerCase()} onClick={run}>
              {confirm === "detach" ? "Detach" : "Uninstall"}
            </Button>
          </>
        }
      >
        {confirm === "uninstall" ? (
          <div className="flex flex-col gap-3">
            <Checkbox checked={keep} onCheckedChange={setKeep} label="Keep my pages and databases" description="Recommended. Only the app link and its reminders are removed." />
            {!keep ? <Input label={`Type “${id.name}” to delete everything it created`} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} autoFocus /> : null}
          </div>
        ) : null}
      </Dialog>
    </>
  );
}

export default AppMenu;
