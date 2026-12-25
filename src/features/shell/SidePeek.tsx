/**
 * Side peek (§4.2 "Sheet or side peek"): any route (rows, pages opened with ⇧↵ / ⇧click) in a 720px sheet from the
 * right — `x 100%→0` on spring.gentle, exit 180ms. Non-modal, so the page behind stays usable; Esc closes it.
 */
import { ChartLine, Maximize2 } from "lucide-react";
import { useEffect, useRef, type ComponentType } from "react";
import { navigate, type AppRoute } from "@/app/router";
import { RouteView, useRouteArea } from "@/app/routes";
import { useNav } from "@/stores/nav";
import { useTree } from "@/stores/tree";
import { docOf, useUi } from "@/stores/ui";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { inNewerLayer } from "@/ui/layer";
import { motionOutMs } from "@/ui/motion/register";
import { Sheet } from "@/ui/Sheet";
import { toast } from "@/ui/Toast";
import { PageIcon } from "./PageIcon";
import { lifeAppIdentity } from "./Sidebar/lifeAppIdentity";

/**
 * What the peek shows: the page's icon and title, an app's name and glyph (rows opened from the sidebar), or Markets.
 * A row's page names its database in a bar of its own; this is where that bar belongs (`data-peek-slot`).
 */
function PeekTitle({ route }: { route: AppRoute }) {
  const meta = useTree((s) => (route.t === "page" || route.t === "db" || route.t === "sheet" ? s.byId.get(route.id) : undefined));
  const appId = useWorkspace((s) => (route.t === "app" ? s.lifeapps.find((i) => i.id === route.instanceId)?.appId : undefined));
  const named = (Glyph: ComponentType<{ size?: number; "aria-hidden"?: boolean }>, name: string) => (
    <span className="flex min-w-0 items-center gap-1.5 text-body-sm font-medium text-secondary">
      <Glyph size={16} aria-hidden />
      <span className="truncate">{name}</span>
    </span>
  );
  if (appId) {
    const app = lifeAppIdentity(appId);
    return named(app.icon, app.name);
  }
  if (route.t === "markets") return named(ChartLine, "Markets");
  if (route.t === "row") return <div data-peek-slot="" className="flex min-w-0 flex-1 items-center" />;
  if (!meta) return null;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-body-sm font-medium text-secondary">
      <PageIcon page={meta} size={16} />
      <span className="truncate">{meta.title || "Untitled"}</span>
    </span>
  );
}

/**
 * A peek opened from a menu ("Open in side peek") would close at once: the closing menu hands focus back to the row it
 * came from, which is outside the (non-modal) sheet. A focus move or press outside in the first moments after opening
 * is that hand-back, not the user, so it is ignored. Escape, the close button and a drag always close at once: a new
 * row's title typed and dismissed within the window is saved as the peek unmounts (e2e-a#3).
 */
const SETTLE_MS = 400;

/** How long the ring holds before it fades (shell.css .emp-here: --dur-cinematic). */
const HOLD_MS = 600;
/** What a refused peek names: the kind of document the main view already shows. */
const NOUN: Partial<Record<AppRoute["t"], string>> = { page: "page", db: "database", sheet: "spreadsheet", row: "row" };

/**
 * "Open in side peek" on the document the main view already shows opens nothing (stores/ui.ts openPeek): say so, and
 * light up the main view, which is where it is (r4-sh-focus e). The ring is the blockFlash highlight: shown at once,
 * then faded out (shell.css .emp-main.emp-here); under reduced motion it shows and goes without fading.
 */
function usePeekHereFeedback() {
  const here = useUi((s) => s.peekHere);
  useEffect(() => {
    if (!here) return;
    toast.info(`This ${NOUN[here.route.t] ?? "page"} is already open`, { id: "peek-here" });
    const el = document.querySelector<HTMLElement>(".emp-main");
    if (!el) return;
    el.classList.remove("emp-here");
    void el.offsetWidth; // restart the fade when asked again
    el.classList.add("emp-here");
    // motion: blockFlash (the ring holds for --dur-cinematic, then fades out over the register's out duration)
    const t = window.setTimeout(() => el.classList.remove("emp-here"), HOLD_MS + motionOutMs("blockFlash") + 60);
    return () => {
      window.clearTimeout(t);
      el.classList.remove("emp-here");
    };
  }, [here]);
}

/** The peeked route in its own place's ink (the page behind it may belong to another). */
function PeekBody({ route }: { route: AppRoute }) {
  return (
    <div className="emp-peek-route" data-area={useRouteArea(route) ?? "none"}>
      <RouteView route={route} />
    </div>
  );
}

export function SidePeek() {
  const peek = useUi((s) => s.peek);
  const close = useUi((s) => s.closePeek);
  const openedAt = useRef(0);
  useEffect(() => {
    if (peek) openedAt.current = performance.now();
  }, [peek]);
  // The main view now shows the document in the peek (a palette result, a link): the peek steps aside, so the two
  // never share the document's one editor.
  const mainDoc = useNav((s) => docOf(s.route));
  useEffect(() => {
    if (peek && mainDoc && mainDoc === docOf(peek)) close();
  }, [peek, mainDoc, close]);
  usePeekHereFeedback();
  // The page says its own name right under the header: the header's copy waits until that has scrolled away.
  useEffect(() => {
    if (!peek) return;
    document.querySelector(".emp-peek")?.removeAttribute("data-scrolled");
    // On the document and captured: the sheet is mounted a moment after this, and a screen may scroll inside itself. A wide
    // table or a short list in it is not the page.
    const on = (e: Event) => {
      const t = e.target;
      const sheet = t instanceof HTMLElement ? t.closest(".emp-peek") : null;
      if (sheet && t instanceof HTMLElement && t.clientHeight > sheet.clientHeight / 2) sheet.toggleAttribute("data-scrolled", t.scrollTop > 72);
    };
    document.addEventListener("scroll", on, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", on, { capture: true });
  }, [peek]);
  return (
    <Sheet
      open={!!peek}
      onOpenChange={(o) => {
        if (!o) close();
      }}
      onInteractOutside={(e) => {
        if (performance.now() - openedAt.current <= SETTLE_MS) e.preventDefault();
        // A layer opened over the peek (the Command palette from ⌘K in the peek, Settings) takes the focus without
        // the peek being left: it stays open behind that layer (r4-sh-focus c).
        else if (inNewerLayer(document.querySelector(".emp-peek"), e.target)) e.preventDefault();
      }}
      size="wizard"
      scrim={false}
      className="emp-peek"
      bodyClassName="!p-0 emp-peek-body"
      header={
        peek ? (
          <div className="emp-peek-head">
            <span className="emp-peek-title" data-repeats={peek.t === "page" || peek.t === "app" || peek.t === "markets" ? "" : undefined}>
              <PeekTitle route={peek} />
            </span>
            <Button
              size="sm"
              variant="ghost"
              icon={Maximize2}
              onClick={() => {
                close();
                navigate(peek);
              }}
            >
              Open as full page
            </Button>
          </div>
        ) : null
      }
    >
      {peek ? <PeekBody route={peek} /> : null}
    </Sheet>
  );
}

export default SidePeek;
