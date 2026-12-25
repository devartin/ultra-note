/**
 * The shell's rarer commands (calm plan for the shell, part F): what the page menu, the panel, the workspace menu, Home and
 * the sidebar can do, by name. Loaded with the palette's late chunk (lateCommands.ts); the general ones every start needs are
 * in app/commands.ts.
 */
import { openPaletteHeld, type AppCommand } from "@/app/commands";
import { currentRoute, navigate, routePageId } from "@/app/router";
import { api } from "@/backend";
import type { PageMeta } from "@/backend/types";
import { googleTarget } from "@/features/integrations/googleTarget";
import { openMoveToProject } from "@/features/projects/dialogs";
import { setSectionOrder } from "@/features/shell/Sidebar/recentOrder";
import { isPhone } from "@/lib/phone";
import { isTauri } from "@/lib/platform";
import { appIndexOf, isAppOwned, useTree, type SidebarSection } from "@/stores/tree";
import { isCompactWindow, useUi } from "@/stores/ui";
import { useUndo } from "@/stores/undo";
import { useVault } from "@/stores/vault";
import { useWorkspace } from "@/stores/workspace";
import { askCommandDialog } from "./commandDialogStore";

const inShell = () => useVault.getState().phase === "shell";
const meta = (): PageMeta | undefined => {
  const id = routePageId(currentRoute());
  return id ? useTree.getState().byId.get(id) : undefined;
};
const apps = () => appIndexOf(useWorkspace.getState().lifeapps);
/** Any page can move, except one an app made (it moves with the app) and a template: the rule of the page menu. */
const movable = (m = meta()) => inShell() && !!m && !isAppOwned(m, apps()) && !m.flags.template;
const owner = () => {
  const r = currentRoute();
  const inst = r.t === "app" ? r.instanceId : meta()?.appInstanceId;
  return inst ? useWorkspace.getState().lifeapps.find((i) => i.id === inst) : undefined;
};

/** Runs `then` with the first element matching `find` once the screen shows it (gives up after 3 s). */
export function whenShown(find: () => HTMLElement | null | undefined, then: (el: HTMLElement) => void): void {
  const t0 = performance.now();
  const tick = () => {
    const el = find();
    if (el && el.getClientRects().length) then(el);
    else if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Opens a Radix menu the way its key does. */
function openMenu(button: HTMLElement): void {
  button.focus({ preventScroll: true });
  button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
}

const SECTIONS: SidebarSection[] = ["projects", "documents", "sheets", "apps"];

/** A main row (Search, Home, Calendar) was hidden on this device (Sidebar.tsx keeps it under this key). */
function hasHiddenRows(): boolean {
  try {
    return (JSON.parse(localStorage.getItem("emp.sb.primary") ?? "null")?.hidden?.length ?? 0) > 0;
  } catch {
    return false;
  }
}

const TITLES = [".emp-title", ".edb-page-title", ".emp-wb-title"].map((c) => `.emp-route ${c}`).join(", ");

export const commands: AppCommand[] = [
  // The open page
  {
    id: "page.rename",
    title: "Rename this page",
    section: "Page",
    scope: "page",
    icon: "type",
    keywords: ["change the title", "page name"],
    when: () => inShell() && !!meta(),
    run: () =>
      whenShown(
        () => document.querySelector<HTMLElement>(TITLES),
        (el) => {
          el.focus();
          if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) el.select();
        },
      ),
  },
  {
    id: "page.moveTo",
    title: "Move this page to…",
    section: "Page",
    scope: "page",
    icon: "folder-input",
    keywords: ["move to project", "move page", "put into", "change folder", "relocate"],
    when: () => movable(),
    run: () => {
      const m = meta();
      if (m) openMoveToProject(m.id);
    },
  },
  {
    id: "page.moveOut",
    title: "Move this page to the top level",
    section: "Page",
    scope: "page",
    searchOnly: true,
    icon: "corner-left-up",
    keywords: ["move out of the project", "take out", "unnest", "move to top level"],
    when: () => movable() && !!meta()?.parentId,
    run: async () => {
      const m = meta();
      if (m) await (await import("@/features/projects/actions")).movePage(m.id, null);
    },
  },
  // Its choices are the palette's own list, which is listed itself: this one is for menus and keys.
  { id: "page.remind", title: "Remind me about this…", section: "Page", scope: "page", hidden: true, icon: "calendar", when: () => inShell() && (!!meta() || currentRoute().t === "row"), run: () => openPaletteHeld("all", "", "remind") },
  {
    id: "page.export.google",
    title: () => (googleTarget(meta()?.kind ?? "doc") === "sheets" ? "Export to Google Sheets…" : "Export to Google Docs…"),
    section: "Page",
    scope: "page",
    searchOnly: true,
    icon: "upload",
    keywords: ["google docs", "google sheets", "google drive", "send to google"],
    when: () => inShell() && !!meta() && !!googleTarget((meta() as PageMeta).kind),
    run: () => {
      const m = meta();
      if (m) askCommandDialog({ kind: "google", meta: m });
    },
  },

  // The panel at the right
  { id: "panel.outline", title: "Outline", section: "View", scope: "doc", searchOnly: true, icon: "panel-right", keywords: ["table of contents", "headings", "contents"], when: () => inShell() && meta()?.kind === "doc", run: () => useUi.getState().setRightPanelTab("outline") },
  { id: "panel.info", title: "Page info", section: "View", scope: "page", icon: "panel-right", keywords: ["created", "last edited", "details of this page"], when: () => inShell() && !!meta(), run: () => useUi.getState().setRightPanelTab("info") },
  { id: "panel.links", title: "Pages that link here", section: "View", scope: "page", searchOnly: true, icon: "link", keywords: ["backlinks", "linked from", "mentions", "unlinked mentions", "mentioned in", "references"], when: () => inShell() && !!meta(), run: () => useUi.getState().setRightPanelTab("info") },
  { id: "panel.guide", title: "Setup guide", section: "View", scope: ["money-hq", "portfolio", "tax-organizer", "life-os", "habits", "spreadsheet-studio"], searchOnly: true, icon: "panel-right", keywords: ["guide", "checklist", "what is left to set up"], when: () => inShell() && !!owner(), run: () => useUi.getState().setRightPanelTab("guide") },

  // The palette's own list, for menus
  { id: "workspace.switch", title: "Switch workspace…", section: "View", hidden: true, when: () => inShell() && useWorkspace.getState().workspaces.length > 1, run: () => openPaletteHeld("all", "", "workspace") },

  // Other screens
  {
    id: "trash.empty",
    title: "Empty Trash…",
    section: "Go to",
    scope: "trash",
    searchOnly: true,
    danger: true,
    icon: "trash-2",
    keywords: ["delete forever", "clear trash", "delete everything in trash"],
    when: inShell,
    // Opens Trash on its own confirmation, which says how many pages go. With nothing in it there is no such button.
    run: () => {
      navigate({ t: "trash" });
      whenShown(
        () => document.querySelector<HTMLButtonElement>("[data-trash-empty]:not(:disabled)"),
        (el) => el.click(),
      );
    },
  },
  {
    id: "trash.restoreAll",
    title: "Restore everything in Trash…",
    section: "Go to",
    scope: "trash",
    searchOnly: true,
    icon: "undo-2",
    keywords: ["restore", "bring back deleted pages", "recover", "undelete"],
    when: inShell,
    run: async () => void (await import("@/features/shell/TrashPage")).trashRequest.ask({ do: "restoreAll" }),
  },
  {
    id: "home.blocks",
    title: "Choose what Home shows",
    section: "View",
    scope: "home",
    searchOnly: true,
    icon: "layout-grid",
    keywords: ["customize home", "hide from home", "show on home", "home blocks", "arrange home"],
    when: inShell,
    run: () => {
      navigate({ t: "home" });
      whenShown(() => document.querySelector<HTMLElement>("[data-home-options]"), openMenu);
    },
  },
  {
    id: "sidebar.showRows",
    title: "Show hidden rows in the sidebar…",
    section: "View",
    searchOnly: true,
    icon: "eye",
    keywords: ["show home in the sidebar", "show calendar in the sidebar", "show search in the sidebar", "hidden sidebar rows"],
    when: () => inShell() && hasHiddenRows(),
    // The workspace menu has the one key that brings them back, and names them.
    run: () => {
      const ui = useUi.getState();
      if (!isCompactWindow()) ui.setSidebarCollapsed(false);
      else ui.setSidebarPeeking(true);
      whenShown(() => document.querySelector<HTMLElement>(".emp-ws-button"), openMenu);
    },
  },
  {
    id: "sidebar.recent",
    title: "Sort the sidebar by last used",
    section: "View",
    searchOnly: true,
    icon: "history",
    keywords: ["sidebar order", "most recent first"],
    when: inShell,
    run: () => SECTIONS.forEach((s) => setSectionOrder(s, "recent")),
  },
  {
    id: "sidebar.own",
    title: "Keep my own order in the sidebar",
    section: "View",
    searchOnly: true,
    icon: "rows",
    keywords: ["sidebar order", "sort the sidebar by hand", "manual order"],
    when: inShell,
    run: () => SECTIONS.forEach((s) => setSectionOrder(s, "own")),
  },

  // "Undo" is always found; with nothing to take back it says so (app.undo, which names what it takes back, stands in
  // its place otherwise).
  { id: "undo.none", title: "Undo", section: "Page", searchOnly: true, icon: "undo-2", when: () => inShell() && !useUndo.getState().past.length, disabled: () => "Nothing to undo", run: () => undefined },
  // For someone who is stuck, or about to leave (everything-else#13)
  {
    id: "help.report",
    title: "Report a problem…",
    section: "Help",
    searchOnly: true,
    icon: "life-buoy",
    keywords: ["bug", "something is broken", "it does not work", "contact support", "feedback", "ask for help", "help me", "send feedback"],
    run: async () => (await import("@/features/shell/reportProblem")).reportProblem(),
  },
  {
    id: "help.whatsNew",
    title: "What’s new",
    section: "Help",
    searchOnly: true,
    icon: "file-text",
    keywords: ["whats new", "release notes", "changelog", "new features", "latest version", "changes"],
    run: async () => (await import("@/features/shell/reportProblem")).openWhatsNew(),
  },
  {
    id: "help.newComputer",
    title: "Move to a new computer",
    section: "Help",
    searchOnly: true,
    icon: "hard-drive",
    keywords: ["new mac", "new laptop", "new pc", "switch computers", "another computer", "transfer my data", "migrate", "move my workspace"],
    when: inShell,
    // Its row says the three steps: save a backup file, bring it over, restore it there.
    run: () => navigate({ t: "settings", section: "data:backup-file" }),
  },
  {
    id: "window.fullscreen",
    title: "Full screen",
    section: "View",
    searchOnly: true,
    icon: "maximize",
    keywords: ["fullscreen", "enter full screen", "leave full screen", "whole screen", "maximize"],
    when: () => isTauri && !isPhone,
    run: async () => {
      const w = (await import("@tauri-apps/api/window")).getCurrentWindow();
      await w.setFullscreen(!(await w.isFullscreen()));
    },
  },
  {
    id: "app.quit",
    title: "Quit Ultranote",
    section: "View",
    searchOnly: true,
    icon: "log-out",
    keywords: ["exit", "close the app", "shut down", "leave"],
    when: () => isTauri && !isPhone,
    // Rust asks for unsaved work first, as for ⌘Q.
    run: () => api.app.quit(),
  },
  { id: "help.typing", title: "What you can type", section: "Help", hidden: true, when: inShell, run: () => openPaletteHeld("all", "", "typing") },
];
