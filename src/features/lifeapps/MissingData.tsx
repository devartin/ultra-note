/**
 * An app hub whose own databases are gone (deleted or in the Trash). Tune up brings them back: a database in the
 * Trash is restored with everything in it, one that was deleted for good is created again, empty (both backends'
 * tune-up treats the app's required databases this way).
 */
import type { LucideIcon } from "lucide-react";
import { Wrench } from "lucide-react";
import type { LifeAppInstance } from "@/backend/types";
import { Button } from "@/ui/Button";
import { EmptyState } from "@/ui/EmptyState";
import { useWizard } from "./wizardStore";

export function MissingData({ instance, icon, title, body }: { instance: LifeAppInstance; icon: LucideIcon; title: string; body: string }) {
  const openWizard = useWizard((s) => s.openWizard);
  return (
    <EmptyState
      icon={icon}
      title={title}
      body={body}
      actions={
        <Button variant="primary" icon={Wrench} onClick={() => openWizard(instance.appId, { tuneup: instance.id })}>
          Bring it back
        </Button>
      }
    />
  );
}
