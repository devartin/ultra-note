/** Taxes' names in the command palette. */
import { appInstalled, installedApp, type AppCommand } from "@/app/commands";
import { openWizard } from "@/features/lifeapps/wizardStore";
import { taxRequest } from "./request";

const here = () => appInstalled("tax-organizer");
const cmd = (c: Omit<AppCommand, "section" | "scope" | "when">): AppCommand => ({ section: "Taxes", scope: "tax-organizer", when: here, ...c });

export const commands: AppCommand[] = [
  cmd({ id: "tax.logDeduction", title: "Log deduction", icon: "plus", keywords: ["add deduction", "donation", "gift", "medical bill", "business expense", "write-off"], run: () => taxRequest.ask({ do: "logDeduction" }, "deductions") }),
  cmd({ id: "tax.recordPayment", title: "Record tax payment", icon: "plus", keywords: ["estimated payment", "quarterly payment", "paid tax", "irs payment"], run: () => taxRequest.ask({ do: "recordPayment" }, "quarterly") }),
  cmd({ id: "tax.addDocument", title: "Add tax document", icon: "file-plus", keywords: ["w-2", "1099", "tax form"], run: () => taxRequest.ask({ do: "addDocument" }, "documents") }),
  cmd({
    id: "tax.setup",
    title: "Change Taxes setup",
    searchOnly: true,
    icon: "settings",
    keywords: ["taxes setup", "country", "tune up"],
    run: () => {
      const id = installedApp("tax-organizer")?.id;
      if (id) openWizard("tax-organizer", { tuneup: id });
    },
  }),
];
