/**
 * Top-bar page controls: Favorite, and one More menu with everything else about the page: Export (print or
 * PDF, Markdown, CSV, Excel, Google Docs / Google Sheets), how it looks (font, small text, full width, lock), Find, its
 * history and the page actions. Every item is also in the command palette by name.
 */
import { ALargeSmall, BellPlus, Ellipsis, FileSpreadsheet, FileText, History, LockKeyhole, Share, Star, TextSearch } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { getCommand, isAvailable, runCommand } from "@/app/commands";
import type { PageMeta } from "@/backend/types";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { IconButton } from "@/ui/IconButton";
import { Menu, MenuCheckboxItem, MenuContent, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuTrigger } from "@/ui/Menu";
import { googleTarget } from "@/features/integrations/googleTarget";
import { exportOptions } from "./pageExport";
import { PageMenuItems, pageActions } from "./PageMenu";

export function FavoriteButton({ meta }: { meta: PageMeta }) {
  const fav = useWorkspace((s) => !!s.workspace?.favorites.includes(meta.id));
  return (
    <IconButton
      size="sm"
      icon={<Star size={16} aria-hidden fill={fav ? "currentColor" : "none"} className={fav ? "text-primary" : "text-tertiary"} />}
      label={fav ? "Remove from Favorites" : "Add to Favorites"}
      onClick={() => useWorkspace.getState().toggleFavorite(meta.id)}
    />
  );
}

/** Runs a command of the open page once the menu has closed and handed focus back (it would take it from the command). */
const later = (command: string) => void window.setTimeout(() => runCommand(command), 60);
/** Whether the open page has this command now (its icon and cover belong to the document that is on screen). */
const has = (command: string) => {
  const c = getCommand(command);
  return !!c && isAvailable(c);
};

// The Google export dialog (integrations/GoogleExport.tsx) loads the first time it is asked for, so it stays out of
// the shell's first paint (bundle budget); `googleTarget` is a tiny module of its own for the same reason.
const GoogleExportDialog = lazy(() => import("@/features/integrations/GoogleExport"));

export function PageMoreMenu({ meta }: { meta: PageMeta }) {
  const [open, setOpen] = useState(false);
  const flags = meta.flags;
  const setFlag = (patch: Partial<PageMeta["flags"]>) => void useTree.getState().updateMeta(meta.id, { flags: patch });
  const isDoc = meta.kind === "doc";
  // The star beside this menu is the favourite's own control; Move to Trash ends the list.
  const actions = open ? pageActions(meta, { current: true }).filter((a) => a.id !== "fav") : [];
  // Google Docs (pages) / Google Sheets (spreadsheets and databases). The item lives in the menu; the dialog lives
  // beside it because the menu unmounts on select.
  const google = googleTarget(meta.kind);
  const [googleOpen, setGoogleOpen] = useState(false);
  const [googleUsed, setGoogleUsed] = useState(false);
  return (
    <>
      <Menu open={open} onOpenChange={setOpen}>
        <MenuTrigger asChild>
          <span>
            <IconButton size="sm" icon={Ellipsis} label="Page options" active={open} />
          </span>
        </MenuTrigger>
        {open ? (
          <MenuContent align="end" width={260}>
            {/* Daily things first, then what the page has and how it looks. */}
            <PageMenuItems actions={actions.slice(0, -1)} />
            <MenuSeparator />
            {isDoc ? (
              <MenuItem icon={TextSearch} shortcut="mod+f" onSelect={() => later("page.find")}>
                Find in page
              </MenuItem>
            ) : null}
            {isDoc ? (
              <MenuItem icon={History} onSelect={() => later("page.history")}>
                Page history
              </MenuItem>
            ) : null}
            {meta.kind === "sheet" ? (
              <MenuItem icon={History} onSelect={() => later("page.history")}>
                Version history
              </MenuItem>
            ) : null}
            <MenuItem icon={BellPlus} onSelect={() => later("page.remind")}>
              Remind me…
            </MenuItem>
            {isDoc ? (
              <MenuSub>
                <MenuSubTrigger icon={ALargeSmall}>Font, icon and cover</MenuSubTrigger>
                <MenuSubContent>
                  <MenuLabel>Font</MenuLabel>
                  <MenuRadioGroup value={flags.font ?? "sans"} onValueChange={(v) => setFlag({ font: v as "sans" | "serif" | "mono" })}>
                    <MenuRadioItem value="sans">Default</MenuRadioItem>
                    <MenuRadioItem value="serif">Serif</MenuRadioItem>
                    <MenuRadioItem value="mono">Mono</MenuRadioItem>
                  </MenuRadioGroup>
                  <MenuSeparator />
                  <MenuCheckboxItem checked={!!flags.smallText} onCheckedChange={(v) => setFlag({ smallText: v })}>
                    Small text
                  </MenuCheckboxItem>
                  <MenuCheckboxItem checked={!!flags.fullWidth} onCheckedChange={(v) => setFlag({ fullWidth: v })}>
                    Full width
                  </MenuCheckboxItem>
                  {has("page.icon") || has("page.cover") ? <MenuSeparator /> : null}
                  {has("page.icon") ? <MenuItem onSelect={() => later("page.icon")}>Icon…</MenuItem> : null}
                  {has("page.cover") ? <MenuItem onSelect={() => later("page.cover")}>Cover…</MenuItem> : null}
                </MenuSubContent>
              </MenuSub>
            ) : null}
            {isDoc ? (
              <MenuCheckboxItem checked={!!flags.locked} onCheckedChange={(v) => setFlag({ locked: v })} icon={LockKeyhole}>
                Lock editing
              </MenuCheckboxItem>
            ) : null}
            <MenuSub>
              <MenuSubTrigger icon={Share}>Export</MenuSubTrigger>
              <MenuSubContent>
                {exportOptions(meta).map((o) => (
                  <MenuItem key={o.id} icon={o.icon} onSelect={o.run}>
                    {o.label}
                  </MenuItem>
                ))}
                {google ? (
                  <MenuItem
                    icon={google === "docs" ? FileText : FileSpreadsheet}
                    onSelect={() =>
                      // The menu closes on select; the dialog opens after it has gone so focus lands in the dialog.
                      window.setTimeout(() => {
                        setGoogleUsed(true);
                        setGoogleOpen(true);
                      }, 0)
                    }
                  >
                    {google === "docs" ? "Google Docs…" : "Google Sheets…"}
                  </MenuItem>
                ) : null}
              </MenuSubContent>
            </MenuSub>
            <MenuSeparator />
            {/* Move to Trash, last and apart. */}
            <PageMenuItems actions={actions.slice(-1)} />
          </MenuContent>
        ) : null}
      </Menu>
      {google && googleUsed ? (
        <Suspense fallback={null}>
          <GoogleExportDialog open={googleOpen} onOpenChange={setGoogleOpen} meta={meta} />
        </Suspense>
      ) : null}
    </>
  );
}
