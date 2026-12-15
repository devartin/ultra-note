/**
 * Home's one capture field (1.0 brief §2.6). Plain text is a task: it goes to Tasks when that app is installed, else
 * it becomes a to-do in today's note. The short prefixes keep working ("n …" a note, "−12.50 coffee" an expense,
 * "t …" a task with dates); a sentence that merely starts with "Note" or "Task" stays a task (capture.ts, plain
 * mode). What Enter will do is shown under the field before you press it; an expense typed without the Money app
 * offers to set Money up instead of an Enter that could only fail. The field keeps focus after Enter (it is
 * read-only while saving, never disabled, so the next item can be typed straight away). The parser (chrono, decimal
 * maths) loads as its own chunk when the field is first focused, so Home's first paint doesn't wait for it.
 */
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "@/app/router";
import type { Id } from "@/backend/types";
import { cn } from "@/lib/cn";
import { appName } from "@/features/lifeapps/identity";
import { useWorkspace } from "@/stores/workspace";
import { Kbd } from "@/ui/Kbd";
import type { MoneyTarget, TaskTags } from "@/features/search/capture";
import { loadExtras, useExtras } from "@/features/search/useExtras";

/**
 * Memoised: Home re-renders when its data reloads (an app's calculated columns refreshed after unlock, a checklist
 * tick), and React rewrites a controlled input's `name` on every update, two DOM mutations with nothing to show (the
 * idle gate counted them on Home, R6). The field only re-renders for its own state.
 */
export const CaptureField = memo(function CaptureField({ autoFocus = false }: { autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);
  const tasks = useWorkspace((s) => s.lifeapps.some((a) => a.appId === "life-os" && !a.detached));
  const hasMoney = useWorkspace((s) => s.lifeapps.some((a) => a.appId === "money-hq" && !a.detached));
  const [wanted, setWanted] = useState(autoFocus);
  const extras = useExtras(wanted || !!text);
  const parsed = useMemo(() => (extras && text.trim() ? extras.parseCapture(text, new Date(), { plain: true, money: hasMoney }) : null), [extras, text, hasMoney]);
  const [target, setTarget] = useState<MoneyTarget | null>(null);
  const [account, setAccount] = useState<{ id: Id; name: string } | null>(null);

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

  const preview = parsed && extras ? extras.describeCapture(parsed, { lifeOs: tasks, money: hasMoney, account: account?.name, categories: target?.categories, currency: target?.currency, taskTags }) : null;
  // Without Tasks a plain line is a to-do in today's note, so say "To-do", as the placeholder does.
  const previewTitle = parsed?.kind === "task" && !tasks ? `To-do: ${parsed.title}` : preview?.title;
  // An amount ("−12.50 coffee") with no Money app can't be saved anywhere: offer to set Money up instead of Enter.
  const needsMoney = parsed?.kind === "money" && !hasMoney;

  const submit = async () => {
    if (busy || !text.trim()) return;
    setBusy(true);
    // Enter pressed before the parser arrived still captures what was typed.
    const ex = extras ?? (await loadExtras().catch(() => null));
    const c = ex?.parseCapture(text, new Date(), { plain: true, money: hasMoney }) ?? null;
    // Nothing to save an expense to: the preview already says so and offers Money (no failing toast).
    if (c?.kind === "money" && !hasMoney) {
      setBusy(false);
      return;
    }
    const ok = !!ex && !!c && c.kind !== "error" && (await ex.runCapture(c, account?.id));
    setBusy(false);
    // The field stays ready for the next one (a toast's focus handling must not take it away).
    if (ok) setText("");
    if (ok && document.activeElement !== ref.current) ref.current?.focus({ preventScroll: true });
  };

  return (
    <div className="hm-capture">
      <div className="hm-capture-field">
        <input
          ref={ref}
          className="hm-capture-input"
          value={text}
          readOnly={busy}
          aria-busy={busy || undefined}
          placeholder={tasks ? "Add a task…" : "Add a to-do to today’s note…"}
          aria-label={tasks ? "Add a task" : "Add a to-do to today’s note"}
          aria-describedby="hm-capture-help"
          autoComplete="off"
          spellCheck={false}
          onFocus={() => setWanted(true)}
          onChange={(e) => setText(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            } else if (e.key === "Escape") {
              if (text) setText("");
              else e.currentTarget.blur();
            } else if (e.key === "Tab" && !e.shiftKey && parsed?.kind === "money" && target && target.accounts.length > 1) {
              e.preventDefault();
              const i = target.accounts.findIndex((a) => a.id === account?.id);
              setAccount(target.accounts[(i + 1) % target.accounts.length]);
            }
          }}
        />
      </div>
      <p id="hm-capture-help" className={cn("hm-capture-preview", (parsed?.kind === "error" || needsMoney) && "is-error")} aria-live="polite">
        {preview ? (
          <>
            <span className="hm-capture-what">{previewTitle}</span>
            {preview.meta.map((m) => (
              <span key={m} className="hm-capture-chip">
                {m}
              </span>
            ))}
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
            {tasks ? (
              <>
                Press <Kbd keys="enter" size="xs" /> to add it to Tasks. Start with “n ” for a note instead
              </>
            ) : (
              <>
                Press <Kbd keys="enter" size="xs" /> to add a to-do to today’s note. Start with “n ” for a plain note instead
              </>
            )}
            {hasMoney ? ", or with an amount (“−12.50 coffee”) for an expense" : ""}.
          </span>
        )}
      </p>
    </div>
  );
});
