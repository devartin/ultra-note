/**
 * A closed section that remembers (calm plan of Money, B9): its head with a quiet summary and a caret, its body mounted on
 * the first opening. Somebody who opens it once has it every day; nobody else ever sees it. Kept with the workspace
 * (`kv` ui.money), never in browser storage. Investments and Taxes use the same one.
 */
import { useEffect, useId, type ReactNode } from "react";
import { listen } from "@/backend";
import { cn } from "@/lib/cn";
import { Caret, Collapse } from "@/ui/Disclosure";
import { kvIo } from "./statements";
import { createVaultKv } from "./vaultKv";

type Open = Record<string, boolean>;
const parse = (raw: unknown): Open | null => (raw && typeof raw === "object" && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "boolean")) as Open : null);
const store = createVaultKv<Open>("ui.money", parse, kvIo);
listen("vault:locked", () => store.getState().reset());

/** Whether a fold or a row of `scope` (an app's instance id) is open, and how to change it. */
export function useRemembered(scope: string, name: string, initial = false): [boolean, (open: boolean) => void] {
  const key = `fold:${scope}`;
  const open = store((s) => s.values[key]?.[name]) ?? initial;
  useEffect(() => void store.getState().load(key), [key]);
  return [open, (next) => void store.getState().put(key, { ...(store.getState().values[key] ?? {}), [name]: next })];
}

/** All of a scope's folds and rows at once, for a list whose rows open in place (hooks can't run per row there). */
export function useRememberedAll(scope: string): [(name: string, initial?: boolean) => boolean, (name: string, open: boolean) => void] {
  const key = `fold:${scope}`;
  const all = store((s) => s.values[key]);
  useEffect(() => void store.getState().load(key), [key]);
  return [(name, initial = false) => all?.[name] ?? initial, (name, open) => void store.getState().put(key, { ...(store.getState().values[key] ?? {}), [name]: open })];
}

export interface FoldProps {
  /** Whose fold it is (the app's instance id). */
  scope: string;
  /** Its name in that scope. */
  name: string;
  title: ReactNode;
  /** Quiet words after the title: what is in there. */
  summary?: ReactNode;
  children: ReactNode;
  initial?: boolean;
  id?: string;
  className?: string;
}

export function Fold({ scope, name, title, summary, children, initial, id, className }: FoldProps) {
  const [open, setOpen] = useRemembered(scope, name, initial);
  const body = useId();
  return (
    <section id={id} className={cn("fh-fold", className)} data-open={open ? "" : undefined}>
      <h2 className="m-0">
        <button type="button" className="fh-fold-head" aria-expanded={open} aria-controls={body} onClick={() => setOpen(!open)}>
          <Caret open={open} size={16} />
          <span className="t-section">{title}</span>
          {summary ? <span className="emp-section-summary">{summary}</span> : null}
        </button>
      </h2>
      <Collapse open={open} id={body}>
        <div className="fh-fold-body">{open ? children : null}</div>
      </Collapse>
    </section>
  );
}
