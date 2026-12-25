/**
 * Import wizard (§15.2) in three steps: choose the file, check it, done.
 *
 * Check is one screen that says what will happen and shows the rows. It asks only what the file leaves open: which account
 * (or which account each of the file's accounts is), dates that read two ways, categories the budget does not have. How
 * the columns were read, and what to remember for next time, are folded under the list; the columns open by themselves
 * when the file cannot be read without them.
 */
import { AlertTriangle, ArrowLeftRight, ArrowRight, Check, ChevronLeft, Copy, FileUp, Plus } from "lucide-react";
import type React from "react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/backend";
import type { FinanceFileAccount, FinanceImportPreview, FinanceImportStart, Id, ImportMapping } from "@/backend/types";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import { notify } from "@/stores/toasts";
import { Amount } from "@/ui/Amount";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { Dialog } from "@/ui/Dialog";
import { FileDropZone } from "@/ui/FileDropZone";
import { Collapse, Caret } from "@/ui/Disclosure";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { RollingNumber } from "@/ui/motion/RollingNumber";
import { Progress, Stepper } from "@/ui/Progress";
import { Segmented } from "@/ui/Segmented";
import { Select } from "@/ui/Select";
import { Spinner } from "@/ui/Spinner";
import { Switch } from "@/ui/Switch";
import { Tooltip } from "@/ui/Tooltip";
import { dayLabel, fmtMoney, num, plural, toMoney, todayIso } from "../shared/format";
import { isIncomeGroup, isSavingGroup } from "../shared/figures";
import { rememberStatement } from "../shared/statements";
import type { FinanceImportFile } from "./request";
import { importWords } from "./words";
import { Sensitive } from "@/ui/Sensitive";
import { categoryHues } from "../shared/categoryColor";
import { hue } from "@/charts/hue";
import { DEBT_TYPES, needsBalance, useLedgerCtx, type Account, type Ledger } from "../MoneyHQ/ledger";
import { useMoney } from "../MoneyHQ/MoneyHQ";
import { CategoryPicker } from "../MoneyHQ/Transactions";

const AddAccount = lazy(() => import("../MoneyHQ/AddAccount"));

type Step = "choose" | "check" | "done";
const STEPS: Step[] = ["choose", "check", "done"];
const STEP_NAMES = ["File", "Check", "Done"];
type Role = "date" | "amount" | "debit" | "credit" | "payee" | "memo" | "category" | "balance" | "kind" | "account" | "ignore";
const ROLE_LABEL: Record<Role, string> = { date: "Date", amount: "Amount", debit: "Money out", credit: "Money in", payee: "Payee", memo: "Memo", category: "Category", balance: "Balance", kind: "In or out (debit, credit)", account: "Account", ignore: "Ignore" };
/** The mapped roles (every role but "ignore"); `category` is the file's own category column (MO-N06). */
const MAPPED: Role[] = ["date", "amount", "debit", "credit", "payee", "memo", "category", "balance", "kind", "account"];
const DATE_FORMATS = ["YYYY-MM-DD", "MM/DD/YYYY", "DD/MM/YYYY", "DD.MM.YYYY", "D MMM YYYY", "MM/DD'YY", "excel"];

export default function ImportWizard({ instanceId, open, onOpenChange, initialFile }: { instanceId: Id; open: boolean; onOpenChange: (o: boolean) => void; initialFile?: FinanceImportFile }) {
  const l = useLedgerCtx();
  const { go } = useMoney();
  const [step, setStep] = useState<Step>("choose");
  /** Where each account of a file with several goes; `null` leaves its rows out. */
  const [picks, setPicks] = useState<Record<string, Id | null>>({});
  /** The columns are open: by hand, or because the file cannot be read without help. */
  const [columns, setColumns] = useState(false);
  const [later, setLater] = useState(false);
  const [start, setStart] = useState<FinanceImportStart | null>(null);
  const [mapping, setMapping] = useState<ImportMapping | null>(null);
  const [accountId, setAccountId] = useState<Id | null>(null);
  const [preview, setPreview] = useState<FinanceImportPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [skip, setSkip] = useState<Set<number>>(new Set());
  const [overrides, setOverrides] = useState<Record<number, { categoryId?: Id }>>({});
  const [profileName, setProfileName] = useState("");
  const [saveProfile, setSaveProfile] = useState(true);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ inserted: number; skipped: number; transfersLinked: number; openingBalance?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const doneRef = useRef<HTMLDivElement>(null);
  const [addingAccount, setAddingAccount] = useState(false);

  const [fileName, setFileName] = useState<string | undefined>(initialFile?.displayName);
  /** Statements chosen together are gone through one after the other: a year of them is twelve files, not twelve trips. */
  const [queue, setQueue] = useState<FinanceImportFile[]>([]);
  const total = useRef(1);
  /** Files read ahead (a choice made in the file dialog is only good for a few minutes). */
  const staged = useRef(new Map<string, Promise<FinanceImportStart>>());
  const stage = (file: FinanceImportFile) => {
    let s = staged.current.get(file.grantId);
    if (!s) {
      s = api.finance.importStart({ instanceId, grantId: file.grantId });
      s.catch(() => undefined);
      staged.current.set(file.grantId, s);
    }
    return s;
  };
  const startWith = async (file: FinanceImportFile, rest: FinanceImportFile[] = file.next ?? [], before?: { columns: string; mapping: ImportMapping; accountId: Id }) => {
    setError(null);
    setBusy(true);
    setQueue(rest);
    total.current = Math.max(total.current, rest.length + 1);
    try {
      const s = await stage(file);
      rest.slice(0, 5).forEach(stage);
      setStart(s);
      // The same columns as the file before it: the same choices, straight to the review.
      if (before && before.columns === JSON.stringify([s.format, s.columns])) {
        setMapping(before.mapping);
        setAccountId(s.accountGuess ?? before.accountId);
        setFileName(file.displayName);
        setStep("check");
        return;
      }
      setMapping(s.mappingGuess);
      setAccountId(s.accountGuess ?? before?.accountId ?? null);
      setFileName(file.displayName);
      setProfileName(s.profileMatch?.name ?? file.displayName.replace(/\.[a-z]+$/i, ""));
      setPicks({});
      setColumns(false);
      setStep("check");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t read that file");
    } finally {
      setBusy(false);
    }
  };
  const pick = async () => {
    setError(null);
    try {
      const grants = await api.file.pick({ purpose: "import", filters: [{ name: "Bank statements", extensions: ["csv", "tsv", "txt", "ofx", "qfx", "qif"] }], multiple: true });
      const [first, ...next] = grants.map((g) => ({ grantId: g.grantId, displayName: g.displayName }));
      if (!first) return;
      await startWith(first, next);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn’t read that file");
    }
  };
  const nextFile = async () => {
    const [file, ...rest] = queue;
    if (!file) return;
    const before = start && mapping && accountId ? { columns: JSON.stringify([start.format, start.columns]), mapping, accountId } : undefined;
    setPreview(null);
    setResult(null);
    setProgress(null);
    setSkip(new Set());
    setOverrides({});
    setFlipped(false);
    setStart(null);
    setStep("choose");
    await startWith(file, rest, before);
  };
  // Opened from the shell's Import (or ⌘K) with a file already chosen: start from it.
  const started = useRef(false);
  useEffect(() => {
    if (!initialFile || started.current) return;
    started.current = true;
    void startWith(initialFile);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialFile]);

  // Live preview whenever the mapping or account changes (debounced).
  const several = !!mapping && mapping.account !== undefined;
  // A file with several accounts needs one to ask with; its rows go where the list says.
  const askWith = accountId ?? (several ? (l.accounts.find((a) => !a.closed)?.id ?? null) : null);
  const accounts = several ? picks : undefined;
  const known = l.categories.map((c) => c.id).join();
  const key = JSON.stringify({ mapping, askWith, accounts, known, id: start?.importId });
  useEffect(() => {
    if (!start || !mapping || !askWith) return;
    let live = true;
    setPreviewing(true);
    const t = setTimeout(async () => {
      try {
        const p = await api.finance.importPreview({ importId: start.importId, mapping, accountId: askWith, ...(accounts ? { accounts } : {}) });
        if (!live) return;
        setPreview(p);
        // Exact duplicates are skipped; possible duplicates start skipped too, awaiting review.
        setSkip(new Set(p.rows.filter((r) => r.duplicateOf || r.possibleDuplicate).map((r) => r.idx)));
        setError(null);
      } catch (e) {
        if (!live) return;
        setPreview(null);
        setColumns(true);
        setError(readError(e));
      } finally {
        if (live) setPreviewing(false);
      }
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // Card exports often list purchases as positive amounts. For a card or loan, when most rows of a CSV read as money
  // in, flip the signs once (the switch stays the user's to undo) and say so.
  const flipChecked = useRef(new Set<string>());
  const [flipped, setFlipped] = useState(false);
  useEffect(() => {
    if (!preview || !start || start.format !== "csv" || !accountId || !mapping || several) return;
    const key = `${start.importId}:${accountId}`;
    if (flipChecked.current.has(key)) return;
    flipChecked.current.add(key);
    const acct = l.acct.get(accountId);
    if (!acct || !DEBT_TYPES.has(acct.type) || mapping.invert) return;
    const amounts = preview.rows.map((r) => num(r.amount)).filter((x) => x !== 0);
    if (amounts.length >= 3 && amounts.filter((x) => x > 0).length / amounts.length > 0.6) {
      setMapping({ ...mapping, invert: true });
      setFlipped(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);

  const commit = async () => {
    if (!start || !mapping || !askWith || blocked) return;
    setError(null);
    setStep("done");
    setProgress({ done: 0, total: preview?.rows.length ?? 1 });
    try {
      const job = await api.finance.importCommit({
        importId: start.importId,
        mapping,
        accountId: askWith,
        ...(accounts ? { accounts } : {}),
        skip: [...skip],
        overrides,
        // A layout profile only means something for CSV (OFX, QFX and QIF carry their own fields).
        saveProfileAs: start.format === "csv" && saveProfile && profileName.trim() ? profileName.trim() : undefined,
        onEvent: (e) => {
          if (e.kind === "progress" && e.total) setProgress({ done: e.done, total: e.total });
        },
      });
      const r = await job.result;
      setResult(r);
      // The file's own closing balance, kept for the reconcile dialog (labelled with its source and date there).
      if (preview?.statement) void rememberStatement(askWith, { ...preview.statement, fileName, importedOn: todayIso() });
      // A chore, not a moment: no confetti (K3). The result line below is the confirmation.
      const taken = askWith;
      const done = `${plural(r.inserted, "transaction")} imported`;
      if (!r.inserted) notify.success("Nothing new to import");
      else
        notify.undo(
          done,
          async () => {
            await api.import.undo({ importJobId: job.jobId });
            // The opening balance the statement gave the empty account goes with it.
            if (r.openingBalance && l.dbs.accounts) {
              const opening = (await api.db.getSchema({ id: l.dbs.accounts })).properties.find((p) => p.role === "acct.opening");
              if (opening) await api.db.rowsUpdate({ updates: [{ id: taken, values: { [opening.id]: null } }] });
            }
            l.reload();
            setResult(null);
            setStep("check");
            notify.success("Import taken back");
          },
          { duration: 12_000, description: several ? plural(new Set(preview?.rows.map((x) => x.accountId)).size, "account") : l.acct.get(askWith)?.name },
        );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Import failed");
      setStep("check");
    }
  };

  const idx = STEPS.indexOf(step);
  const adding = preview ? preview.rows.length - skip.size : 0;
  // What the person still has to say before anything can be added.
  const open_ = several ? (preview?.fileAccounts ?? []).filter((f) => !f.accountId && !f.leftOut) : [];
  const blocked = !preview || !preview.rows.length || (several ? open_.length > 0 : !accountId);
  const footer = (
    <div className="flex items-center gap-2 w-full">
      {step === "check" ? (
        <Button variant="ghost" icon={ChevronLeft} onClick={() => setStep("choose")}>
          Another file
        </Button>
      ) : null}
      <span className="flex-1" />
      {step === "check" ? (
        <>
          {open_.length ? <span className="mo-none">Choose where {open_.length === 1 ? open_[0].name : `${open_.length} accounts`} {open_.length === 1 ? "goes" : "go"} first.</span> : null}
          <Button variant="primary" icon={FileUp} onClick={commit} disabled={blocked || previewing || adding === 0}>
            {adding ? `Import ${plural(adding, "transaction")}` : "Import"}
          </Button>
        </>
      ) : queue.length && (result || (step === "choose" && error && !busy)) ? (
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Stop here
          </Button>
          <Button variant="primary" iconRight={ArrowRight} onClick={() => void nextFile()}>
            Next file, {total.current - queue.length + 1} of {total.current}
          </Button>
        </>
      ) : step === "done" && result ? (
        <>
          {result.inserted ? (
            <Button
              variant="secondary"
              onClick={() => {
                onOpenChange(false);
                go("transactions", { filter: "review" });
              }}
            >
              Look them over
            </Button>
          ) : null}
          <Button variant="primary" onClick={() => onOpenChange(false)}>
            Done
          </Button>
        </>
      ) : null}
    </div>
  );
  const title = { choose: "Choose a file from your bank", check: fileName ?? "Check it", done: result ? "Done" : "Adding them" }[step];

  return (
    <Dialog open={open} onOpenChange={onOpenChange} size={step === "check" ? "lg" : "md"} title="Import transactions" description={`${title}${total.current > 1 ? `. File ${total.current - queue.length} of ${total.current}` : ""}`} footer={step === "choose" && !(queue.length && error && !busy) ? undefined : footer} dismissible={step !== "done" || !!result}>
      <div className="flex flex-col gap-5">
        <Stepper total={STEPS.length} current={result ? STEPS.length : idx} labels={STEP_NAMES} />
        {flipped && step === "check" && mapping?.invert ? (
          <div className="fh-alert" data-tone="info">
            <ArrowLeftRight size={16} />
            <span className="text-body-sm">Most amounts in this file read as money in, so the signs were turned round for this card: purchases count as money out.</span>
            <Button size="sm" variant="link" onClick={() => mapping && setMapping({ ...mapping, invert: false })}>
              Turn back
            </Button>
          </div>
        ) : null}
        {error ? (
          <div className="fh-alert" data-tone="warn">
            <AlertTriangle size={16} />
            <span className="text-body-sm">{error}</span>
          </div>
        ) : null}
        {/* Steps swap at once (K3 C0): input never waits on a transition. */}
        <div key={step}>
            {step === "choose" ? (
              <div className="flex flex-col gap-4">
                <FileDropZone title={busy ? "Reading the file…" : "Drop a file from your bank, or click to choose one"} hint="CSV, OFX, QFX or QIF. Nothing leaves this device." progress={busy ? null : undefined} onBrowse={() => void pick()} onFiles={() => void pick()} disabled={busy} />
                <p className="mo-none">It can come from a bank, or from YNAB, Monarch or Mint. What you already have is left out, most rows get a category by themselves, and you check everything before it is added.</p>
                {start && preview ? (
                  <Button variant="link" size="sm" className="self-start" onClick={() => setStep("check")}>
                    Back to {fileName ?? "the file"}
                  </Button>
                ) : null}
                {busy ? (
                  <div className="flex items-center gap-2 text-body-sm text-secondary">
                    <Spinner /> Reading the file…
                  </div>
                ) : null}
              </div>
            ) : null}

            {step === "check" && start && mapping ? (
              <div className="flex flex-col gap-4">
                {several ? (
                  <FileAccounts found={preview?.fileAccounts ?? (start.fileAccounts ?? []).map((name) => ({ name, rows: 0 }))} ledger={l} instanceId={instanceId} picks={picks} setPicks={setPicks} />
                ) : (
                  <div className="flex items-start gap-2" data-testid={start.profileMatch ? "import-profile-used" : undefined}>
                    <div className="flex-1 max-w-[360px]">
                    <Select label="Import into" value={accountId} onValueChange={setAccountId} options={l.accounts.filter((a) => !a.closed).map((a) => ({ value: a.id, label: a.name }))} placeholder="Choose the account" className="w-full" helper={start.profileMatch && accountId === start.accountGuess ? `As last time (${start.profileMatch.name}).` : undefined} />
                    </div>
                    <Button variant="ghost" className="mt-6" icon={Plus} onClick={() => setAddingAccount(true)}>
                      New account
                    </Button>
                  </div>
                )}
                {start.dateAmbiguity?.length ? <DateQuestion sample={start.sample} mapping={mapping} setMapping={setMapping} /> : null}
                {preview?.unknownCategories?.length ? <NewCategories names={preview.unknownCategories} instanceId={instanceId} ledger={l} /> : null}
                {preview ? (
                  preview.rows.length ? (
                    <ReviewStep preview={preview} skip={skip} setSkip={setSkip} overrides={overrides} setOverrides={setOverrides} ledger={l} several={several} busy={previewing} />
                  ) : open_.length ? null : (
                    <p className="mo-none">This file has no transactions that can be read. Say below what its columns hold.</p>
                  )
                ) : !askWith ? (
                  <p className="mo-none">Choose the account these transactions belong to.</p>
                ) : previewing ? (
                  <div className="flex items-center gap-2 text-body-sm text-secondary">
                    <Spinner /> Reading the file…
                  </div>
                ) : null}
                <div className="flex flex-col">
                  {start.format === "csv" ? (
                    <Under open={columns} onOpen={setColumns} title="Columns, dates and signs" summary={`${formatNumber(start.rowCount)} rows, ${start.format.toUpperCase()}`}>
                      <MapStep start={start} mapping={mapping} setMapping={setMapping} />
                    </Under>
                  ) : null}
                  {preview?.rows.length ? (
                    <Under open={later} onOpen={setLater} title="For next time" summary={start.format === "csv" && saveProfile ? "This layout is remembered" : undefined}>
                      <div className="flex flex-col gap-4">
                        {start.format === "csv" ? (
                          <div>
                            <div className="flex items-center gap-3">
                              <Switch checked={saveProfile} onCheckedChange={setSaveProfile} aria-label="Remember this layout" />
                              <div className="flex-1">
                                <div className="text-body-sm font-medium">Remember this layout</div>
                                <div className="mo-note !ml-0">The next file with these columns goes straight to the same {several ? "accounts" : "account"}.</div>
                              </div>
                            </div>
                            {saveProfile ? <Input fieldClassName="mt-3" label="Name of this layout" value={profileName} onChange={(e) => setProfileName(e.target.value)} /> : null}
                          </div>
                        ) : null}
                        <RuleSuggestions preview={preview} instanceId={instanceId} ledger={l} overrides={overrides} />
                      </div>
                    </Under>
                  ) : null}
                </div>
              </div>
            ) : null}

            {step === "done" ? (
              <div className="flex flex-col gap-2 py-4" ref={doneRef}>
                {result ? (
                  <>
                    <div className="text-h3 tabular fh-baseline">
                      Imported {formatNumber(result.inserted)} {result.inserted === 1 ? "transaction" : "transactions"}
                    </div>
                    <div className="text-body text-secondary max-w-[420px]">
                      {result.skipped ? `${result.skipped} skipped as duplicates. ` : ""}
                      {result.transfersLinked ? `${result.transfersLinked} linked as transfers between your accounts. ` : ""}
                      {result.inserted ? "They wait in To review until you have looked them over." : ""}
                    </div>
                    {preview?.statement && accountId ? (
                      <div className="text-body-sm text-secondary tabular">
                        Statement balance <Sensitive>{fmtMoney(preview.statement.balance, preview.statement.currency)}</Sensitive>
                        {preview.statement.asOf ? ` on ${dayLabel(preview.statement.asOf, true)}` : ""}. You can reconcile it in Accounts.
                      </div>
                    ) : null}
                    {!several && accountId && l.acct.get(accountId) && !result.openingBalance ? <BalanceQuestion key={accountId} account={l.acct.get(accountId)!} instanceId={instanceId} onSaved={l.reload} /> : null}
                    {result.openingBalance && accountId ? (
                      <div className="text-body-sm text-secondary tabular max-w-[420px]">
                        {l.acct.get(accountId)?.name ?? "The account"} had no opening balance, so it was set to <Sensitive>{fmtMoney(result.openingBalance, preview?.statement?.currency)}</Sensitive> to match the statement.
                      </div>
                    ) : null}
                  </>
                ) : (
                  <>
                    <div className="text-title">Adding transactions…</div>
                    <div className="w-[360px]">
                      <Progress value={progress ? progress.done / Math.max(1, progress.total) : 0} size={8} aria-label="Import progress" />
                    </div>
                    <div className="text-caption text-tertiary tabular" style={{ fontWeight: 400 }}>
                      {progress ? (
                        <>
                          <RollingNumber value={progress.done} format={(n) => formatNumber(Math.round(n))} countUp={false} /> of {formatNumber(progress.total)}
                        </>
                      ) : (
                        ""
                      )}
                    </div>
                  </>
                )}
              </div>
            ) : null}
        </div>
      </div>
      {addingAccount ? (
        <Suspense fallback={null}>
          <AddAccount
            instanceId={instanceId}
            initialType={start?.format === "qfx" || /card|visa|amex|master/i.test(fileName ?? "") ? "credit_card" : "checking"}
            onClose={() => setAddingAccount(false)}
            onCreated={(id) => {
              l.reload();
              setAccountId(id);
            }}
          />
        </Suspense>
      ) : null}
    </Dialog>
  );
}

/**
 * The rows are in, but not what was there before them: only the person knows what the bank shows, and until they say it no
 * total can. Closing the dialog is "not now"; Accounts asks again.
 */
function BalanceQuestion({ account, instanceId, onSaved }: { account: Account; instanceId: Id; onSaved: () => void }) {
  const { reloadOverview } = useMoney();
  const [asked] = useState(() => needsBalance(account));
  const [value, setValue] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  if (!asked) return null;
  if (saved) return <p className="text-body-sm text-secondary">{account.name} is set. Net worth and the forecast count from it.</p>;
  const save = async () => {
    if (value === null || busy) return;
    setBusy(true);
    try {
      await api.finance.accountUpdate({ instanceId, id: account.id, balanceToday: value });
      setSaved(true);
      onSaved();
      reloadOverview();
    } catch (e) {
      notify.fromError(e, "Couldn’t save the balance");
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="flex items-end gap-2 mt-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <MoneyField label={`What does your bank show in ${account.name} today?`} currency={account.currency || undefined} value={value} onChange={setValue} />
      <Button variant="secondary" type="submit" loading={busy} disabled={value === null}>
        Save
      </Button>
    </form>
  );
}

/** What went wrong with reading the file, as the person can act on it. */
function readError(e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  if (/date format/i.test(m)) return "The dates in this file can’t be read yet. Choose how they are written below.";
  if (/needs a date column/i.test(m)) return "Say below which column holds the date.";
  if (/needs an amount column/i.test(m)) return "Say below which column holds the amount, or which two hold money out and money in.";
  return m || "Couldn’t read this file with these columns";
}

/** A part of Check that is closed at rest. */
function Under({ open, onOpen, title, summary, children }: { open: boolean; onOpen: (o: boolean) => void; title: string; summary?: string; children: React.ReactNode }) {
  return (
    <section className="fh-fold" data-open={open ? "" : undefined}>
      <button type="button" className="fh-fold-head" aria-expanded={open} onClick={() => onOpen(!open)}>
        <Caret open={open} size={16} />
        <span className="text-body font-medium">{title}</span>
        {summary ? <span className="emp-section-summary">{summary}</span> : null}
      </button>
      <Collapse open={open}>
        <div className="fh-fold-body">{open ? children : null}</div>
      </Collapse>
    </section>
  );
}

/** The accounts a file names: each goes to one of yours, to a new one, or stays out. */
const LEAVE_OUT = "__out";
function FileAccounts({ found, ledger, instanceId, picks, setPicks }: { found: FinanceFileAccount[]; ledger: Ledger; instanceId: Id; picks: Record<string, Id | null>; setPicks: (p: Record<string, Id | null>) => void }) {
  const [busy, setBusy] = useState(false);
  const mine = ledger.accounts.filter((a) => !a.closed).map((a) => ({ value: a.id, label: a.name }));
  const missing = found.filter((f) => !f.accountId && !f.leftOut);
  const addAll = async () => {
    setBusy(true);
    const next = { ...picks };
    try {
      for (const f of missing) next[f.name] = (await api.finance.accountCreate({ instanceId, name: f.name || "Imported account", type: accountTypeOf(f.name) })).id;
    } catch (e) {
      notify.fromError(e, "Couldn’t add the accounts");
    }
    ledger.reload();
    setPicks(next);
    setBusy(false);
  };
  return (
    <section aria-label="Accounts in this file">
      <div className="flex items-center gap-3 mb-1">
        <span className="text-body font-medium">This file holds {plural(found.length, "account")}</span>
        {missing.length ? (
          <Button size="sm" variant="secondary" className="ml-auto" icon={Plus} loading={busy} onClick={() => void addAll()}>
            {missing.length === found.length ? (missing.length === 1 ? "Add it" : "Add all of them") : missing.length === 1 ? `Add ${missing[0].name}` : `Add the ${missing.length} missing`}
          </Button>
        ) : null}
      </div>
      <ul className="mo-list">
        {found.map((f) => (
          <li key={f.name} className="mo-fact">
            <span className="mo-who mo-named">
              <span className="truncate">{f.name || "No account name"}</span>
              {f.rows ? <span className="mo-note">{plural(f.rows, "row")}</span> : null}
            </span>
            <Select size="sm" aria-label={`Where ${f.name || "these rows"} go`} value={f.leftOut ? LEAVE_OUT : (f.accountId ?? null)} onValueChange={(v) => setPicks({ ...picks, [f.name]: v === LEAVE_OUT ? null : v })} options={[...mine, { value: LEAVE_OUT, label: "Leave out" }]} placeholder="Choose…" className="w-[220px]" />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The kind of account a name speaks of. */
export function accountTypeOf(name: string): string {
  if (/card|visa|amex|master|credit|sapphire|freedom|platinum/i.test(name)) return "credit_card";
  if (/saving|spar|épargne|ahorro|rainy|emergency/i.test(name)) return "savings";
  if (/broker|invest|401|ira\b|roth|isa\b/i.test(name)) return "brokerage";
  if (/cash|wallet/i.test(name)) return "cash";
  return "checking";
}

/** "03/04/2026": April or March? Asked once, with the first date of the file that shows the difference. */
function DateQuestion({ sample, mapping, setMapping }: { sample: string[][]; mapping: ImportMapping; setMapping: (m: ImportMapping) => void }) {
  const cells = mapping.date === undefined ? [] : sample.map((r) => r[mapping.date!] ?? "");
  const shown = cells.find((c) => {
    const [a, b] = c.split(/[/-]/);
    return a && b && Number(a) !== Number(b);
  });
  if (!shown) return null;
  const [a, b, y] = shown.split(/[/-]/).map((x) => Number(x));
  const iso = (m: number, d: number) => `${y < 100 ? 2000 + y : y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return (
    <div className="flex items-center gap-3 flex-wrap">
      <span className="text-body-sm">
        In this file, <span className="tabular">{shown}</span> is
      </span>
      <Segmented size="sm" value={mapping.dateFormat ?? ""} onValueChange={(v) => setMapping({ ...mapping, dateFormat: v })} aria-label="How the dates are written" options={[{ value: "MM/DD/YYYY", label: dayLabel(iso(a, b), true) }, { value: "DD/MM/YYYY", label: dayLabel(iso(b, a), true) }]} />
    </div>
  );
}

/** Categories the file uses and the budget lacks: added in one press, or left. */
function NewCategories({ names, instanceId, ledger }: { names: string[]; instanceId: Id; ledger: Ledger }) {
  const [busy, setBusy] = useState(false);
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  const add = async () => {
    setBusy(true);
    const groups = [...new Set(ledger.categories.filter((c) => !isIncomeGroup(c.group) && !isSavingGroup(c.group)).map((c) => c.group))];
    // Where a new category stands is a guess the person can change; the last spending group holds the fewest musts.
    const group = groups.find((g) => /want|fun|lifestyle|everyday|other/i.test(g)) ?? groups[groups.length - 1];
    let made = 0;
    try {
      for (const name of names) {
        await api.finance.categoryUpsert({ instanceId, name, group });
        made++;
      }
      notify.success(`${plural(made, "category", "categories")} added`, { description: `In ${group}. You can move them in Budget.` });
    } catch (e) {
      notify.fromError(e, "Couldn’t add the categories");
    }
    ledger.reload();
    setBusy(false);
  };
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-body-sm flex-1 min-w-[240px]">
        {plural(names.length, "category", "categories")} in this file {names.length === 1 ? "is" : "are"} not in your budget: {names.slice(0, 4).join(", ")}
        {names.length > 4 ? ` and ${names.length - 4} more` : ""}.
      </span>
      <Button size="sm" variant="secondary" loading={busy} onClick={() => void add()}>
        Add {names.length === 1 ? "it" : "them"}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setHidden(true)}>
        Leave empty
      </Button>
    </div>
  );
}

function MapStep({ start, mapping, setMapping }: { start: FinanceImportStart; mapping: ImportMapping; setMapping: (m: ImportMapping) => void }) {
  const cols = start.columns ?? start.sample[0]?.map((_, i) => `Column ${i + 1}`) ?? [];
  const roleOf = (i: number): Role => {
    for (const r of MAPPED) if ((mapping as unknown as Record<string, unknown>)[r] === i) return r;
    return "ignore";
  };
  const setRole = (i: number, role: Role) => {
    const next = { ...mapping } as ImportMapping & Record<string, unknown>;
    for (const r of MAPPED) if (next[r] === i) delete next[r];
    if (role !== "ignore") next[role] = i;
    if (role === "amount") {
      delete next.debit;
      delete next.credit;
    }
    if (role === "debit" || role === "credit") {
      delete next.amount;
      delete next.kind;
    }
    setMapping(next);
  };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end gap-x-6 gap-y-3 flex-wrap">
        <Select label="Dates are written" value={mapping.dateFormat ?? null} placeholder="Choose…" onValueChange={(v) => setMapping({ ...mapping, dateFormat: v })} options={DATE_FORMATS.map((f) => ({ value: f, label: f === "excel" ? "Excel day number" : f }))} className="w-[200px]" />
        <Switch size="sm" checked={mapping.invert} onCheckedChange={(v) => setMapping({ ...mapping, invert: v })} label="Turn the signs round (purchases are positive)" />
        <Switch size="sm" checked={mapping.decimalComma} onCheckedChange={(v) => setMapping({ ...mapping, decimalComma: v })} label="Decimal comma (1.234,56)" />
      </div>
      <div className="fh-map">
        <table className="fh-table">
          <thead>
            <tr>
              {cols.map((c, i) => (
                <th key={i} style={{ textTransform: "none", letterSpacing: 0 }}>
                  <div className="flex flex-col gap-1.5 py-2">
                    <span className="text-caption text-tertiary truncate" style={{ fontWeight: 500 }}>
                      {c}
                    </span>
                    <Select size="sm" value={roleOf(i)} onValueChange={(v) => setRole(i, v as Role)} options={(Object.keys(ROLE_LABEL) as Role[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }))} aria-label={`Use column ${c} as`} />
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {start.sample.slice(0, 6).map((r, i) => (
              <tr key={i}>
                {cols.map((_, j) => (
                  <td key={j} className={cn("text-secondary fh-cell-role", roleOf(j) === "ignore" && "opacity-40")} data-role={roleOf(j)} style={{ maxWidth: 220, overflow: "hidden", textOverflow: "ellipsis", transition: "opacity 200ms var(--ease-out)" }}>
                    {r[j] ?? ""}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Summary({ preview, skip }: { preview: FinanceImportPreview; skip: Set<number> }) {
  const transfers = preview.rows.filter((r) => r.transferPair).length;
  const possible = preview.rows.filter((r) => r.possibleDuplicate).length;
  const counts = { add: preview.rows.length - skip.size, already: preview.duplicates, alike: possible, transfers, sorted: preview.categorized, suggested: preview.suggested ?? 0 };
  return (
    <p className="fh-import-sum" data-testid="import-summary">{importWords(counts)}</p>
  );
}

function ReviewStep({ preview, skip, setSkip, overrides, setOverrides, ledger, several, busy }: { several: boolean; busy: boolean; preview: FinanceImportPreview; skip: Set<number>; setSkip: (s: Set<number>) => void; overrides: Record<number, { categoryId?: Id }>; setOverrides: (o: Record<number, { categoryId?: Id }>) => void; ledger: Ledger }) {
  const [lane, setLane] = useState<"all" | "review" | "transfers" | "uncat">("all");
  const rows = useMemo(
    () =>
      preview.rows.filter((r) => {
        if (lane === "review") return !!r.possibleDuplicate || !!r.duplicateOf;
        if (lane === "transfers") return !!r.transferPair;
        if (lane === "uncat") return !r.transferPair && !(overrides[r.idx]?.categoryId ?? r.categoryId) && !(r.splits?.length && r.splits.every((x) => x.categoryId));
        return true;
      }),
    [preview.rows, lane, overrides],
  );
  const toggle = (idx: number) => {
    const n = new Set(skip);
    if (n.has(idx)) n.delete(idx);
    else n.add(idx);
    setSkip(n);
  };
  const hues = useMemo(() => categoryHues(ledger.categories), [ledger.categories]);
  const transferCount = preview.rows.filter((r) => r.transferPair).length;
  const reviewCount = preview.rows.filter((r) => r.possibleDuplicate || r.duplicateOf).length;
  return (
    <div className="flex flex-col gap-3">
      <Summary preview={preview} skip={skip} />
      {preview.unsplit ? (
        <div className="text-body-sm text-secondary" data-testid="import-unsplit">
          {preview.unsplit === 1 ? "1 transaction has" : `${formatNumber(preview.unsplit)} transactions have`} split lines that don’t add up to the total, so {preview.unsplit === 1 ? "it imports" : "they import"} as one transaction. You can split {preview.unsplit === 1 ? "it" : "them"} afterwards.
        </div>
      ) : null}
      {preview.unread ? (
        <p className="mo-none !py-0" data-testid="import-unread">
          {plural(preview.unread.count, "line")} {preview.unread.count === 1 ? "is" : "are"} no {preview.unread.count === 1 ? "transaction" : "transactions"} and {preview.unread.count === 1 ? "was" : "were"} left out: “{preview.unread.lines[0]}”{preview.unread.count > 1 ? " and others" : ""}.
        </p>
      ) : null}
      <Segmented
        size="sm"
        value={lane}
        onValueChange={setLane}
        aria-label="Show"
        options={[
          { value: "all", label: `All ${preview.rows.length}` },
          { value: "review", label: reviewCount ? `Duplicates ${reviewCount}` : "Duplicates" },
          { value: "transfers", label: transferCount ? `Transfers ${transferCount}` : "Transfers" },
          { value: "uncat", label: "No category" },
        ]}
      />
      <div className="fh-review" aria-busy={busy}>
        {rows.slice(0, 400).map((r) => {
          const catId = overrides[r.idx]?.categoryId ?? r.categoryId;
          const cat = catId ? ledger.cat.get(catId) : undefined;
          const skipped = skip.has(r.idx);
          // The file's split lines (QIF `S`/`$`) import as the row's split parts unless one category is picked (MO-16).
          const splits = !overrides[r.idx]?.categoryId && r.splits?.length ? r.splits : null;
          const splitText = splits
            ?.map((x) => `${(x.categoryId ? ledger.cat.get(x.categoryId)?.name : null) ?? (x.label ? `${x.label} (uncategorised)` : "Uncategorised")} ${fmtMoney(Math.abs(num(x.amount)))}`)
            .join(" · ");
          return (
            <div key={r.idx} className="fh-review-row" data-skipped={skipped ? "" : undefined}>
              <Checkbox checked={!skipped} onCheckedChange={() => toggle(r.idx)} aria-label={skipped ? "Include" : "Skip"} disabled={!!r.duplicateOf} />
              <span className="w-[64px] text-caption text-tertiary tabular">{dayLabel(r.date)}</span>
              <span className="flex-1 min-w-0">
                <span className="block truncate text-body-sm font-medium">{r.payee}</span>
                {splits || (several && r.accountId) || r.rawPayee !== r.payee ? (
                  <span className="block truncate text-caption text-tertiary font-normal">
                    {splits ? <span data-testid="import-split-lines">Split: {splitText}</span> : [several && r.accountId ? ledger.acct.get(r.accountId)?.name : null, r.rawPayee !== r.payee ? r.rawPayee : null].filter(Boolean).join(" · ")}
                  </span>
                ) : null}
              </span>
              {r.duplicateOf ? (
                <Badge tone="neutral" icon={Copy}>
                  Already imported
                </Badge>
              ) : r.possibleDuplicate ? (
                <Tooltip content="Same amount within 3 days and a near-identical payee. Include it only if it’s a separate purchase.">
                  <span tabIndex={0}>
                    <Badge tone="warning" icon={AlertTriangle}>
                      Possible duplicate
                    </Badge>
                  </span>
                </Tooltip>
              ) : r.transferPair ? (
                <Badge tone="info" icon={ArrowLeftRight}>
                  Transfer · linked
                </Badge>
              ) : (
                <CategoryPicker
                  categories={ledger.categories}
                  value={catId ?? null}
                  onChange={(c) => setOverrides({ ...overrides, [r.idx]: { categoryId: c ?? undefined } })}
                  income={num(r.amount) > 0}
                  trigger={
                    <button type="button" className="fh-chip" data-kind={cat ? "cat" : splits ? "split" : "none"} aria-label={splits ? `Split into ${splits.length} parts. Choose one category instead` : undefined}>
                      {cat ? <i className="mo-dot" style={{ ["--c" as string]: hue(hues.get(cat.id)) }} aria-hidden /> : null}
                      <span className="truncate max-w-[130px]">{cat ? cat.name : splits ? `Split · ${splits.length} parts` : "Add category"}</span>
                      {cat && !overrides[r.idx] ? <span className="fh-conf" data-c={r.confidence}>{r.confidence === "rule" ? "rule" : r.confidence === "suggested" ? "suggested" : ""}</span> : null}
                    </button>
                  }
                />
              )}
              <span className="w-[96px] flex justify-end">
                <Amount value={toMoney(r.amount)} signed={num(r.amount) > 0} className="text-body-sm font-medium" align="end" />
              </span>
            </div>
          );
        })}
        {!rows.length ? <div className="py-10 text-center text-body-sm text-tertiary">Nothing here.</div> : null}
      </div>
    </div>
  );
}

function RuleSuggestions({ preview, instanceId, ledger, overrides }: { preview: FinanceImportPreview; instanceId: Id; ledger: Ledger; overrides: Record<number, { categoryId?: Id }> }) {
  const [made, setMade] = useState<Set<string>>(new Set());
  const suggestions = useMemo(() => {
    const m = new Map<string, { payee: string; categoryId?: Id; n: number }>();
    for (const r of preview.rows) {
      if (r.transferPair || r.duplicateOf || r.confidence === "rule") continue;
      const c = overrides[r.idx]?.categoryId ?? r.categoryId;
      const e = m.get(r.payee) ?? { payee: r.payee, categoryId: c, n: 0 };
      e.n++;
      if (c) e.categoryId = c;
      m.set(r.payee, e);
    }
    return [...m.values()].filter((e) => e.n >= 2 && e.categoryId).sort((a, b) => b.n - a.n).slice(0, 6);
  }, [preview.rows, overrides]);
  // Why there is nothing to suggest: repeats without a category yet, repeats a rule already covers, or no repeats.
  const why = useMemo(() => {
    const n = new Map<string, { n: number; cat: boolean; rule: boolean }>();
    for (const r of preview.rows) {
      if (r.transferPair || r.duplicateOf) continue;
      const e = n.get(r.payee) ?? { n: 0, cat: false, rule: false };
      e.n++;
      e.cat ||= !!(overrides[r.idx]?.categoryId ?? r.categoryId);
      e.rule ||= r.confidence === "rule";
      n.set(r.payee, e);
    }
    const repeats = [...n.values()].filter((e) => e.n >= 2);
    if (repeats.some((e) => !e.cat)) return "Give a repeated payee a category above and a rule is suggested here.";
    if (repeats.length) return "Every repeat is already covered by a rule.";
    return "No payee appears more than once in this file.";
  }, [preview.rows, overrides]);
  const create = async (s: { payee: string; categoryId?: Id }) => {
    if (!s.categoryId) return;
    try {
      await api.finance.ruleUpsert({ instanceId, rule: { name: `${s.payee} → ${ledger.cat.get(s.categoryId)?.name ?? ""}`, priority: 20, when: { all: [{ field: "payee", op: "equals", value: s.payee }] }, then: { categoryId: s.categoryId }, continue: false } });
      setMade((x) => new Set(x).add(s.payee));
    } catch (e) {
      notify.fromError(e, "Couldn’t create the rule");
    }
  };
  return (
    <div>
      <div className="flex items-center gap-2 mb-1">
        <span className="text-body-sm font-semibold">Turn repeats into rules</span>
      </div>
      {suggestions.length ? <p className="mo-none mb-2">These payees appear more than once in this file. A rule gives them their category from now on.</p> : null}
      {suggestions.length ? (
        <div className="flex flex-col gap-1.5">
          {suggestions.map((s) => {
            const cat = s.categoryId ? ledger.cat.get(s.categoryId) : undefined;
            const done = made.has(s.payee);
            return (
              <div key={s.payee} className="flex items-center gap-3 py-1">
                <span className="flex-1 text-body-sm">
                  <b>{s.payee}</b> <span className="text-tertiary">({s.n}×)</span> → {cat?.name}
                </span>
                <Button size="xs" variant={done ? "ghost" : "secondary"} icon={done ? Check : undefined} disabled={done} onClick={() => void create(s)}>
                  {done ? "Rule created" : "Create rule"}
                </Button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-body-sm text-tertiary">{why}</div>
      )}
    </div>
  );
}
