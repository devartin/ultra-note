/**
 * The header of an app: its name, tabs and actions on the one 60px band every screen shares (shell/PageBand.tsx), and
 * the app's "…" menu at the right end of the top bar. Its setup lives in that menu with sample data, plain pages and uninstall.
 * Only live apps render it: AppPage shows a detached app's hub as an ordinary page (1.0 brief §2.1).
 */
import { Settings2 } from "lucide-react";
import type { ReactNode } from "react";
import type { LifeAppInstance } from "@/backend/types";
import { PageBand } from "@/features/shell/PageBand";
import { Button } from "@/ui/Button";
import { MenuItem } from "@/ui/Menu";
import { Tabs, type TabItem } from "@/ui/Tabs";
import { AppMenuFor } from "./AppMenuFor";
import { appVars } from "./identity";
import { openWizard } from "./wizardStore";

export interface AppHeaderProps<V extends string> {
  instance: LifeAppInstance;
  title: string;
  /** One useful sentence under the band. `null` while it loads: the line is kept (empty), so nothing below it moves
   *  when it arrives (a click or typing aimed at the field under the header would otherwise land beside it). */
  subtitle?: ReactNode;
  kpis?: ReactNode;
  tabs?: TabItem<V>[];
  tab?: V;
  onTab?: (v: V) => void;
  /** At most three; the last one may be the screen's one accent key. */
  actions?: ReactNode;
  /** More items for the app's "…" menu, above its setup. */
  menuItems?: ReactNode;
  /** What the setup item is called where it does one plain thing (Studio: what templates include). */
  setupLabel?: string;
}

export function AppHeader<V extends string>({ instance, title, subtitle, kpis, tabs, tab, onTab, actions, menuItems, setupLabel = "Change setup…" }: AppHeaderProps<V>) {
  return (
    <div style={appVars(instance.appId)}>
      <PageBand
        title={title}
        badge={
          instance.upgradeAvailable ? (
            <Button size="sm" variant="soft" title={`Look through the setup of ${title} and save it to bring the app up to date`} onClick={() => openWizard(instance.appId, { tuneup: instance.id })}>
              Update available
            </Button>
          ) : null
        }
        // Words only: the tabs name the screens, and an icon beside each would say it twice.
        tabs={tabs && tab && onTab ? <Tabs value={tab} onValueChange={onTab} items={tabs.map(({ icon: _icon, ...t }) => t)} aria-label={`${title} sections`} /> : null}
        actions={actions}
        menu={
          <AppMenuFor
            instanceId={instance.id}
            title={title}
            extra={
              <>
                {menuItems}
                <MenuItem icon={Settings2} onSelect={() => openWizard(instance.appId, { tuneup: instance.id })}>
                  {setupLabel}
                </MenuItem>
              </>
            }
          />
        }
        sentence={subtitle}
      />
      {kpis ? <div className="la-kpis px-[var(--page-gutter)]">{kpis}</div> : null}
    </div>
  );
}
