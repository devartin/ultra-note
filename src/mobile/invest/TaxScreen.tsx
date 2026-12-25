/**
 * Taxes: what will be due, when is the next payment, and which papers are in. The estimate is the desktop's own; the one
 * thing done here is ticking a paper that has arrived.
 */
import { Ellipsis } from 'lucide-react';
import { api } from '@/backend';
import type { Id, QuarterlyPlan } from '@/backend/types';
import { num, todayIso } from '@/features/finance/shared/format';
import { useAsync } from '@/features/finance/shared/hooks';
import { useTaxData, type DocRow, type TaxData } from '@/features/taxes/data';
import { documentCount, filingDeadline, isPriorReturn } from '@/features/taxes/model';
import { isLateDoc } from '@/features/taxes/sentence';
import { actionSheet, Check, Empty, Row, RowsLoading, Screen, Section } from '../kit';
import { day, Figure, useEye, Whole } from '../money/parts';

const MAC = 'On your Mac: the estimator, payments, deductions, other years';

export default function TaxScreen({ instanceId }: { instanceId: Id }) {
  const tx = useTaxData(instanceId);
  const eye = useEye();
  const ready = !!tx.profile && tx.loaded;
  return (
    <Screen
      title="Taxes"
      large
      subtitle={ready ? String(tx.year) : undefined}
      actions={[eye, { icon: Ellipsis, label: 'More', onPress: () => actionSheet({ actions: [], note: MAC, cancelLabel: 'Close' }) }]}
      busy={!ready && !tx.problem}
    >
      {ready ? (
        <>
          {tx.organizer ? null : <Estimate tx={tx} />}
          <Documents tx={tx} />
          {tx.organizer ? null : <p className="ph-money-foot">An estimate for planning. Check the figures that matter with a tax professional.</p>}
        </>
      ) : tx.problem ? (
        <Empty title="Taxes didn’t load" body={tx.problem} action={{ label: 'Try again', onPress: tx.retry }} />
      ) : (
        <RowsLoading />
      )}
    </Screen>
  );
}

function Estimate({ tx }: { tx: TaxData }) {
  const plan = usePlan(tx);
  if (tx.input && !tx.hasIncome) return <Empty title="No estimate yet" body="Add your income on your Mac: Taxes, Estimator. What will be due is then here." />;
  if (tx.problem) return <Empty title="The estimate couldn’t be worked out" body={tx.problem} action={{ label: 'Try again', onPress: tx.retry }} />;
  const balance = tx.estimate ? num(tx.estimate.balance) : null;
  const today = todayIso();
  const next = plan?.due.find((d) => d.status !== 'paid' && num(d.suggested) > 0.5 && (d.status === 'late' || d.date >= today));
  const line = next ? (
    <>
      {next.status === 'late' ? 'A payment of' : 'Next payment'} <Whole value={num(next.suggested)} currency={tx.currency} /> {next.status === 'late' ? `was due ${day(next.date)}` : `on ${day(next.date)}`}
    </>
  ) : balance !== null && balance > 0.5 ? (
    `Due when you file, by ${day(filingDeadline(tx.year))}`
  ) : undefined;
  return (
    <Figure label={balance === null || balance >= 0 ? 'Estimated balance due' : 'Estimated refund'} line={line}>
      {balance === null ? ' ' : <Whole value={Math.abs(balance)} currency={tx.currency} />}
    </Figure>
  );
}

/** The quarterly plan as the desktop asks for it (`taxes/QuarterlyPlan.tsx`): a late payment counts for the quarter it was for. */
function usePlan(tx: TaxData): QuarterlyPlan | null {
  const { profile: p, estimate: est, pack } = tx;
  const paid = tx.payments.filter((x) => x.paidOn && x.amount).map((x) => ({ date: x.due && (x.paidOn as string) > x.due ? x.due : (x.paidOn as string), amount: x.amount.toFixed(2) }));
  const plan = useAsync(
    () => (p && est ? api.tax.quarterlyPlan({ packId: pack?.id ?? p.packId, year: p.year, method: p.method, estimate: est, priorYearTax: p.priorYearTax, priorYearAgi: p.priorYearAgi, paid }) : Promise.resolve(null)),
    [pack?.id, p?.year, p?.method, p?.priorYearTax, p?.priorYearAgi, est?.totalTax, est?.balance, est?.withheld, JSON.stringify(paid)],
  );
  return plan.data ?? null;
}

function Documents({ tx }: { tx: TaxData }) {
  const today = todayIso();
  const docs = tx.docs.filter((d) => d.status !== 'n_a');
  if (!docs.length) return <Empty title="No papers on the list" body="The list of forms to wait for is made on your Mac: Taxes, Documents." />;
  const isIn = (d: DocRow) => d.status !== 'expected';
  const by = (a: DocRow, b: DocRow) => (a.expected ?? '9').localeCompare(b.expected ?? '9');
  // What is still to come first, by the day it should arrive; what is in goes last.
  const rows = [...docs.filter((d) => !isIn(d)).sort(by), ...docs.filter(isIn).sort(by)];
  const { received, expected } = documentCount(tx.docs);
  return (
    <Section title="Documents" note={`${received} of ${expected} in`}>
      {rows.map((d) => {
        const late = isLateDoc(d, today);
        return (
          <Row
            key={d.id}
            leading={<Check checked={isIn(d)} label={d.name} onChange={(v) => void tx.setDocStatus(d.id, v ? 'received' : 'expected')} />}
            title={d.name}
            meta={d.issuer || undefined}
            struck={isIn(d)}
            detail={isIn(d) ? undefined : isPriorReturn(d.name) ? 'From last year' : d.expected ? (late ? `Since ${day(d.expected)}` : day(d.expected)) : undefined}
            detailTone={late ? 'now' : undefined}
          />
        );
      })}
    </Section>
  );
}
