/**
 * The app menu of an installed app (its setup, sample data, turning it into ordinary pages, uninstall), with
 * its confirmation dialog. Every hub header
 * carries it: AppHeader (Tasks, Habits, Spreadsheet Studio) and the finance hubs (Money, Investments, Taxes), so
 * sample rows added at setup ("Remove them in one click later") can always be removed, and every app uninstalled.
 * Only what works is offered: sample data for apps that have some (`SAMPLE_APPS`), "Turn into ordinary pages" (detach)
 * for apps whose hub works without the app link (`DETACHABLE_APPS`; Rust refuses it for the finance hubs).
 */
import { Database, Ellipsis, FileText, FlaskConical, Settings2, Trash2 } from "lucide-react";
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
import { DETACHABLE_APPS, OWN_HUBS, SAMPLE_APPS, identity } from "./identity";
import { setSampleData } from "./sample";
import { openWizard } from "./wizardStore";

export type Leaving = "uninstall" | "detach";

/** The question before an app goes: uninstalled (its pages kept or not), or turned into plain pages. */
export function LeaveAppDialog({ instance, confirm, onClose }: { instance: LifeAppInstance; confirm: Leaving | null; onClose: () => void }) {
  const id = identity(instance.appId);
  const setConfirm = (_: null) => onClose();
  const [keep, setKeep] = useState(true);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  // Where the hub page lives (uninstalling with "Keep" leaves it there, an ordinary page with its pages under it).
  const hubTitle = useTree((s) => s.byId.get(instance.rootPageId)?.title) || id.name;
  // A hub of the app kind becomes a page listing what the app made; a document hub (Spreadsheet Studio's guide) stays
  // the document it is.
  const hubLists = useTree((s) => s.byId.get(instance.rootPageId)?.kind) !== "doc";

  const run = async () => {
    if (!confirm) return;
    setBusy(true);
    try {
      if (confirm === "detach") {
        await api.lifeapp.detach({ instanceId: instance.id });
        // The hub becomes an ordinary page listing what the app made (AppPage's kept view), right here.
        notify.success(`${id.name} is plain pages now`, { description: hubLists ? `Its pages and databases are listed under “${hubTitle}”.` : "Its spreadsheets and pages are yours to edit like any other." });
        await useWorkspace.getState().refreshLifeapps();
        setConfirm(null);
        return;
      }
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
    } catch (e) {
      notify.error("Something went wrong", { description: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={!!confirm}
      onOpenChange={(o) => !o && setConfirm(null)}
      size="sm"
      title={confirm === "detach" ? `Turn ${id.name} into plain pages?` : `Uninstall ${id.name}?`}
      description={confirm === "detach" ? `What it made stays exactly as it is, yours to edit like any other page. The ${id.name} screens, its reminders and its setup go.${hubLists ? " This page then lists it all." : ""}` : "Choose what happens to what it created."}
      footer={
        <>
          <Button variant="secondary" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button variant={confirm === "detach" ? "primary" : "destructive"} loading={busy} disabled={confirm === "uninstall" && !keep && typed.trim().toLowerCase() !== id.name.toLowerCase()} onClick={run}>
            {confirm === "detach" ? "Turn into pages" : "Uninstall"}
          </Button>
        </>
      }
    >
      {confirm === "uninstall" ? <div className="flex flex-col gap-3">
        <Checkbox checked={keep} onCheckedChange={setKeep} label="Keep my pages and databases" description="Recommended. Only the app and its reminders are removed." />
        {keep ? <p className="text-body-sm text-secondary">Setting up {id.name} again later starts with an empty one. What you keep stays in Documents.</p> : <Input label={`Type “${id.name}” to delete everything it created`} value={typed} onChange={(e) => setTyped(e.currentTarget.value)} autoFocus />}
      </div> : null}
    </Dialog>
  );
}

export function AppMenu({ instance, extra }: { instance: LifeAppInstance; extra?: ReactNode }) {
  const id = identity(instance.appId);
  const [confirm, setConfirm] = useState<Leaving | null>(null);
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
          {/* The hubs with their own header (AppHeader) list their setup among the items above. */}
          {!OWN_HUBS.has(instance.appId) && !instance.detached ? (
            <MenuItem icon={Settings2} onSelect={() => openWizard(instance.appId, { tuneup: instance.id })}>
              Change setup…
            </MenuItem>
          ) : null}
          {!OWN_HUBS.has(instance.appId) && !instance.detached ? <MenuSeparator /> : null}
          {/* One of the two, by whether sample rows are there now ("Remove" whenever some are, whatever the app). */}
          {instance.hasSampleData ? (
            <MenuItem icon={Database} onSelect={() => void setSampleData(instance, false)}>
              Remove sample data
            </MenuItem>
          ) : SAMPLE_APPS.has(instance.appId) ? (
            <MenuItem icon={FlaskConical} onSelect={() => void setSampleData(instance, true)}>
              Add sample data
            </MenuItem>
          ) : null}
          {instance.hasSampleData || SAMPLE_APPS.has(instance.appId) ? <MenuSeparator /> : null}
          {!instance.detached && DETACHABLE_APPS.has(instance.appId) ? (
            <MenuItem icon={FileText} onSelect={() => setConfirm("detach")}>
              Turn into plain pages…
            </MenuItem>
          ) : null}
          <MenuItem icon={Trash2} destructive onSelect={() => setConfirm("uninstall")}>
            Uninstall {id.name}…
          </MenuItem>
        </MenuContent>
      </Menu>
      <LeaveAppDialog instance={instance} confirm={confirm} onClose={() => setConfirm(null)} />
    </>
  );
}

export default AppMenu;
