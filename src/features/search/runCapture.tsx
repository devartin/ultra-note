/**
 * Commit a capture and confirm it: "Added to Tasks · Fri, Nov 27 · View" with Undo. Shared by ⌘K and Home's capture
 * field, so both behave the same. The toast's Undo and ⌘Z are one command on the app's stack (stores/undo.ts).
 *
 * Every capture is announced (`emp:captured`, `Captured`): Home keeps a task without a day in sight, which Tasks'
 * "today" would not list (home/todayItems.ts), and Getting started looks again.
 */
import { navigate } from "@/app/router";
import type { Id } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { useUi } from "@/stores/ui";
import { offerUndo } from "@/stores/undo";
import { commitCapture, type Capture, type Committed } from "./capture";

type Good = Exclude<Capture, { kind: "error" }>;
type Place = { t: "row"; id: Id } | { t: "page"; id: Id; blockId?: string };

/** The detail of `emp:captured`. */
export interface Captured {
  kind: Good["kind"];
  /** The row it made; nothing when it went into today's note. */
  id?: Id;
  title?: string;
  /** A task with a day (it lists on that day). */
  dated?: boolean;
  /** Undo took it back. */
  undone?: boolean;
}

const LABEL: Record<Good["kind"], string> = { task: "Add task", note: "Add note", money: "Add expense" };

export async function runCapture(c: Good, accountId?: Id | null): Promise<boolean> {
  const make = async (): Promise<Committed & { place: Place | null }> => {
    let place = null as Place | null;
    const done = await commitCapture(c, { accountId, view: (r) => void (place = r) });
    // `view` answers with where the new item is; here it is only asked, nothing opens until "View" is pressed.
    done.view();
    return { ...done, place };
  };
  try {
    let made = await make();
    const say = (undone?: true) => {
      const detail: Captured = { kind: c.kind };
      if (c.kind === "task" && made.place?.t === "row") Object.assign(detail, { id: made.place.id, title: c.title, dated: !!c.due });
      if (undone) detail.undone = true;
      window.dispatchEvent(new CustomEvent<Captured>("emp:captured", { detail }));
    };
    say();
    const view = () => {
      if (made.place?.t === "row") useUi.getState().openPeek(made.place);
      else if (made.place) navigate(made.place);
    };
    // A task without a day waits in Tasks' Inbox: say so, or it seems to have gone nowhere.
    const inbox = c.kind === "task" && !c.due && made.place?.t === "row" ? "Inbox" : undefined;
    const where = [made.detail, inbox].filter(Boolean).join(" · ");
    offerUndo(
      {
        label: LABEL[c.kind],
        do: async () => {
          made = await make();
          say();
        },
        undo: async () => {
          await made.undo();
          say(true);
        },
      },
      made.title,
      {
        type: "success",
        duration: 8000,
        description: (
          <span>
            {where ? `${where} · ` : ""}
            <button type="button" className="emp-link" onClick={view}>
              View
            </button>
          </span>
        ),
      },
    );
    return true;
  } catch (e) {
    notify.fromError(e, "Couldn’t add that");
    return false;
  }
}
