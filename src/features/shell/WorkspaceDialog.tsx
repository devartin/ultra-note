/** Names a new workspace, names the open one again, or deletes it. Mounted once by the shell (workspaces.ts opens it). */
import { useEffect, useState } from "react";
import { api } from "@/backend";
import type { Id } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { deleteWorkspace, switchWorkspace, useWorkspaceDialog } from "./workspaces";

const close = () => useWorkspaceDialog.setState({ mode: null });

export function WorkspaceDialog() {
  return (
    <>
      <NameDialog />
      <DeleteDialog />
    </>
  );
}

/** Deleting is for good, so the name is typed first (SPEC: "deleting a workspace" needs typed confirmation). */
function DeleteDialog() {
  const open = useWorkspaceDialog((s) => s.mode === "delete");
  const ws = useWorkspace((s) => s.workspace);
  const pages = useTree((s) => (open ? [...s.byId.values()].filter((p) => !p.deletedAt).length : 0));
  // The workspace it was opened for: the open one changes while it is being deleted.
  const [target, setTarget] = useState<{ id: Id; name: string; pages: number } | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open || !ws) return;
    setTarget({ id: ws.id, name: ws.name, pages });
    setTyped("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as it is when the dialog opens
  }, [open]);
  const sure = !!target && typed.trim() === target.name.trim();
  const submit = async () => {
    if (!sure || busy) return;
    setBusy(true);
    const gone = await deleteWorkspace(target.id);
    setBusy(false);
    close();
    if (gone) notify.success(`Deleted “${target.name}”`);
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && !busy && close()}
      size="sm"
      title={`Delete “${target?.name ?? ""}”?`}
      description={`Everything in it is deleted for good: ${target?.pages === 1 ? "1 page" : `${target?.pages.toLocaleString() ?? 0} pages`}, with its apps and spreadsheets. It does not go to Trash, and this can’t be undone.`}
      footer={
        <>
          <Button variant="ghost" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={!sure} loading={busy} onClick={() => void submit()}>
            Delete workspace
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input label={`Type ${target?.name ?? ""} to confirm`} value={typed} autoFocus data-autofocus autoComplete="off" onChange={(e) => setTyped(e.currentTarget.value)} />
      </form>
    </Dialog>
  );
}

function NameDialog() {
  const mode = useWorkspaceDialog((s) => (s.mode === "delete" ? null : s.mode));
  const current = useWorkspace((s) => s.workspace?.name ?? "");
  const [name, setName] = useState("");
  // The words stay while the dialog closes.
  const [shown, setShown] = useState<"new" | "rename">("new");
  useEffect(() => {
    if (!mode) return;
    setShown(mode);
    setName(mode === "rename" ? current : "");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the name as it is when the dialog opens
  }, [mode]);
  const rename = shown === "rename";
  const submit = async () => {
    const n = name.trim();
    if (!n) return;
    try {
      if (rename) await useWorkspace.getState().rename(n);
      else {
        const ws = await api.workspace.create({ name: n });
        useWorkspace.setState((s) => ({ workspaces: [...s.workspaces, ws] }));
        if (await switchWorkspace(ws.id)) notify.success(`Created “${ws.name}”`);
      }
      close();
    } catch (e) {
      notify.fromError(e, rename ? "Couldn’t rename the workspace" : "Couldn’t create the workspace");
    }
  };
  return (
    <Dialog
      open={!!mode}
      onOpenChange={(o) => !o && close()}
      size="sm"
      title={rename ? "Rename workspace" : "New workspace"}
      description={rename ? undefined : "Workspaces keep separate pages, favorites and apps on this computer."}
      footer={
        <>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!name.trim()} onClick={() => submit()}>
            {rename ? "Rename" : "Create workspace"}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <Input label="Name" value={name} maxLength={120} autoFocus data-autofocus onChange={(e) => setName(e.currentTarget.value)} />
      </form>
    </Dialog>
  );
}
