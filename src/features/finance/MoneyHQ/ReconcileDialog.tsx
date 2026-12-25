/**
 * The reconcile dialog for one account (Accounts tab), loaded on demand.
 */
import { CheckCircle2, Scale } from "lucide-react";
import { m } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/backend";
import type { Id } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { Amount } from "@/ui/Amount";
import { Button } from "@/ui/Button";
import { Checkbox } from "@/ui/Checkbox";
import { Dialog } from "@/ui/Dialog";
import { Input } from "@/ui/Input";
import { MoneyField } from "@/ui/MoneyField";
import { motionSeconds } from "@/ui/motion/register";
import { useReducedMotionPref } from "@/ui/motion/useReducedEffects";
import { Sensitive } from "@/ui/Sensitive";
import { baseCurrency } from "../shared/currency";
import { dayLabel, fmtMoney, num, todayIso, toMoney } from "../shared/format";
import { useAsync } from "../shared/hooks";
import { loadStatement, useRememberedStatement } from "../shared/statements";
import { DEBT_TYPES, toTxn, useLedgerCtx, type Account, type Txn } from "./ledger";
import { useMoney } from "./MoneyHQ";
import { reconcileCompare, statementFieldFromFile, unclearedFor } from "./reconcile";

/**
 * Honest reconcile (PROGRAMME-v3 K5b): the statement balance is the user's to enter — never pre-filled with Ultra
 * Note's own figure. When the last import of this account reported a closing balance (`FinanceImportPreview.
 * statement`), it is offered pre-filled with its source and date. The difference is statement − cleared as of the
 * statement date; when it is not zero, the transactions not cleared yet are listed to tick against the statement, and the
 * difference follows each tick. Finishing locks the cleared rows as reconciled. Cards and loans are entered as the statement prints
 * them, an amount owed (see reconcile.ts for the sign rule). Success is the quiet C3 moment: a check that draws in
 * (≤ 600 ms; a crossfade under reduced motion), then the dialog closes.
 */
export default function ReconcileDialog({ account, onClose, onDone }: { account: Account; onClose: () => void; onDone: () => void }) {
  const { instanceId } = useMoney();
  const isDebt = DEBT_TYPES.has(account.type);
  const remembered = useRememberedStatement(account.id);
  useEffect(() => void loadStatement(account.id), [account.id]);
  // Only a statement newer than the last reconcile is worth offering.
  const offer = remembered && (!account.reconciled || (remembered.asOf ?? remembered.importedOn) > account.reconciled) ? remembered : undefined;
  const offered = offer ? statementFieldFromFile(isDebt, offer.balance) : null;
  const currency = account.currency || baseCurrency();
  const [statement, setStatement] = useState<string | null>(offered);
  const [asOf, setAsOf] = useState<string>(offer?.asOf ?? todayIso());
  const [touched, setTouched] = useState(false);
  // The remembered statement loads from the vault: pre-fill once it arrives, unless the user has started typing.
  useEffect(() => {
    if (touched || !offer || offered === null) return;
    setStatement(offered);
    if (offer.asOf) setAsOf(offer.asOf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offered, offer?.asOf]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const reduced = useReducedMotionPref();
  const fromFile = offered !== null && statement === offered;
  // The cleared balance as of the statement date, from the backend's ledger (exact decimals).
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(asOf);
  const preview = useAsync(() => api.finance.reconcile({ instanceId, accountId: account.id, asOf, commit: false }), [instanceId, account.id, asOf], { enabled: validDate });
  const cleared = preview.data ? num(preview.data.cleared) : null;
  const cmp = reconcileCompare(isDebt, statement, cleared ?? 0);
  const l = useLedgerCtx();
  // This account's newest rows; what is ticked here stays in the list (unticking a slip must be one click).
  const rows = useAsync(async () => (await api.finance.txnsQuery({ instanceId, accountId: account.id, to: asOf, offset: 0, limit: 1000 })).rows.map(toTxn), [instanceId, account.id, asOf], { enabled: validDate });
  const [ticked, setTicked] = useState<ReadonlySet<Id>>(new Set());
  const pending = useMemo(() => unclearedFor(rows.data ?? [], asOf, cmp.diff), [rows.data, asOf, cmp.diff]);
  const listed = (rows.data ?? []).filter((t) => pending.list.includes(t.id) || ticked.has(t.id));
  const mark = async (ids: Id[], on: boolean) => {
    const set = new Set(ids);
    setTicked((s) => new Set([...s, ...ids]));
    rows.set((prev) => prev?.map((t) => (set.has(t.id) ? { ...t, cleared: on ? "cleared" : "uncleared" } : t)));
    if (await l.updateTxns(ids.map((id) => ({ id, cleared: on ? "cleared" : "uncleared" })))) preview.reload();
    else rows.reload();
  };
  const showList = cmp.entered && cleared !== null && (listed.length > 0 || (!cmp.ok && !!rows.data));
  useEffect(() => {
    if (!done) return;
    // The C3 moment plays out, then holds for a beat before the dialog closes.
    const t = window.setTimeout(onDone, Math.round(motionSeconds("reconcileSuccess", reduced) * 1000) + 400);
    return () => window.clearTimeout(t);
  }, [done, reduced, onDone]);
  const finish = async () => {
    if (cleared === null) return;
    setBusy(true);
    try {
      const res = await api.finance.reconcile({ instanceId, accountId: account.id, asOf, commit: true });
      notify.success(`${account.name} reconciled`, { description: `${res.count} cleared ${res.count === 1 ? "transaction" : "transactions"} locked to ${dayLabel(asOf, true)}.` });
      setDone(true);
    } catch (e) {
      notify.fromError(e, "Couldn’t reconcile");
    } finally {
      setBusy(false);
    }
  };
  const last = account.reconciled ? `. Last reconciled ${dayLabel(account.reconciled, true)}` : "";
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Reconcile ${account.name}`}
      description={isDebt ? `Enter the amount owed as your statement prints it${last}.` : `Enter the closing balance from your statement${last}.`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={done}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!cmp.ok || done || cleared === null} loading={busy} onClick={finish}>
            Finish reconciling
          </Button>
        </>
      }
    >
      {done ? (
        <ReconcileSuccess reduced={reduced} label={`Reconciled to ${dayLabel(asOf, true)}`} />
      ) : (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-[1fr_auto] gap-3 items-end">
            <MoneyField
              // A focused field keeps its own text, so the statement offered from the last import (it loads from the
              // vault after the dialog opens) remounts the field to show it, until the user types.
              key={touched ? "typed" : (offered ?? "empty")}
              label={isDebt ? "Amount owed on statement" : "Statement balance"}
              value={statement}
              onChange={(v) => {
                setTouched(true);
                setStatement(v);
              }}
              currency={currency}
              autoFocus
              placeholder="From your statement"
            />
            <Input label="Statement date" type="date" value={asOf} max={todayIso()} onChange={(e) => setAsOf(e.target.value || todayIso())} className="w-[150px]" />
          </div>
          {offer && offered !== null ? (
            <p className="text-caption text-tertiary -mt-2">
              {fromFile ? "From" : "Your last import,"} {offer.fileName ?? "the last import"} ({offer.source === "ofx" ? "OFX closing balance" : "CSV balance column"}
              {offer.asOf ? `, as of ${dayLabel(offer.asOf, true)}` : ""}, imported {dayLabel(offer.importedOn, true)}){fromFile ? "" : `, reported ${fmtMoney(num(offered), offer.currency ?? currency)}${isDebt ? " owed" : ""}`}.
            </p>
          ) : null}
          <div className="fh-recon" data-ok={cmp.ok ? "" : undefined} data-empty={cmp.entered ? undefined : ""}>
            {cmp.ok ? <CheckCircle2 size={18} /> : <Scale size={18} />}
            <div className="flex-1">
              <div className="text-body-sm font-medium tabular">
                {!cmp.entered ? (isDebt ? "Enter the amount owed" : "Enter the statement balance") : cmp.ok ? (isDebt ? "Matches the cleared amount owed" : "Matches the cleared balance") : <>Off by <Sensitive>{fmtMoney(Math.abs(cmp.diff), currency)}</Sensitive></>}
              </div>
              <div className="text-caption text-tertiary tabular font-normal">
                {isDebt ? "Owed (cleared) in Ultranote" : "Cleared in Ultranote"} on {validDate ? dayLabel(asOf, true) : "that date"}: <Sensitive>{cleared === null ? "…" : fmtMoney(cmp.clearedShown, currency)}</Sensitive>
                {cmp.hint ? ` · ${cmp.hint}` : ""}
              </div>
            </div>
          </div>
          {showList ? <Uncleared rows={listed} match={pending.match} off={!cmp.ok} currency={currency} onMark={mark} /> : null}
        </div>
      )}
    </Dialog>
  );
}

/** Not cleared yet: tick what the statement shows, and the difference above follows. */
function Uncleared({ rows, match, off, currency, onMark }: { rows: Txn[]; match: "all" | string | null; off: boolean; currency: string; onMark: (ids: Id[], on: boolean) => void }) {
  const open = rows.filter((t) => t.cleared === "uncleared");
  if (!rows.length) return <p className="m-0 text-body-sm text-secondary">Every transaction up to this date is cleared already. One on your statement may be missing here, or be in here twice.</p>;
  return (
    <div>
      <div className="flex items-baseline gap-3">
        <span className="text-body-sm font-medium">Tick what is on your statement</span>
        {open.length > 1 ? (
          <Button size="xs" variant="link" className="ml-auto" onClick={() => onMark(open.map((t) => t.id), true)}>
            Tick all {open.length}
          </Button>
        ) : null}
      </div>
      {off && match ? <p className="mt-1 mb-0 text-caption text-secondary">{match === "all" ? "Together, these are exactly the difference." : "The marked one is exactly the difference."}</p> : null}
      <ul className="fh-recon-list">
        {rows.map((t) => (
          <li key={t.id} data-match={off && match === t.id ? "" : undefined}>
            <Checkbox
              checked={t.cleared !== "uncleared"}
              onCheckedChange={(v) => onMark([t.id], v)}
              label={
                <span className="flex items-baseline gap-3">
                  <span className="text-caption text-tertiary tabular fh-recon-day">{dayLabel(t.date)}</span>
                  <span className="truncate flex-1">{t.payee || "Unknown payee"}</span>
                  <Amount value={toMoney(t.amount, currency)} align="end" />
                </span>
              }
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Reconcile success: the C3 signature moment from the motion register (`reconcileSuccess`, ≤ 600 ms). The ring fades
 * in over the first 40%, then the tick draws; under reduced motion the whole mark crossfades in (150 ms), nothing
 * travels or draws.
 */
function ReconcileSuccess({ reduced, label }: { reduced: boolean; label: string }) {
  const t = motionSeconds("reconcileSuccess", reduced);
  const ease = [0.2, 0, 0, 1] as const;
  return (
    <m.div className="fh-recon-done" role="status" initial={{ opacity: reduced ? 0 : 1 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? t : 0 }}>
      <svg width="44" height="44" viewBox="0 0 44 44" aria-hidden>
        <m.circle cx="22" cy="22" r="20" fill="none" strokeWidth="2" className="fh-recon-ring" initial={{ opacity: reduced ? 0.28 : 0 }} animate={{ opacity: 0.28 }} transition={{ duration: reduced ? 0 : t * 0.4, ease }} />
        <m.path d="M14 22.5l5.5 5.5L30 17" fill="none" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="fh-recon-tick" initial={{ pathLength: reduced ? 1 : 0 }} animate={{ pathLength: 1 }} transition={{ duration: reduced ? 0 : t * 0.6, delay: reduced ? 0 : t * 0.4, ease }} />
      </svg>
      <div className="text-body-sm font-medium">{label}</div>
    </m.div>
  );
}
