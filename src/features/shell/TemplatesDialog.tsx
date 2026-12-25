/**
 * Template gallery (sidebar → Templates, palette "Browse templates"): built-in templates plus pages marked as
 * templates, grouped by category. Applying creates the page at the top level (or inside the current page) and opens it.
 * A ruled list (glyph, title, category), not a card grid; the list is present at once (no stagger).
 */
import { Check, Ellipsis, LayoutTemplate, Pencil, Sun } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { navigate, routePageId, useRoute } from "@/app/router";
import { api } from "@/backend";
import type { Id, TemplateInfo } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { appName } from "@/features/lifeapps/identity";
import { Dialog } from "@/ui/Dialog";
import { EmptyState } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/Menu";
import { Segmented } from "@/ui/Segmented";
import { Skeleton } from "@/ui/Skeleton";
import { PageIcon } from "./PageIcon";

export function TemplatesDialog() {
  const open = useUi((s) => s.templatesOpen);
  const setOpen = useUi((s) => s.setTemplatesOpen);
  const wsId = useWorkspace((s) => s.workspace?.id);
  const route = useRoute();
  const here = routePageId(route);
  const hereMeta = useTree((s) => (here ? s.byId.get(here) : undefined));
  const [list, setList] = useState<TemplateInfo[] | null>(null);
  const [cat, setCat] = useState("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [inside, setInside] = useState<"top" | "here">("top");

  useEffect(() => {
    if (!open || !wsId) return;
    let live = true;
    setList(null);
    api.template
      .list({ workspaceId: wsId })
      .then((r) => live && setList(r))
      .catch((e) => {
        if (live) setList([]);
        notify.fromError(e, "Couldn’t load templates");
      });
    return () => {
      live = false;
    };
  }, [open, wsId]);

  const lifeapps = useWorkspace((s) => s.lifeapps);
  const byId = useTree((s) => s.byId);
  // Templates an app made (Tasks' weekly review, Money's monthly review) are listed under that app, not as yours, and
  // a built-in template of the same name gives way to the app's own.
  const entries = useMemo(() => {
    const appOf = (t: TemplateInfo) => {
      const inst = t.builtin ? undefined : byId.get(t.id)?.appInstanceId;
      const app = inst ? lifeapps.find((i) => i.id === inst) : undefined;
      return app ? appName(app.appId) : null;
    };
    const all = (list ?? []).map((t) => {
      const app = appOf(t);
      return { t, category: app ?? t.category, label: t.builtin ? t.category : (app ?? "Yours") };
    });
    const own = new Set(all.filter((e) => !e.t.builtin).map((e) => e.t.title.trim().toLowerCase()));
    return all.filter((e) => !e.t.builtin || !own.has(e.t.title.trim().toLowerCase()));
  }, [list, byId, lifeapps]);
  const cats = useMemo(() => Array.from(new Set(entries.map((e) => e.category))), [entries]);
  const shown = entries.filter((e) => cat === "all" || e.category === cat);
  const canNest = !!hereMeta && hereMeta.kind === "doc";

  const daily = useWorkspace((s) => s.workspace?.dailyTemplateId);
  /** The layout new daily notes start from: one of the person's own templates, or the built-in one. */
  const setDaily = async (id: Id | null, title: string) => {
    await useWorkspace.getState().setDailyTemplate(id);
    if ((useWorkspace.getState().workspace?.dailyTemplateId ?? null) !== id) return;
    if (id) notify.success(`New daily notes start with “${title}”`, { description: "@today in it becomes the note’s date." });
    else notify.success("New daily notes start with the built-in layout");
  };

  const apply = async (t: TemplateInfo) => {
    if (!wsId || busy) return;
    setBusy(t.id);
    try {
      const meta = await api.template.apply({ templateId: t.id, workspaceId: wsId, parentId: inside === "here" && canNest ? (here as string) : null });
      useTree.getState().upsert([meta]);
      useTree.getState().reveal(meta.id);
      setOpen(false);
      navigate({ t: "page", id: meta.id });
    } catch (e) {
      notify.fromError(e, "Couldn’t use that template");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen} size="lg" title="Templates" description="Start a page from a template. To add your own, choose Use as template in a document’s menu.">
      <div className="flex flex-wrap items-center gap-3">
        {cats.length > 1 ? (
          <Segmented size="sm" aria-label="Category" value={cat} onValueChange={setCat} options={[{ value: "all", label: "All" }, ...cats.map((c) => ({ value: c, label: c }))]} />
        ) : null}
        <span className="flex-1" />
        {canNest ? (
          <Segmented
            size="sm"
            aria-label="Where to add"
            value={inside}
            onValueChange={setInside}
            options={[
              { value: "top", label: "Top level" },
              { value: "here", label: `Inside “${(hereMeta?.title || "Untitled").slice(0, 24)}”` },
            ]}
          />
        ) : null}
      </div>
      <div className="-mx-3 mt-4 max-h-[58vh] overflow-y-auto px-3">
        {list === null ? (
          <ul className="emp-tpl-list" aria-hidden>
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="emp-tpl-row">
                <Skeleton width={16} height={16} />
                <Skeleton width={`${40 - i * 4}%`} height={10} />
              </li>
            ))}
          </ul>
        ) : shown.length ? (
          <ul className="emp-tpl-list">
            {shown.map(({ t, label }) => (
              <li key={t.id} className="flex items-center gap-1">
                <button type="button" className="emp-tpl-row min-w-0 flex-1" onClick={() => void apply(t)} disabled={!!busy} aria-busy={busy === t.id || undefined}>
                  <span className="tile">
                    <PageIcon icon={t.icon} kind={t.kind} size={16} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-body text-primary">{t.title}</span>
                  <span className="flex-none text-caption text-tertiary">{daily === t.id ? "Today’s note" : label}</span>
                </button>
                {!t.builtin ? (
                  <Menu>
                    <MenuTrigger asChild>
                      <IconButton size="sm" icon={Ellipsis} label={`More for “${t.title}”`} />
                    </MenuTrigger>
                    <MenuContent align="end" width={220}>
                      <MenuItem
                        icon={Pencil}
                        onSelect={() => {
                          setOpen(false);
                          navigate({ t: "page", id: t.id });
                        }}
                      >
                        Edit
                      </MenuItem>
                      {t.kind === "doc" ? (
                        <MenuItem icon={Sun} trailing={daily === t.id ? <Check size={14} aria-label="In use" /> : undefined} onSelect={() => void setDaily(daily === t.id ? null : t.id, t.title)}>
                          Use for today’s note
                        </MenuItem>
                      ) : null}
                    </MenuContent>
                  </Menu>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState icon={LayoutTemplate} title="No templates here" body="Documents you use as templates appear here." />
        )}
      </div>
    </Dialog>
  );
}

export default TemplatesDialog;
