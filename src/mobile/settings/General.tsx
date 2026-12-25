/** General: your name, the region (one choice for numbers, dates and times) and the currency. The rest is one press away. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/backend';
import type { VaultSettings } from '@/backend/types';
import { REGIONS, regionLabel, sample, timeZones, tzOffset, WEEKDAY } from '@/features/settings/regions';
import { SAME_ZONE, systemZone, useTimeZoneChoice, zoneName } from '@/features/settings/timezone';
import { currenciesWith, currencyName } from '@/lib/currencies';
import { fixMinus } from '@/lib/format';
import { registerFlush } from '@/stores/flush';
import { useSettings } from '@/stores/settings';
import { notify } from '@/stores/toasts';
import { MoreRow, openSheet, Row, Section, SelectField, TextField } from '../kit';
import { PickSheet, type Pick } from '../records/PickSheet';

const NAME_REST_MS = 600;

export default function General() {
  const vault = useSettings((s) => s.vault) as VaultSettings;
  const setVault = useSettings((s) => s.setVault);
  const [more, setMore] = useState(false);
  const [offer, setOffer] = useState<string | null>(null);
  const { follows, choose } = useTimeZoneChoice();
  const tags = useMemo(() => (REGIONS.includes(vault.locale) ? REGIONS : [vault.locale, ...REGIONS]), [vault.locale]);

  const region = async (tag: string) => {
    if (tag === vault.locale) return;
    try {
      const r = await api.settings.detectRegion({ locale: tag });
      await setVault({ locale: r.locale, weekStart: r.weekStart, clock: r.clock, dateFormat: r.dateFormat });
      const now = useSettings.getState().vault?.baseCurrency;
      setOffer(r.currency && now && r.currency !== now ? r.currency : null);
    } catch (e) {
      notify.fromError(e, 'Couldn’t change the region');
    }
  };
  const regions = () => tags.map((t) => ({ value: t, label: regionLabel(t, tags) })).sort((a, b) => a.label.localeCompare(b.label));
  const currencies = () => currenciesWith(vault.baseCurrency).map((c) => ({ value: c, label: currencyName(c), note: c }));
  const zones = () => [{ value: SAME_ZONE, label: 'Same as this iPhone', note: zoneName(systemZone()) }, ...timeZones(vault.timezone).map((z) => ({ value: z, label: z.replace(/_/g, ' '), note: tzOffset(z) }))];

  return (
    <>
      <Section>
        <Name saved={vault.profileName} onSave={(profileName) => void setVault({ profileName })} />
      </Section>
      <Section>
        <Row title="Region" meta={fixMinus(sample(vault.locale)).replace(/ · /g, ', ')} detail={regionLabel(vault.locale, tags)} chevron onPress={() => openSheet((close) => <Choose title="Region" items={regions()} value={vault.locale} find="Find a region" onPick={(v) => void region(v)} onClose={close} />)} />
        {offer && offer !== vault.baseCurrency ? (
          <Row
            title={`Use ${currencyName(offer)} too?`}
            trailing={
              <button
                type="button"
                className="ph-settings-key"
                onClick={() => {
                  void setVault({ baseCurrency: offer });
                  setOffer(null);
                }}
              >
                Use {offer}
              </button>
            }
          />
        ) : null}
        <Row title="Currency" detail={currencyName(vault.baseCurrency)} chevron onPress={() => openSheet((close) => <Choose title="Currency" items={currencies()} value={vault.baseCurrency} find="Find a currency" onPick={(v) => void setVault({ baseCurrency: v })} onClose={close} />)} />
      </Section>
      {more ? (
        <Section title="More options">
          <Row
            title="Time zone"
            detail={follows ? 'Same as this iPhone' : zoneName(vault.timezone)}
            chevron
            onPress={() => openSheet((close) => <Choose title="Time zone" items={zones()} value={follows ? SAME_ZONE : vault.timezone} find="Find a city" onPick={(v) => void choose(v)} onClose={close} />)}
          />
          <SelectField label="First day of the week" value={String(vault.weekStart)} onChange={(v) => void setVault({ weekStart: Number(v) as VaultSettings['weekStart'] })} options={[1, 0, 6].map((d) => ({ value: String(d), label: WEEKDAY[d] }))} />
          <SelectField
            label="Clock"
            value={String(vault.clock)}
            onChange={(v) => void setVault({ clock: Number(v) as VaultSettings['clock'] })}
            options={[
              { value: '12', label: '3:30 PM' },
              { value: '24', label: '15:30' },
            ]}
          />
          <SelectField
            label="Trash is kept for"
            value={String(vault.trashRetentionDays)}
            onChange={(v) => void setVault({ trashRetentionDays: Number(v) })}
            options={(KEEP.includes(vault.trashRetentionDays) ? KEEP : [...KEEP, vault.trashRetentionDays].sort((a, b) => a - b)).map((d) => ({ value: String(d), label: d === 365 ? '1 year' : `${d} days` }))}
          />
        </Section>
      ) : (
        <MoreRow onPress={() => setMore(true)}>More options</MoreRow>
      )}
    </>
  );
}
const KEEP = [7, 30, 90, 365];

/** Saves a moment after the last key, and when the screen or the app goes away. */
function Name({ saved, onSave }: { saved: string; onSave(v: string): void }) {
  const [name, setName] = useState(saved);
  const live = useRef({ name, saved, onSave });
  live.current = { name, saved, onSave };
  useEffect(() => {
    const save = () => {
      const { name: n, saved: s, onSave: go } = live.current;
      const v = n.trim().slice(0, 80);
      if (v !== s) go(v);
    };
    const t = setTimeout(save, NAME_REST_MS);
    const off = registerFlush(save);
    return () => {
      clearTimeout(t);
      off();
      // Leaving the screen: what was typed last is saved now.
      if (live.current.name === name) save();
    };
  }, [name]);
  return <TextField label="Your name" value={name} onChange={setName} placeholder="First name" autoCapitalize="words" autoComplete="given-name" />;
}

/** One of many, with a field to find it. */
function Choose({ title, items, value, find, onPick, onClose }: { title: string; items: Pick<string>[]; value: string; find: string; onPick(v: string): void; onClose(): void }) {
  const [q, setQ] = useState('');
  // The present one is first, so it is seen without scrolling.
  const [all] = useState(() => [...items.filter((i) => i.value === value), ...items.filter((i) => i.value !== value)]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? all.filter((i) => `${i.label} ${i.note ?? ''}`.toLowerCase().includes(needle)) : all;
  return <PickSheet title={title} items={shown.slice(0, 120)} value={[value]} onPick={onPick} search={{ value: q, onChange: setQ, placeholder: find }} empty="Nothing with that name" onClose={onClose} />;
}
