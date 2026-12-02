/**
 * Life-app landing header (§6.5, PROGRAMME-v3): the h1 (no icon beside it, as Money, Investments and Taxes: DESIGN §5
 * "no icons in headings") and a one-line subtitle, underline tabs, and the app menu — Tune up, sample data, detach and uninstall (with typed confirmation
 * for removing content). `kpis` stays for hubs that still pass a row; Life OS and Habits lead with their work instead.
 * Only live apps render it: AppPage shows a detached app's hub as an ordinary page (1.0 brief §2.1).
 */
import { Settings2 } from "lucide-react";
import type { ReactNode } from "react";
import type { LifeAppInstance } from "@/backend/types";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Tabs, type TabItem } from "@/ui/Tabs";
import { AppMenuFor } from "./AppMenuFor";
import { appVars } from "./identity";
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
  return (
    <header className="la-hero" style={appVars(instance.appId)}>
      <div className="la-hero-inner">
        <div className="la-hero-row">
          {/* The title keeps its whole width: when it and the actions don't fit on one line (a narrow window), the
              actions move to a line of their own instead of cutting the title short (fix1 r2, "Spreadshe…" at 900 px). */}
          <div className="la-hero-title">
            <div className="flex items-center gap-2">
              <h1 className="truncate">{title}</h1>
              {instance.upgradeAvailable ? <Badge tone="accent" dot>Update available</Badge> : null}
            </div>
            {subtitle !== undefined && subtitle !== false && subtitle !== "" ? <div className="la-hero-sub mt-0.5 truncate text-body-sm text-secondary">{subtitle ?? "\u00a0"}</div> : null}
          </div>
          <div className="la-hero-actions">
            {actions}
            <Button variant="secondary" size="sm" icon={Settings2} onClick={() => openWizard(instance.appId, { tuneup: instance.id })}>
              Tune up
            </Button>
            <AppMenuFor instanceId={instance.id} title={title} />
          </div>
        </div>
        {kpis ? <div className="la-kpis">{kpis}</div> : null}
        {tabs && tab && onTab ? <Tabs className="la-tabs" value={tab} onValueChange={onTab} items={tabs} aria-label={`${title} sections`} /> : null}
      </div>
    </header>
  );
}
