/** Changing and deleting workspaces, and the one dialog that names or deletes one: asked from the sidebar's menu. */
import { create } from "zustand";
import { api } from "@/backend";
import type { Id } from "@/backend/types";
import { useNav } from "@/stores/nav";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { useUndo } from "@/stores/undo";
import { useWorkspace } from "@/stores/workspace";

export type WorkspaceDialogMode = "new" | "rename" | "delete";
export const useWorkspaceDialog = create<{ mode: null | WorkspaceDialogMode }>()(() => ({ mode: null }));
export const openWorkspaceDialog = (mode: WorkspaceDialogMode) => useWorkspaceDialog.setState({ mode });

/**
 * Opens another workspace on its Home. What belongs to the one you leave stays there: its history (Back would open one
 * of its pages), the page beside, and the undo stack (⌘Z would change something you can no longer see).
 */
export async function switchWorkspace(id: Id): Promise<boolean> {
  try {
    await useWorkspace.getState().open(id);
    useUndo.getState().clear();
    useUi.getState().closePeek();
    useNav.getState().reset({ t: "home" });
    return true;
  } catch (e) {
    notify.fromError(e, "Couldn’t open that workspace");
    return false;
  }
}

/**
 * Deletes a workspace and everything in it for good (there is no Trash for it; the dialog asks for its name first).
 * The open one is left first, so no screen shows pages while they are being deleted.
 */
export async function deleteWorkspace(id: Id): Promise<boolean> {
  const { workspace, workspaces } = useWorkspace.getState();
  const other = workspaces.find((w) => w.id !== id);
  if (!other) return false;
  if (workspace?.id === id && !(await switchWorkspace(other.id))) return false;
  try {
    await api.workspace.delete({ id });
    useWorkspace.setState((s) => ({ workspaces: s.workspaces.filter((w) => w.id !== id) }));
    return true;
  } catch (e) {
    notify.fromError(e, "Couldn’t delete the workspace");
    return false;
  }
}
