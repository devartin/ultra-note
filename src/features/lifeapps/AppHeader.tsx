/**
 * Life-app landing header (§6.5, PROGRAMME-v3): a monochrome glyph (no coloured tile), the h1 and a one-line
 * subtitle, underline tabs, and the app menu — Tune up, sample data, detach and uninstall (with typed confirmation
 * for removing content). `kpis` stays for hubs that still pass a row; Life OS and Habits lead with their work instead.
 */
import { Settings2 } from "lucide-react";
import type { ReactNode } from "react";
import type { LifeAppInstance } from "@/backend/types";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Tabs, type TabItem } from "@/ui/Tabs";
import { AppMenuFor } from "./AppMenuFor";
import { appVars, identity } from "./identity";
import { openWizard } from "./wizardStore";

export interface AppHeaderProps<V extends string> {
  instance: LifeAppInstance;
  title: string;
  /** One line under the title. `null` while it loads: the line is kept (empty), so nothing below it moves when it
   *  arrives (a click or typing aimed at the field under the header would otherwise land beside it). */
  subtitle?: ReactNode;
  kpis?: ReactNode;
  tabs?: TabItem<V>[];
  tab?: V;
  onTab?: (v: V) => void;
  /** Extra buttons before the menu. */
  actions?: ReactNode;
}

export function AppHeader<V extends string>({ instance, title, subtitle, kpis, tabs, tab, onTab, actions }: AppHeaderProps<V>) {
  const id = identity(instance.appId);
  return (
    <header className="la-hero" style={appVars(instance.appId)}>
      <div className="la-hero-inner">
        <div className="la-hero-row">
          {/* The build stage's hand-off lands on this anchor (handoff.ts). */}
          <span data-app-tile={instance.appId} className="la-hero-glyph">
            <id.icon size={20} strokeWidth={1.75} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="truncate">{title}</h1>
              {instance.detached ? <Badge tone="outline">Detached</Badge> : null}
              {instance.upgradeAvailable ? <Badge tone="accent" dot>Update available</Badge> : null}
            </div>
            {subtitle !== undefined && subtitle !== false && subtitle !== "" ? <div className="mt-0.5 truncate text-body-sm text-secondary">{subtitle ?? "\u00a0"}</div> : null}
          </div>
          <div className="flex items-center gap-1">
            {actions}
            {!instance.detached ? (
              <Button variant="secondary" size="sm" icon={Settings2} onClick={() => openWizard(instance.appId, { tuneup: instance.id })}>
                Tune up
              </Button>
            ) : null}
            <AppMenuFor instanceId={instance.id} title={title} />
          </div>
        </div>
        {kpis ? <div className="la-kpis">{kpis}</div> : null}
        {tabs && tab && onTab ? <Tabs className="la-tabs" value={tab} onValueChange={onTab} items={tabs} aria-label={`${title} sections`} /> : null}
      </div>
    </header>
  );
}
