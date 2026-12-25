/**
 * Home's one capture field: a well with "+", the choice of three words and the Add key (LOOK.md §5). Type and press Enter: a plain line is a task (in Tasks when
 * that app is installed, else a to-do in today's note), "−12.50 coffee" an expense, "n …" a note. The Task / Note /
 * Expense choice at the right follows what you type; picking one yourself makes the line that, whatever it looks like
 * (captureKind.ts). What Enter will do is said under the field while you are in it, and nowhere else. An expense typed
 * without the Money app offers to set Money up instead of an Enter that could only fail. The field keeps focus after
 * Enter (read-only while saving, never disabled). The parser (chrono, decimal maths) loads as its own chunk when the
 * field is first focused, so Home's first paint doesn't wait for it.
 */
import { Plus, X } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "@/app/router";
import { isIncomeGroup } from "@/backend/figures";
import type { Id } from "@/backend/types";
import { cn } from "@/lib/cn";
import { appName } from "@/features/lifeapps/identity";
import { useSettings } from "@/stores/settings";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Kbd } from "@/ui/Kbd";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/ui/Menu";
import { Segmented } from "@/ui/Segmented";
import type { Capture, MoneyTarget, TaskTags } from "@/features/search/capture";
import type { PaletteExtras } from "@/features/search/paletteExtras";
import { loadExtras, useExtras } from "@/features/search/useExtras";
import { exampleExpense, kindOf, readAs, type CaptureKind } from "./captureKind";

/** One example per kind; the first is what the field says at rest. */
function placeholderFor(kind: CaptureKind | null, tasks: boolean, money: boolean): { say: string; short: string } {
  if (kind === "note") return { say: "Write a note, like “the gate code is 4417”", short: "Write a note" };
  if (kind === "money") return { say: `Add an expense, like ${exampleExpense()}`, short: exampleExpense() };
  const what = tasks ? "Add a task" : "Add a to-do";
  return { say: money && !kind ? `${what}, or an expense like −${exampleExpense()}` : `${what}, like “water the plants”`, short: what };
}

/** The categories an amount can be for: a paycheck is never what lunch was. */
const spendingFirst = (all: MoneyTarget["categories"], out: boolean) => all.filter((c) => isIncomeGroup(c.group ?? "") !== out);

/**
 * Memoised: Home re-renders when its data reloads (an app's calculated columns refreshed after unlock, a checklist
 * tick), and React rewrites a controlled input's `name` on every update, two DOM mutations with nothing to show (the
 * idle gate counted them on Home, R6). The field only re-renders for its own state.
 */
export const CaptureField = memo(function CaptureField({ autoFocus = false, quiet = false }: { autoFocus?: boolean; /** Another key on the screen is the one to press (Getting started). */ quiet?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const tasks = useWorkspace((s) => s.lifeapps.some((a) => a.appId === "life-os" && !a.detached));
  const hasMoney = useWorkspace((s) => s.lifeapps.some((a) => a.appId === "money-hq" && !a.detached));
  const [wanted, setWanted] = useState(autoFocus);
  const extras = useExtras(wanted || !!text);
  // The kind picked by hand; null lets the text decide.
  const [picked, setPicked] = useState<CaptureKind | null>(null);
  // "Leave the date in the text": the sentence goes in as typed, until the field is empty again.
  const [asTyped, setAsTyped] = useState(false);
  const read = (ex: PaletteExtras) => readAs(text, picked, (t) => ex.parseCapture(t, new Date(), { plain: true, money: hasMoney, dates: !asTyped }), hasMoney);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `read` is made of the values listed
  const parsed = useMemo(() => (extras && text.trim() ? read(extras) : null), [extras, text, picked, hasMoney, asTyped]);
  const kind = picked ?? (parsed ? kindOf(parsed) : "task");
  const [target, setTarget] = useState<MoneyTarget | null>(null);
  const [account, setAccount] = useState<{ id: Id; name: string } | null>(null);
  // What an expense was for, chosen from the line under the field (a #category in the text wins).
  const [category, setCategory] = useState<string | null>(null);
  const withCategory = <C extends Capture>(c: C): C => (c.kind === "money" && category && !c.category ? { ...c, category } : c);

  useEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // Money captures preview the account they land in; load it the first time one is typed.
  const wantsMoney = parsed?.kind === "money";
  useEffect(() => {
    if (!wantsMoney || target || !hasMoney || !extras) return;
    let live = true;
    void extras.loadMoneyTarget().then(async (t) => {
      if (!live || !t) return;
      setTarget(t);
      setAccount(await extras.captureAccount(t));
    });
    return () => {
      live = false;
    };
  }, [wantsMoney, target, hasMoney, extras]);

  // A task's #tags: Tasks' contexts, areas and lists, so the preview says what each one sets (as the palette does).
  const [taskTags, setTaskTags] = useState<TaskTags | null>(null);
  const wantsTags = parsed?.kind === "task" && parsed.tags.length > 0;
  useEffect(() => {
    if (!wantsTags || taskTags || !tasks || !extras) return;
    let live = true;
    void extras.loadTaskTags().then((t) => live && setTaskTags(t));
    return () => {
      live = false;
    };
  }, [wantsTags, taskTags, tasks, extras]);

  const preview = parsed && extras ? extras.describeCapture(withCategory(parsed), { lifeOs: tasks, money: hasMoney, account: account?.name, categories: target?.categories, currency: target?.currency, taskTags }) : null;
  // Without Tasks a plain line is a to-do in today's note, so say "To-do", as the placeholder does.
  const previewTitle = parsed?.kind === "task" && !tasks ? `To-do: ${parsed.title}` : preview?.title;
  const dated = parsed?.kind === "task" && !!parsed.typed;
  // An amount ("−12.50 coffee") with no Money app can't be saved anywhere: offer to set Money up instead of Enter.
  const needsMoney = parsed?.kind === "money" && !hasMoney;

  const type = (v: string) => {
    setText(v);
    if (!v) {
      setAsTyped(false);
      setCategory(null);
    }
  };

  const submit = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    // Enter pressed before the parser arrived still captures what was typed.
    const ex = extras ?? (await loadExtras().catch(() => null));
    const c = ex ? read(ex) : null;
    // Nothing to save an expense to: the preview already says so and offers Money (no failing toast).
    if (c?.kind === "money" && !hasMoney) {
      setBusy(false);
      return;
    }
    const ok = !!ex && !!c && c.kind !== "error" && (await ex.runCapture(withCategory(c), account?.id));
    setBusy(false);
    // The field stays ready for the next one (a toast's focus handling must not take it away).
    if (ok) type("");
    if (ok && document.activeElement !== ref.current) ref.current?.focus({ preventScroll: true });
  };

  const choices = [
    { value: "task" as const, label: tasks ? "Task" : "To-do" },
    { value: "note" as const, label: "Note" },
    // Without the Money app there is nowhere to put one: the choice comes with the app.
    ...(hasMoney ? [{ value: "money" as const, label: "Expense" }] : []),
  ];
  // The example amount is written the region's way, also right after the region was changed.
  useSettings((s) => s.vault?.locale);
  const words = placeholderFor(picked, tasks, hasMoney);
  return (
    <div className="hm-capture">
      {/* Anywhere on the field that is not a control starts typing. */}
      <div
        className="hm-capture-field"
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest("input, button")) return;
          e.preventDefault();
          ref.current?.focus({ preventScroll: true });
        }}
      >
        <Plus className="hm-capture-plus" aria-hidden />
        <input
          ref={ref}
          className="hm-capture-input"
          value={text}
          readOnly={busy}
          aria-busy={busy || undefined}
          placeholder={words.say}
          aria-label={kind === "note" ? "Add a note" : kind === "money" ? "Add an expense" : tasks ? "Add a task" : "Add a to-do to today’s note"}
          aria-describedby="hm-capture-help"
          autoComplete="off"
          spellCheck={false}
          onFocus={() => setWanted(true)}
          onChange={(e) => type(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            } else if (e.key === "Escape") {
              // First the text, then the choice, then the field itself.
              if (text) type("");
              else if (picked) setPicked(null);
              else e.currentTarget.blur();
            } else if (e.key === "Tab" && !e.shiftKey && parsed?.kind === "money" && target && target.accounts.length > 1) {
              e.preventDefault();
              const i = target.accounts.findIndex((a) => a.id === account?.id);
              setAccount(target.accounts[(i + 1) % target.accounts.length]);
            }
          }}
        />
        {/* The placeholder as drawn: a narrow field shows the short one whole instead of the long one cut off (home.css). */}
        {text ? null : (
          <span className="hm-capture-words" aria-hidden>
            <span>{words.say}</span>
            <span>{words.short}</span>
          </span>
        )}
        {/* A click on a choice goes straight back to typing; from the keyboard the arrows stay on the choice. */}
        <div className="hm-capture-kinds" onPointerUp={() => window.setTimeout(() => ref.current?.focus({ preventScroll: true }), 0)}>
          <Segmented<CaptureKind> size="sm" aria-label="What you are adding" value={kind} onValueChange={setPicked} options={choices} />
        </div>
        <Button
          variant={quiet && !text ? "secondary" : "primary"}
          className="hm-capture-add"
          // With nothing typed yet it goes to the field, which is what is missing. The field keeps the focus either way.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            ref.current?.focus({ preventScroll: true });
            void submit();
          }}
        >
          Add
        </Button>
      </div>
      <p id="hm-capture-help" className={cn("hm-capture-preview", (parsed?.kind === "error" || needsMoney) && "is-error")} data-typed={text ? "" : undefined} aria-live="polite">
        {preview ? (
          <>
            <span className="hm-capture-what">{previewTitle}</span>
            {preview.meta.map((m, i) => (
              <span key={m} className="hm-capture-chip">
                {m}
                {/* A date read out of a plain sentence can be a wrong guess: one press puts the words back. */}
                {i === 0 && dated ? (
                  <button
                    type="button"
                    className="hm-capture-undate"
                    aria-label="Leave the date in the text"
                    title="Leave the date in the text"
                    onClick={() => {
                      setAsTyped(true);
                      ref.current?.focus({ preventScroll: true });
                    }}
                  >
                    <X size={11} aria-hidden />
                  </button>
                ) : null}
              </span>
            ))}
            {parsed?.kind === "money" && target?.categories.length && !parsed.category ? (
              <Menu>
                <MenuTrigger asChild>
                  <button type="button" className="emp-link hm-capture-action is-near">
                    {category ? "Change" : "Choose a category"}
                  </button>
                </MenuTrigger>
                <MenuContent align="start" width={220} noReturnFocus>
                  {spendingFirst(target.categories, parsed.amount.startsWith("-")).map((c) => (
                    <MenuItem
                      key={c.id}
                      onSelect={() => {
                        setCategory(c.name);
                        // Back to the field once the menu has let go of the focus: Enter adds it.
                        window.setTimeout(() => ref.current?.focus({ preventScroll: true }), 60);
                      }}
                    >
                      {c.name}
                    </MenuItem>
                  ))}
                </MenuContent>
              </Menu>
            ) : null}
            {needsMoney ? (
              <button type="button" className="emp-link hm-capture-action" onClick={() => navigate({ t: "lifeapps", appId: "money-hq" })}>
                Set up {appName("money-hq")} to record expenses
              </button>
            ) : parsed?.kind !== "error" ? (
              <span className="hm-capture-enter">
                <Kbd keys="enter" size="xs" />
                {parsed?.kind === "money" && target && target.accounts.length > 1 ? (
                  <>
                    <Kbd keys="tab" size="xs" /> account
                  </>
                ) : null}
              </span>
            ) : null}
          </>
        ) : (
          <span className="hm-capture-hint">
            <Kbd keys="enter" size="xs" /> {kind === "note" ? "adds it to today’s note" : kind === "money" ? `adds it to ${appName("money-hq")}` : tasks ? `adds it to ${appName("life-os")}` : "adds it to today’s note"}
            {kind === "task" && tasks ? ". A day or time at the end counts, like “call mum tomorrow at 5pm”." : ""}
          </span>
        )}
      </p>
    </div>
  );
});
