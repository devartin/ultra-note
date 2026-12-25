/** The shell's own features, by the names people have for them (calm plan of the shell, part F). */
import { describe, expect, test } from "vitest";
import type { AppCommand } from "@/app/commands";
import { expectFindable, missingNames } from "./findable";

test("everything the shell can do is found by name", () => {
  expectFindable([
    ["new document", "page.new"],
    ["new page", "page.new"],
    ["new project", "project.new"],
    ["new table", "db.new"],
    ["new excel", "sheet.new"],
    ["sub-page", "page.newChild"],
    ["add note", "note.add"],
    ["todo", "task.add"],
    ["new event", "event.new"],
    ["add transaction", "txn.add"],
    ["today's note", "daily.today"],
    ["journal", "daily.today"],
    ["import", "import.open"],
    ["templates", "templates.open"],
    ["rename page", "page.rename"],
    ["change title", "page.rename"],
    ["move page", "page.moveTo"],
    ["move to project", "page.moveTo"],
    ["move to top level", "page.moveOut"],
    ["save as template", "page.template"],
    ["remind me", "list:remind"],
    ["copy link", "page.copyLink"],
    ["favourite", "page.favorite"],
    ["pin", "page.favorite"],
    ["duplicate", "page.duplicate"],
    ["delete page", "page.delete"],
    ["pdf", "page.export.print"],
    ["print", "page.export.print"],
    ["export markdown", "page.export.markdown"],
    ["csv", "page.export.csv"],
    ["export to excel", "page.export.xlsx"],
    ["google docs", "page.export.google"],
    ["full width", "page.fullWidth"],
    ["small text", "page.smallText"],
    ["lock page", "page.lock"],
    ["read only", "page.lock"],
    ["turn into project", "project.turnInto"],
    ["outline", "panel.outline"],
    ["table of contents", "panel.outline"],
    ["page info", "panel.info"],
    ["backlinks", "panel.links"],
    ["setup guide", "panel.guide"],
    ["switch workspace", "list:workspace"],
    ["new workspace", "workspace.new"],
    ["rename workspace", "workspace.rename"],
    ["empty trash", "trash.empty"],
    ["choose what home shows", "home.blocks"],
    ["hide sidebar", "sidebar.toggle"],
    ["sidebar order", "sidebar.recent"],
    ["dark mode", "theme.toggle"],
    ["dark mode", "list:theme"],
    ["accent colour", "list:accent"],
    ["text size", "list:text"],
    ["density", "list:density"],
    ["animation", "list:motion"],
    ["hide numbers", "privacy.toggle"],
    ["hide amounts", "privacy.toggle"],
    ["lock", "vault.lock"],
    ["offline", "network.offline"],
    ["zoom in", "zoom.in"],
    ["shortcuts", "shortcuts.open"],
    ["report a problem", "help.report"],
    ["bug", "help.report"],
    ["help", "help.report"],
    ["contact support", "help.report"],
    ["what's new", "help.whatsNew"],
    ["whats new", "help.whatsNew"],
    ["release notes", "help.whatsNew"],
    ["new computer", "help.newComputer"],
    ["new mac", "help.newComputer"],
    ["move to new computer", "help.newComputer"],
    ["quit", "app.quit"],
    ["exit", "app.quit"],
    ["full screen", "window.fullscreen"],
    ["undo", "app.undo"],
    ["restore", "trash.restoreAll"],
    ["what you can type", "list:typing"],
    ["calculator", "list:typing"],
    ["apps", "go.lifeapps"],
    ["parent page", "nav.parent"],
    // places
    ["net worth", "money-hq:networth"],
    ["net worth history", "money-hq:networth"],
    ["bills", "money-hq:recurring"],
    ["savings goals", "money-hq:goals"],
    ["forecast", "money-hq:forecast"],
    ["pay off debt", "money-hq:debt"],
    ["cost basis", "portfolio:holdings"],
    ["my rules", "portfolio:ips"],
    ["withholding", "tax-organizer:estimator"],
    ["safe harbor", "tax-organizer:quarterly"],
    ["inbox", "life-os:tasks:inbox"],
    ["someday", "life-os:tasks:someday"],
    ["weekly review", "life-os:review"],
    ["habit trends", "habits:stats"],
  ]);
});

describe("the helper itself", () => {
  const cmd = (id: string, title: string, keywords: string[] = []): AppCommand => ({ id, title, keywords, section: "Money", run: () => undefined });

  test("says what is missing and what came instead", () => {
    const commands = [cmd("m.fill", "Groom the llama")];
    expect(missingNames([["groom the llama", "m.fill"], "add a unicorn", ["groom the llama", "m.other"]], { commands })).toEqual([
      { name: "add a unicorn", found: [] },
      { name: "groom the llama", wanted: "m.other", found: ["m.fill"] },
    ]);
    expect(() => expectFindable(["add a unicorn"], { commands })).toThrow(/1 of 1 features cannot be found[\s\S]*“add a unicorn” finds nothing/);
  });

  test("the area's own places, and `when` is not asked", () => {
    const commands = [{ ...cmd("m.add", "Add account"), when: () => false }];
    expect(missingNames([["add account", "m.add"], ["money flow chart", "money-hq:accounts"]], { commands, places: [{ appId: "money-hq", tab: "accounts", title: "Money flow chart" }] })).toEqual([]);
  });
});
