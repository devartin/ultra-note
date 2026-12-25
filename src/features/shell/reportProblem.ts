/** "Report a problem" and "What’s new": both open github.com through the usual question before a link leaves the app. */
import { api, errorMessage } from "@/backend";
import type { AppInfo } from "@/backend/types";
import { notify } from "@/stores/toasts";

const REPO = "https://github.com/devartin/ultra-note";

/** What a report needs to know: versions, never content, titles or names. */
export const systemDetails = (i: AppInfo): string => `Ultranote ${i.version} (${i.commit}), ${i.platform} ${i.arch}, ${i.webview}`;

const open = (url: string) => void api.open.external({ url }).catch((e) => notify.fromError(e, "Couldn’t open the link"));

/** Copies the version and system for the form's "Version" field, then opens the form. Nothing is sent by the app. */
export async function reportProblem(): Promise<void> {
  try {
    await navigator.clipboard.writeText(systemDetails(await api.app.info()));
    notify.info("Version and system copied", { description: "Paste them into the form. Nothing from your workspace is in them." });
  } catch (e) {
    notify.info("Say which version you have", { description: `Settings, About shows it. (${errorMessage(e)})` });
  }
  open(`${REPO}/issues/new?template=bug_report.yml`);
}

export const openWhatsNew = (): void => open(`${REPO}/releases`);
