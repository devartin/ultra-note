/**
 * Investments: what are they worth? One figure with today and the last year, then the holdings, largest first. Press one
 * for its shares, price and gain. Reading only: trades and plans are made on the Mac.
 */
import { CandlestickChart, Ellipsis } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/backend';
import type { Holding, Id, PortfolioSummary } from '@/backend/types';
import { fmtPct, fmtPrice, fmtQty, fmtWhole, num } from '@/features/finance/shared/format';
import { readKey, useAsync, useDbChanged } from '@/features/finance/shared/hooks';
import { ticker } from '@/features/markets/data';
import { moveLabel, pricesFrom } from '@/features/markets/session';
import { unpriced, usePortfolioSummary } from '@/features/portfolio/data';
import { isoDay } from '@/lib/dates';
import { usePrivacy } from '@/stores/privacy';
import { useTree } from '@/stores/tree';
import { actionSheet, Empty, Fact, MoreRow, openSheet, PhoneSheet, Row, RowsLoading, Screen, Section } from '../kit';
import { day, Exact, Figure, useEye, Whole } from '../money/parts';
import { Trend } from '../money/Trend';
import { useScreen } from '../nav/screenContext';
import { usePhoneNav } from '../nav/store';

/** Holdings at rest. */
const FIRST = 7;
/** Prices shown this long ago are asked for again when the screen comes back. */
const OLD_MS = 60_000;

export default function InvestScreen({ instanceId }: { instanceId: Id }) {
  const { active } = useScreen();
  const eye = useEye();
  const summary = usePortfolioSummary(instanceId);
  const dbs = useTree((s) => s.byId);
  const mine = useMemo(() => [...dbs.values()].filter((p) => p.kind === 'database' && p.appInstanceId === instanceId).map((p) => p.id), [dbs, instanceId]);
  useDbChanged(mine, summary.reload, 400);
  const { reload } = summary;
  const last = useRef(Date.now());
  useEffect(() => {
    if (!active) return;
    if (Date.now() - last.current > OLD_MS) reload();
    last.current = Date.now();
  }, [active, reload]);
  const more = () =>
    actionSheet({
      actions: [{ label: 'Markets', icon: CandlestickChart, onPress: () => usePhoneNav.getState().open({ t: 'markets' }) }],
      note: 'On your Mac: trades, performance, dividends, rebalance, policy',
      cancelLabel: 'Close',
    });
  const s = summary.data;
  return (
    <Screen title="Investments" large actions={[eye, { icon: Ellipsis, label: 'More', onPress: more }]} busy={!s && !summary.error}>
      {s ? (
        s.holdings.length || num(s.cash?.amount) > 0 ? (
          <Body instanceId={instanceId} s={s} />
        ) : (
          <Empty title="No investments yet" body="Add what you own on your Mac: Investments, Add trade. Here you see what it is worth." />
        )
      ) : summary.error ? (
        <Empty title="Your investments didn’t load" body={summary.error} action={{ label: 'Try again', onPress: reload }} />
      ) : (
        <RowsLoading count={9} />
      )}
    </Screen>
  );
}

function Body({ instanceId, s }: { instanceId: Id; s: PortfolioSummary }) {
  const currency = s.totalValue.currency;
  const hidden = usePrivacy((x) => x.hidden);
  const [all, setAll] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const req = { instanceId, range: '1y' as const };
  const perf = useAsync(() => api.portfolio.performance(req), [instanceId, s.totalValue.amount], { cacheKey: readKey('portfolio_performance', req) });
  const p = perf.data;
  const holdings = useMemo(() => [...s.holdings].sort((a, b) => num(b.value.amount) - num(a.value.amount)), [s.holdings]);
  // Never "1 more": that one takes no more room than the words.
  const shown = all || holdings.length <= FIRST + 1 ? holdings : holdings.slice(0, FIRST);
  const none = unpriced(s);
  const today = num(s.dayChange.amount);
  const read = p && at !== null ? { t: p.t[at], v: p.value[at] } : null;
  const cash = num(s.cash?.amount);
  return (
    <>
      <Figure
        label={read ? `Worth on ${day(isoDay(read.t))}` : 'Worth now'}
        line={
          none.all ? (
            'No prices yet, so this is what you paid.'
          ) : Math.abs(today) >= 0.5 ? (
            <>
              <Whole value={Math.abs(today)} currency={currency} /> {today < 0 ? 'down' : 'up'} {moveLabel({ asOf: s.asOf })}
            </>
          ) : (
            `No change ${moveLabel({ asOf: s.asOf })}`
          )
        }
        picture={
          p && p.value.length > 1 ? (
            <Trend
              values={p.value}
              from={day(isoDay(p.t[0]))}
              to="Today"
              at={at}
              onRead={hidden ? undefined : setAt}
              summary={hidden ? 'Value over the last year' : `Value over the last year, from ${fmtWhole(p.value[0], { currency })} to ${fmtWhole(p.value[p.value.length - 1], { currency })}`}
            />
          ) : p || perf.error ? null : (
            <div className="ph-money-trend" aria-hidden>
              <div className="ph-money-plot" />
            </div>
          )
        }
      >
        <Whole value={read ? read.v : num(s.totalValue.amount)} currency={currency} />
      </Figure>
      <Section title="Holdings">
        {shown.map((h) => (
          <Row
            key={h.symbol}
            title={nameOf(h)}
            detail={<Whole value={num(h.value.amount)} currency={currency} />}
            onPress={() => openSheet((close) => <HoldingSheet h={h} asOf={s.asOf} currency={currency} onClose={close} />)}
          />
        ))}
        {shown.length < holdings.length ? <MoreRow onPress={() => setAll(true)}>{holdings.length - shown.length} more</MoreRow> : null}
        {cash >= 0.5 && shown.length === holdings.length ? <Row title="Cash" detail={<Whole value={cash} currency={currency} />} /> : null}
      </Section>
      <p className="ph-money-foot">{none.all ? 'Prices come from the internet, and none have arrived yet.' : `Prices from ${pricesFrom(s.asOf)}.${none.count ? ` ${none.count} without a price ${none.count === 1 ? 'counts' : 'count'} at what you paid.` : ''}`}</p>
    </>
  );
}

/** A name nobody has looked up yet is the symbol itself ("AAPL:XNAS"). */
const nameOf = (h: Holding): string => (h.name && h.name !== h.symbol ? h.name : ticker(h.symbol));

function HoldingSheet({ h, asOf, currency, onClose }: { h: Holding; asOf: number; currency: string; onClose(): void }) {
  const known = h.price !== null && h.price !== undefined;
  const gain = num(h.gain.amount);
  return (
    <PhoneSheet open onClose={onClose} title={nameOf(h)}>
      <Figure
        label={nameOf(h) === ticker(h.symbol) ? 'Worth now' : ticker(h.symbol)}
        line={
          known && h.dayPct !== undefined ? (
            `${fmtPct(h.dayPct, 2, true)} ${moveLabel({ asOf })}`
          ) : known ? undefined : (
            'No price yet, so this is what you paid.'
          )
        }
      >
        <Exact value={num(h.value.amount)} currency={currency} />
      </Figure>
      <div className="ph-money-form">
        <Section>
          <Fact label="Shares" value={fmtQty(h.qty)} />
          {known ? <Fact label="Price" value={fmtPrice(h.price, currency)} /> : null}
          <Fact label="You paid" value={<Exact value={num(h.costBasis.amount)} currency={currency} />} />
          {known ? (
            <Fact
              label={gain < 0 ? 'Loss so far' : 'Gain so far'}
              value={
                <>
                  <Exact value={Math.abs(gain)} currency={currency} />, {fmtPct(Math.abs(h.gainPct))}
                </>
              }
            />
          ) : null}
          <Fact label="Part of the whole" value={fmtPct(h.weight)} />
        </Section>
      </div>
    </PhoneSheet>
  );
}
