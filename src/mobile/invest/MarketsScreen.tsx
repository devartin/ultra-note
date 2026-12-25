/**
 * Markets: the names you follow, their price and today's change. The list's name under the title opens the others;
 * "Overview" holds the indexes and currencies. Press a name for its day. Charts and alerts are on the Mac.
 */
import { Ellipsis, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { SymbolKey } from '@/backend/types';
import { fmtPct } from '@/features/finance/shared/format';
import { commonName, DEFAULT_STRIP, ticker, useMarketAvailability, useSymbolInfo, useWatchlists, useWatchlistsLoaded } from '@/features/markets/data';
import { quotePrice } from '@/features/markets/QuoteTile';
import { moveLabel, pricesFrom } from '@/features/markets/session';
import { useMarket } from '@/stores/market';
import { useSettings } from '@/stores/settings';
import { useWorkspace } from '@/stores/workspace';
import { actionSheet, Empty, Fact, openSheet, PhoneSheet, Row, RowsLoading, Screen, Section } from '../kit';
import { Figure } from '../money/parts';
import { phoneKv } from '../nav/bridge';
import { useScreen } from '../nav/screenContext';
import { usePhoneNav } from '../nav/store';
import { PickSheet } from '../records/PickSheet';

const OVERVIEW = 'overview';
/** Prices older than this are asked for again when the screen comes back to the front. */
const OLD_MS = 60_000;
let last: string | null = null;

const openSymbol = (symbol: SymbolKey) => openSheet((close) => <SymbolSheet symbol={symbol} onClose={close} />);

export default function MarketsScreen({ symbol }: { symbol?: string }) {
  const { active } = useScreen();
  const lists = useWatchlistsLoaded();
  const loaded = useWatchlists((s) => s.loaded);
  const portfolio = useWorkspace((s) => s.lifeapps.find((a) => a.appId === 'portfolio' && !a.detached)?.id);
  const [chosen, setChosen] = useState(last);
  useEffect(() => {
    if (chosen) return;
    let live = true;
    phoneKv.get('markets').then((v) => live && typeof v === 'string' && setChosen((c) => c ?? v), () => undefined);
    return () => {
      live = false;
    };
  }, [chosen]);
  // A link to one symbol opens its day over the list.
  useEffect(() => {
    if (symbol) openSymbol(symbol);
  }, [symbol]);

  const list = lists.find((l) => l.id === chosen) ?? (chosen === OVERVIEW ? undefined : lists.find((l) => l.symbols.length));
  const symbols = useMemo<SymbolKey[]>(() => (list ? list.symbols.map((s) => s.key) : DEFAULT_STRIP), [list]);
  const offline = useSettings((s) => s.vault?.offline ?? false);
  const net = useMarketAvailability(symbols, offline);
  const quotes = useMarket((s) => s.quotes);
  const oldest = Math.min(...symbols.map((k) => quotes[k]?.asOf ?? Infinity));
  // Asked when the screen is in front, never on a timer behind another one.
  useEffect(() => {
    if (!active || !symbols.length) return;
    const ask = () => document.visibilityState !== 'hidden' && void useMarket.getState().fetch(symbols);
    const t = setInterval(ask, OLD_MS);
    ask();
    return () => clearInterval(t);
  }, [active, symbols]);

  const show = (id: string) => {
    last = id;
    void phoneKv.set('markets', id).catch(() => undefined);
    setChosen(id);
  };
  const names = [{ value: OVERVIEW, label: 'Overview' }, ...lists.map((l) => ({ value: l.id, label: l.name }))];
  const name = list?.name ?? 'Overview';
  const none = net.status === 'offline' || net.status === 'unavailable';

  return (
    <Screen
      title="Markets"
      large
      subtitle={
        <button type="button" className="ph-rec-view" aria-label={`Showing ${name}. Show another list`} onClick={() => openSheet((close) => <PickSheet title="Show" items={names} value={[list?.id ?? OVERVIEW]} onPick={show} onClose={close} />)}>
          {name}
          <svg width={10} height={6} viewBox="0 0 10 6" fill="none" aria-hidden>
            <path d="M1 1l4 4 4-4" />
          </svg>
        </button>
      }
      actions={[
        {
          icon: Ellipsis,
          label: 'More',
          onPress: () =>
            actionSheet({
              actions: portfolio ? [{ label: 'Investments', icon: TrendingUp, onPress: () => usePhoneNav.getState().open({ t: 'app', instanceId: portfolio }) }] : [],
              note: 'On your Mac: charts, alerts, your lists',
              cancelLabel: 'Close',
            }),
        },
      ]}
      busy={!loaded}
    >
      {!loaded ? (
        <RowsLoading />
      ) : !symbols.length ? (
        <Empty title={`${name} is empty`} body="Names are added to a list on your Mac, in Markets." />
      ) : none ? (
        <Empty
          title="No prices right now"
          body={net.status === 'offline' ? 'Work offline is on in Settings, Privacy, so Ultranote asks nobody for prices.' : 'Prices come from the internet, and nobody answered.'}
          action={net.status === 'offline' ? { label: 'Open settings', onPress: () => usePhoneNav.getState().open({ t: 'settings', section: 'security' }) } : { label: 'Try again', onPress: net.retry }}
        />
      ) : (
        <>
          <Section>
            {symbols.map((k) => (
              <SymbolRow key={k} symbol={k} />
            ))}
          </Section>
          <p className="ph-money-foot">{Number.isFinite(oldest) ? `Prices from ${pricesFrom(oldest)}.` : 'Asking for prices.'}</p>
        </>
      )}
    </Screen>
  );
}

function useName(symbol: SymbolKey): { name: string; sign?: string } {
  const info = useSymbolInfo(symbol);
  const common = commonName(symbol);
  const sign = ticker(symbol);
  // The indexes go by what people call them; a company by its name, with its sign under it.
  if (common !== sign) return { name: common };
  return info?.name && info.name !== sign ? { name: info.name, sign } : { name: sign };
}

function SymbolRow({ symbol }: { symbol: SymbolKey }) {
  const { name, sign } = useName(symbol);
  const q = useMarket((s) => s.quotes[symbol]);
  const missing = useMarket((s) => !!s.missing[symbol]);
  return (
    <Row
      title={name}
      label={q ? `${name}, ${quotePrice(symbol, q.price, q.currency)}, ${fmtPct(q.changePct, 2, true)}` : name}
      meta={sign ?? (symbol.endsWith(':FX') ? 'Currency' : symbol.endsWith(':CRYPTO') ? 'Coin' : 'Index')}
      detail={
        <span className="ph-invest-quote">
          <span>{q ? quotePrice(symbol, q.price, q.currency) : missing ? 'No price' : ''}</span>
          <span>{q ? fmtPct(q.changePct, 2, true) : ''}</span>
        </span>
      }
      onPress={() => openSymbol(symbol)}
    />
  );
}

function SymbolSheet({ symbol, onClose }: { symbol: SymbolKey; onClose(): void }) {
  const { name, sign } = useName(symbol);
  const q = useMarket((s) => s.quotes[symbol]);
  const missing = useMarket((s) => !!s.missing[symbol]);
  useEffect(() => void useMarket.getState().fetch([symbol]), [symbol]);
  const at = (v: number | undefined) => (v === undefined || v === null ? null : quotePrice(symbol, v, q?.currency));
  const low = at(q?.low);
  const high = at(q?.high);
  return (
    <PhoneSheet open onClose={onClose} title={name}>
      <Figure label={sign ?? 'Price'} line={q ? `${fmtPct(q.changePct, 2, true)} ${moveLabel(q)}` : missing ? 'Nobody answered with a price. Try again later.' : 'Asking for the price'}>
        {q ? quotePrice(symbol, q.price, q.currency) : ' '}
      </Figure>
      {q ? (
        <div className="ph-money-form">
          <Section>
            {low && high ? <Fact label="Low and high" value={`${low} to ${high}`} /> : null}
            {at(q.open) ? <Fact label="Opened at" value={at(q.open)} /> : null}
            {at(q.prevClose) ? <Fact label="Close before" value={at(q.prevClose)} /> : null}
          </Section>
        </div>
      ) : null}
      <p className="ph-money-foot">{q ? `Price from ${pricesFrom(q.asOf)}. ` : ''}Charts and alerts are on your Mac.</p>
    </PhoneSheet>
  );
}
