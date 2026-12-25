/**
 * The sidebar's "New" key and its menu: Document (⌘N), Spreadsheet, Database, Project; a Task (with the Tasks
 * app) and an Event; then App…, From a template… and Import… (templates and import live here, not in the sidebar body).
 */
import { AppWindow, CalendarPlus, CircleCheck, Database, FileDown, FileText, FolderKanban, LayoutTemplate, Plus, Sheet } from "lucide-react";
import { createDatabaseAndOpen, createPageAndOpen, createProjectAndOpen, createSheetAndOpen, runCommand } from "@/app/commands";
import { navigate } from "@/app/router";
import { notify } from "@/stores/toasts";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from "@/ui/Menu";

const run = (p: Promise<void>, what: string) => void p.catch((e) => notify.fromError(e, `Couldn’t create the ${what}`));

/** Runs a command once the menu has closed and handed the focus back (search and the calendar take it). */
const later = (command: string) => void window.setTimeout(() => runCommand(command), 60);

export function NewMenu() {
  const tasks = useWorkspace((s) => s.lifeapps.some((a) => a.appId === "life-os" && !a.detached));
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="secondary" icon={Plus} className="emp-sb-new">
          New
        </Button>
      </MenuTrigger>
      <MenuContent align="end" width={232}>
        <MenuItem icon={FileText} shortcut="mod+n" onSelect={() => run(createPageAndOpen(null), "document")}>
          Document
        </MenuItem>
        <MenuItem icon={Sheet} onSelect={() => run(createSheetAndOpen(null), "spreadsheet")}>
          Spreadsheet
        </MenuItem>
        <MenuItem icon={Database} onSelect={() => run(createDatabaseAndOpen(null), "database")}>
          Database
        </MenuItem>
        <MenuItem icon={FolderKanban} onSelect={() => run(createProjectAndOpen(null), "project")}>
          Project
        </MenuItem>
        <MenuSeparator />
        {tasks ? (
          <MenuItem icon={CircleCheck} onSelect={() => later("task.add")}>
            Task
          </MenuItem>
        ) : null}
        <MenuItem icon={CalendarPlus} onSelect={() => later("event.new")}>
          Event
        </MenuItem>
        <MenuSeparator />
        <MenuItem icon={AppWindow} onSelect={() => navigate({ t: "lifeapps" })}>
          App…
        </MenuItem>
        <MenuItem icon={LayoutTemplate} onSelect={() => runCommand("templates.open")}>
          From a template…
        </MenuItem>
        <MenuItem icon={FileDown} onSelect={() => runCommand("import.open")}>
          Import…
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
