/**
 * Apps (§6.5 entry point "Add an app"): your apps, one line each, then the ones you can add with one line of purpose and
 * one key. Tasks, Habits and Spreadsheet Studio work without answers, so Add makes them at once ("Choose options first…"
 * asks); Money, Investments and Taxes need to know a few things and open their questions. A row's menu (the "…", or
 * right-click) opens it at the side, changes its setup or uninstalls it. Names and icons come from the app identity map.
 * `#/lifeapps/<appId>` opens that app's setup directly (palette, onboarding hand-off).
 */
import { AppWindow, MoreHorizontal, PanelRight, Settings2, SlidersHorizontal, Trash2, TrendingUp, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState, type MouseEvent } from "react";
import { api } from "@/backend";
import type { LifeAppInstance, LifeAppSummary } from "@/backend/types";
import { navigate } from "@/app/router";
import { PageBand } from "@/features/shell/PageBand";
import { useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/ui/ContextMenu";
import { IconButton } from "@/ui/IconButton";
import { useRowKeys } from "@/ui/lists/useRowKeys";
import { Section } from "@/ui/Section";
import { Skeleton } from "@/ui/Skeleton";
import { LeaveAppDialog, type Leaving } from "./AppMenu";
import { APP_ORDER, identity } from "./identity";
import { appsRequest } from "./request";
import { WizardSheet } from "./WizardSheet";
import { openWizard, useWizard } from "./wizardStore";
import "./lifeapps.css";

/** Apps that need no answers to be useful. */
const READY_MADE: ReadonlySet<string> = new Set(["life-os", "habits"]);
const MARKETS = "markets";
const place = (id: string) => (APP_ORDER.includes(id) ? APP_ORDER.indexOf(id) : APP_ORDER.length);

export interface GalleryProps {
  appId?: string;
}

function openMenu(e: MouseEvent<HTMLButtonElement>) {
  e.stopPropagation();
  const r = e.currentTarget.getBoundingClientRect();
  e.currentTarget.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom + 4 }));
}

export default function Gallery({ appId }: GalleryProps) {
  const [apps, setApps] = useState<LifeAppSummary[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const instances = useWorkspace((s) => s.lifeapps);
  const wizardOpen = useWizard((s) => s.open);
  const [menu, setMenu] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ instance: LifeAppInstance; how: Leaving } | null>(null);
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    api.lifeapp.list().then(setApps).catch(() => setApps([]));
  }, [instances.length, wizardOpen]);
  useEffect(() => {
    // What is set up in this workspace, read fresh: an app set up outside this window's store (another window, a
    // background job) stands under Your apps rather than among the ones to add.
    void useWorkspace.getState().refreshLifeapps();
    api.kv
      .get({ ns: "ui.onboarding", key: "starterApps" })
      .then((v) => setPicked(Array.isArray(v) ? (v as string[]) : []))
      .catch(() => undefined);
  }, []);
  // Deep link: open the wizard (or the hub when already installed).
  useEffect(() => {
    if (!appId) return;
    const inst = useWorkspace.getState().lifeapps.find((i) => i.appId === appId && !i.detached);
    if (inst) navigate({ t: "app", instanceId: inst.id }, { replace: true });
    else openWizard(appId);
  }, [appId]);

  const leave = (instance: LifeAppInstance, how: Leaving) => {
    setLeaving({ instance, how });
    setAsking(true);
  };
  // Asked for by name (the palette).
  appsRequest.useRequest(null, (a) => {
    const instance = useWorkspace.getState().lifeapps.find((i) => i.appId === a.appId && !i.detached);
    if (!instance) return;
    if (a.do === "setup") openWizard(a.appId, { tuneup: instance.id });
    else leave(instance, a.how);
  });

  const installed = useMemo(() => new Map(instances.filter((i) => !i.detached).map((i) => [i.appId, i] as const)), [instances]);
  const sorted = useMemo(() => [...(apps ?? [])].sort((a, b) => place(a.id) - place(b.id)), [apps]);
  const mine = sorted.filter((a) => installed.has(a.id));
  // The ones picked in first run come first: they were asked for.
  const toAdd = sorted.filter((a) => !installed.has(a.id)).sort((a, b) => Number(picked.includes(b.id)) - Number(picked.includes(a.id)));
  const about = (id: string) => apps?.find((a) => a.id === id)?.tagline;
  const add = (id: string) => openWizard(id, READY_MADE.has(id) ? { express: true } : undefined);
  const open = (id: string) => {
    if (id === MARKETS) navigate({ t: "markets" });
    else if (installed.has(id)) navigate({ t: "app", instanceId: installed.get(id)!.id });
    else add(id);
  };
  const ids = [...mine.map((a) => a.id), MARKETS];
  const rows = useRowKeys({ ids, onOpen: open });
  const inst = menu ? installed.get(menu) : undefined;

  const own = (id: string, name: string, Icon: LucideIcon) => (
    <li key={id} className="la-app" data-app={id}>
      <button type="button" className="la-app-open" {...rows.row(id)} onClick={() => open(id)}>
        <Icon size={16} strokeWidth={1.75} aria-hidden />
        <span className="la-app-own">{name}</span>
        <span className="la-app-about">{id === MARKETS ? "Prices, charts and a list of what you watch." : about(id)}</span>
      </button>
      {id === MARKETS ? null : <IconButton size="xs" icon={MoreHorizontal} label={`Options for ${name}`} aria-haspopup="menu" className="lo-more" tabIndex={-1} onClick={openMenu} />}
    </li>
  );
  const yours = (
    <Section key="yours" title="Your apps">
      <ul className="la-apps" {...rows.list} aria-label="Your apps">
        {mine.map((a) => own(a.id, identity(a.id).name, identity(a.id).icon))}
        {own(MARKETS, "Markets", TrendingUp)}
      </ul>
    </Section>
  );
  const adding = toAdd.length ? (
    <Section key="add" title="Add an app">
      <ul className="la-apps">
        {toAdd.map((a, i) => {
          const { name, icon: Icon } = identity(a.id);
          return (
            <li key={a.id} className="la-app is-new" data-app={a.id}>
              <Icon size={16} strokeWidth={1.75} aria-hidden />
              <span className="la-app-what">
                <span className="la-app-name">{name}</span>
                <span className="la-app-about">{a.tagline}</span>
              </span>
              {READY_MADE.has(a.id) ? (
                <button type="button" className="lo-link la-app-ask" onClick={() => openWizard(a.id)}>
                  Choose options first…
                </button>
              ) : null}
              <Button size="sm" variant={i === 0 ? "primary" : "secondary"} aria-label={`Add ${name}`} onClick={() => add(a.id)}>
                Add
              </Button>
            </li>
          );
        })}
      </ul>
    </Section>
  ) : null;

  return (
    <div className="la-gallery">
      <PageBand title="Apps" />
      <ContextMenu>
        <ContextMenuTrigger
          asChild
          onContextMenu={(e) => {
            const id = (e.target as Element).closest<HTMLElement>("[data-app]")?.dataset.app;
            if (!id || id === MARKETS) return e.preventDefault();
            setMenu(id);
          }}
        >
          <div className="la-hub-body">
            <div className="la-main la-gallery-body">
              {!apps ? (
                <div className="flex flex-col gap-2" aria-label="Loading apps">
                  {Array.from({ length: 6 }, (_, k) => (
                    <Skeleton key={k} width="50%" height={24} radius={8} />
                  ))}
                </div>
              ) : mine.length ? (
                [yours, adding]
              ) : (
                // Nothing of your own yet: what you can add is the point of the page.
                [adding, yours]
              )}
              <p className="la-gallery-foot">Apps only make pages in this workspace. Nothing is sent anywhere unless you connect a service.</p>
            </div>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent width={220}>
          {menu && inst ? (
            <>
              <ContextMenuItem icon={AppWindow} onSelect={() => open(menu)}>
                Open
              </ContextMenuItem>
              <ContextMenuItem icon={PanelRight} onSelect={() => window.setTimeout(() => useUi.getState().openPeek({ t: "app", instanceId: inst.id }), 60)}>
                Open at the side
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem icon={Settings2} onSelect={() => openWizard(menu, { tuneup: inst.id })}>
                Change setup…
              </ContextMenuItem>
              <ContextMenuItem
                icon={Trash2}
                destructive
                onSelect={() => leave(inst, "uninstall")}
              >
                Uninstall…
              </ContextMenuItem>
            </>
          ) : menu ? (
            <>
              <ContextMenuItem icon={AppWindow} onSelect={() => add(menu)}>
                Add
              </ContextMenuItem>
              <ContextMenuItem icon={SlidersHorizontal} onSelect={() => openWizard(menu)}>
                Choose options first…
              </ContextMenuItem>
            </>
          ) : null}
        </ContextMenuContent>
      </ContextMenu>
      {leaving ? <LeaveAppDialog key={leaving.instance.id} instance={leaving.instance} confirm={asking ? leaving.how : null} onClose={() => setAsking(false)} /> : null}
      <WizardSheet />
    </div>
  );
}
