/** Adding and removing an app's sample rows, from its menu and from the palette. */
import { api } from "@/backend";
import type { LifeAppInstance } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { useWorkspace } from "@/stores/workspace";

export async function setSampleData(instance: LifeAppInstance, on: boolean): Promise<void> {
  try {
    const r = await api.lifeapp.sampleData({ instanceId: instance.id, on });
    notify.success(on ? "Sample data added" : "Sample data removed", { description: `${r.rows.toLocaleString()} ${r.rows === 1 ? "row" : "rows"}` });
    // The menu offers Add or Remove depending on whether sample rows are there (`hasSampleData`).
    await useWorkspace.getState().refreshLifeapps();
  } catch (e) {
    notify.fromError(e, "Couldn’t change sample data");
  }
}
