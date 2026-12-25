/**
 * "Guides ›" and "Open as a database ›" for an app's More menu: every page and database the app made under its hub, so
 * nothing it made is reachable only by searching for its name (calm plans of Money, Investments and Tasks). Submenus with
 * nothing in them are left out. The items come from the page tree, as the sidebar's do.
 *
 *   <AppMenuFor instanceId={id} title="Money" extra={<>… <MadeMenu rootPageId={instance.rootPageId} /></>} />
 */
import { BookOpen, Database, Sheet } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { navigate } from "@/app/router";
import type { Id, PageMeta } from "@/backend/types";
import { PageIcon } from "@/features/shell/PageIcon";
import { useTree } from "@/stores/tree";
import { MenuItem, MenuSub, MenuSubContent, MenuSubTrigger } from "@/ui/Menu";
import { madeBy } from "./made";

export interface MadeMenuProps {
  /** The app's hub page (`instance.rootPageId`). */
  rootPageId: Id | null | undefined;
  /** This database first: the table of the open tab. */
  first?: Id | null;
  /** Your own items at the start of Guides ("What you can type"). */
  guides?: ReactNode;
  /** Instead of opening the page. */
  onOpen?: (page: PageMeta) => void;
}

const open = (p: PageMeta) => navigate(p.kind === "database" ? { t: "db", id: p.id } : p.kind === "sheet" ? { t: "sheet", id: p.id } : { t: "page", id: p.id });

export function MadeMenu({ rootPageId, first, guides, onOpen = open }: MadeMenuProps) {
  const byId = useTree((s) => s.byId);
  const children = useTree((s) => s.children);
  const made = useMemo(() => madeBy(rootPageId, { byId, children }, first), [rootPageId, byId, children, first]);
  const items = (pages: readonly PageMeta[]) =>
    pages.map((p) => (
      <MenuItem key={p.id} icon={<PageIcon page={p} size={16} />} onSelect={() => onOpen(p)}>
        {p.title || "Untitled"}
      </MenuItem>
    ));
  return (
    <>
      {made.guides.length || guides ? (
        <MenuSub>
          <MenuSubTrigger icon={BookOpen}>Guides</MenuSubTrigger>
          <MenuSubContent>
            {guides}
            {items(made.guides)}
          </MenuSubContent>
        </MenuSub>
      ) : null}
      {made.databases.length ? (
        <MenuSub>
          <MenuSubTrigger icon={Database}>Open as a database</MenuSubTrigger>
          <MenuSubContent>{items(made.databases)}</MenuSubContent>
        </MenuSub>
      ) : null}
      {made.sheets.length ? (
        <MenuSub>
          <MenuSubTrigger icon={Sheet}>Spreadsheets</MenuSubTrigger>
          <MenuSubContent>{items(made.sheets)}</MenuSubContent>
        </MenuSub>
      ) : null}
    </>
  );
}

export default MadeMenu;
