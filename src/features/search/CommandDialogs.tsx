/** The dialogs palette commands open from any screen (commandDialogStore.ts), each loaded the first time it is asked for. */
import { lazy, Suspense, useEffect, useState } from "react";
import type { PageMeta } from "@/backend/types";
import { askCommandDialog, useCommandDialog } from "./commandDialogStore";

const GoogleExportDialog = lazy(() => import("@/features/integrations/GoogleExport"));

export function CommandDialogs() {
  const dialog = useCommandDialog((s) => s.dialog);
  // Kept after it closes, so the dialog can play its exit with the page it was about.
  const [last, setLast] = useState<PageMeta | null>(null);
  useEffect(() => {
    if (dialog) setLast(dialog.meta);
  }, [dialog]);
  const meta = dialog?.meta ?? last;
  return meta ? (
    <Suspense fallback={null}>
      <GoogleExportDialog open={!!dialog} onOpenChange={(o) => !o && askCommandDialog(null)} meta={meta} />
    </Suspense>
  ) : null;
}
