/**
 * General (1.0 brief §2.4): your name, region (one choice that sets number, date and time formats), currency and start
 * page. More options: what the computer or the region already answered (time zone, first day of the week, date format,
 * clock), for people who want it different.
 *
 * Your name saves as you type (after a short pause), on Enter or Tab, and when Settings closes: Esc unmounts the
 * field without a blur. A new region that usually uses another currency offers it inline, under the Region row
 * (a toast would sit over the dialog).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { navigate } from "@/app/router";
import { api } from "@/backend";
import type { VaultSettings } from "@/backend/types";
import { openWizard } from "@/features/lifeapps/wizardStore";
import { currenciesWith, currencyName } from "@/lib/currencies";
import { fixMinus } from "@/lib/format";
import { useSettings } from "@/stores/settings";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Input } from "@/ui/Input";
import { Segmented } from "@/ui/Segmented";
import { Select, type SelectOption } from "@/ui/Select";
import { closeSettings } from "../close";
import { SAME_ZONE, systemZone, useTimeZoneChoice, zoneName } from "../timezone";
import { moneyAnswersIn, moneyInAnotherCurrency, type MoneyCurrency } from "../moneyCurrency";
import { Block, Group, MoreOptions, Row, SectionHeader } from "../parts";
import { REGIONS, regionLabel, sample, timeZones, tzOffset, WEEKDAY } from "../regions";

const pad = (n: number) => String(n).padStart(2, "0");

export function GeneralSection() {
  const vault = useSettings((s) => s.vault) as VaultSettings;
  const setVault = useSettings((s) => s.setVault);
  const favorites = useWorkspace((s) => s.workspace?.favorites ?? []);
  const byId = useTree((s) => s.byId);
  const [name, setName] = useState(vault.profileName);
  const latestName = useRef(name);
  latestName.current = name;
  /** The currency the region just chosen usually uses, offered under the Region row. */
  const [offer, setOffer] = useState<{ currency: string; region: string } | null>(null);

  /** Money, when it is in another currency than the one chosen here. */
  const apps = useWorkspace((s) => s.lifeapps);
  const hasInvestments = apps.some((a) => a.appId === "portfolio" && !a.detached);
  const [money, setMoney] = useState<MoneyCurrency | null>(null);
  useEffect(() => {
    let live = true;
    void moneyInAnotherCurrency(apps, vault.baseCurrency).then((m) => live && setMoney(m));
    return () => {
      live = false;
    };
  }, [apps, vault.baseCurrency]);
  const moveMoney = async (m: MoneyCurrency) => {
    const answers = await moneyAnswersIn(m.instanceId, vault.baseCurrency, vault.locale);
    closeSettings();
    navigate({ t: "app", instanceId: m.instanceId });
    openWizard("money-hq", { tuneup: m.instanceId, answers });
  };

  // The region and time-zone lists format a sample for every entry (about 500 Intl formatters, 70–150 ms on desktop):
  // they are built when their list opens, so Settings renders at once (MOT-13); the trigger needs only the current one.
  const regionTags = useMemo(() => (REGIONS.includes(vault.locale) ? REGIONS : [vault.locale, ...REGIONS]), [vault.locale]);
  const regionCurrent = useMemo<SelectOption[]>(() => [{ value: vault.locale, label: regionLabel(vault.locale, regionTags) }], [vault.locale, regionTags]);
  const regionOptions = useCallback(
    (): SelectOption[] => regionTags.map((t) => ({ value: t, label: regionLabel(t, regionTags), description: sample(t) })).sort((a, b) => a.label.localeCompare(b.label)),
    [regionTags],
  );
  const currencyOptions = useMemo<SelectOption[]>(() => {
    return currenciesWith(vault.baseCurrency).map((c) => ({ value: c, label: `${c} · ${currencyName(c)}` }));
  }, [vault.baseCurrency]);
  const { follows, choose: chooseZone } = useTimeZoneChoice();
  const zone = follows ? SAME_ZONE : vault.timezone;
  const same = useMemo<SelectOption>(() => ({ value: SAME_ZONE, label: "Same as this computer", description: zoneName(systemZone()) }), []);
  const tzCurrent = useMemo<SelectOption[]>(() => [same, ...(zone === SAME_ZONE ? [] : [{ value: zone, label: zone.replace(/_/g, " ") }])], [same, zone]);
  const tzOptions = useCallback((): SelectOption[] => [same, ...timeZones(vault.timezone).map((tz) => ({ value: tz, label: tz.replace(/_/g, " "), description: tzOffset(tz) }))], [same, vault.timezone]);
  const startOptions = useMemo<SelectOption[]>(() => {
    const opts: SelectOption[] = [
      { value: "home", label: "Home" },
      { value: "last", label: "Where I left off" },
    ];
    for (const id of favorites) {
      const p = byId.get(id);
      if (p && !p.deletedAt) opts.push({ value: id, label: p.title || "Untitled", group: "Favorites" });
    }
    if (!opts.some((o) => o.value === vault.startPage)) opts.push({ value: vault.startPage, label: "A page that is no longer a favorite" });
    return opts;
  }, [favorites, byId, vault.startPage]);

  const now = new Date();
  const dateOptions: SelectOption<VaultSettings["dateFormat"]>[] = [
    { value: "full", label: now.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), description: "Written out" },
    { value: "dmy", label: `${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}`, description: "Day / month / year" },
    { value: "mdy", label: `${pad(now.getMonth() + 1)}/${pad(now.getDate())}/${now.getFullYear()}`, description: "Month / day / year" },
    { value: "ymd", label: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`, description: "Year-month-day" },
  ];
  const h = now.getHours();
  const mm = pad(now.getMinutes());

  const commitName = (value: string = latestName.current) => {
    const v = value.trim().slice(0, 80);
    const st = useSettings.getState();
    if (st.vault && v !== st.vault.profileName) void st.setVault({ profileName: v });
  };
  // Typing saves after a pause; leaving Settings (Esc, the close button, a click outside) saves what is left.
  useEffect(() => {
    const t = window.setTimeout(() => commitName(name), 600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name]);
  useEffect(() => () => commitName(), []);

  /** One choice sets number, date and time formats; Rust derives week start, clock and date format for the region. */
  const chooseRegion = async (tag: string) => {
    if (tag === vault.locale) return;
    try {
      const r = await api.settings.detectRegion({ locale: tag });
      await setVault({ locale: r.locale, weekStart: r.weekStart, clock: r.clock, dateFormat: r.dateFormat });
      const cur = useSettings.getState().vault?.baseCurrency;
      setOffer(r.currency && cur && r.currency !== cur ? { currency: r.currency, region: regionLabel(r.locale, REGIONS) } : null);
    } catch (e) {
      notify.fromError(e, "Couldn’t change the region");
    }
  };

  return (
    <div>
      <SectionHeader title="General" />

      <Group>
        <Row id="profile-name" label="Your name" htmlFor="st-name">
          <Input id="st-name" value={name} onChange={(e) => setName(e.currentTarget.value)} onBlur={() => commitName()} onKeyDown={(e) => e.key === "Enter" && (e.currentTarget as HTMLInputElement).blur()} placeholder="Your name" maxLength={80} wrapperClassName="st-control" />
        </Row>
        <Row id="locale" label="Region" description={`${fixMinus(sample(vault.locale))} · week starts ${WEEKDAY[vault.weekStart] ?? "Monday"}`}>
          <Select value={vault.locale} onValueChange={(v) => void chooseRegion(v)} options={regionCurrent} loadOptions={regionOptions} searchable className="st-control" listWidth={340} aria-label="Region" />
        </Row>
        {offer && offer.currency !== vault.baseCurrency ? (
          <Block id="currency-offer" className="st-offer">
            <p className="st-offer-text" role="status">
              Amounts in {offer.region} are usually in {offer.currency}. Yours are in {vault.baseCurrency}.
            </p>
            <div className="st-offer-actions">
              <Button size="sm" variant="ghost" onClick={() => setOffer(null)}>
                Keep {vault.baseCurrency}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const currency = offer.currency;
                  setOffer(null);
                  void setVault({ baseCurrency: currency });
                }}
              >
                Use {offer.currency}
              </Button>
            </div>
          </Block>
        ) : null}
        <Row id="currency" label="Currency" description={money ? `For new apps and Investments. Money is in ${money.currency}.` : "For new apps and Investments. Money keeps its own."}>
          <Select value={vault.baseCurrency} onValueChange={(v) => void setVault({ baseCurrency: v })} options={currencyOptions} searchable className="st-control" listWidth={300} aria-label="Currency" />
        </Row>
        {money ? (
          <Block id="money-currency" className="st-offer">
            <p className="st-offer-text" role="status">
              Change Money to {vault.baseCurrency} too? Its amounts keep their numbers; nothing is converted.
              {hasInvestments ? " Until then Investments isn’t counted in Money’s net worth." : ""}
            </p>
            <div className="st-offer-actions">
              <Button size="sm" variant="secondary" onClick={() => void moveMoney(money)}>
                Review the change…
              </Button>
            </div>
          </Block>
        ) : null}
        <Row id="start-page" label="Start page">
          <Select value={vault.startPage} onValueChange={(v) => void setVault({ startPage: v })} options={startOptions} className="st-control" aria-label="Start page" />
        </Row>
      </Group>

      <MoreOptions section="general" hint="time zone, first day of the week, date format, clock">
        <Group>
          <Row id="timezone" label="Time zone" description={`${now.toLocaleTimeString("en-US", { timeZone: vault.timezone, hour: "numeric", minute: "2-digit", hourCycle: vault.clock === 24 ? "h23" : "h12" })} there now. “Today” follows it.`}>
            <Select value={zone} onValueChange={(v) => void chooseZone(v)} options={tzCurrent} loadOptions={tzOptions} searchable className="st-control" listWidth={320} aria-label="Time zone" />
          </Row>
          <Row id="week-start" label="First day of the week">
            <Segmented
              value={String(vault.weekStart) as "0" | "1" | "6"}
              onValueChange={(v) => void setVault({ weekStart: Number(v) as 0 | 1 | 6 })}
              options={[
                { value: "1", label: "Monday" },
                { value: "0", label: "Sunday" },
                { value: "6", label: "Saturday" },
              ]}
              aria-label="First day of the week"
            />
          </Row>
          <Row id="date-format" label="Date format" description="Your region sets this.">
            <Select value={vault.dateFormat} onValueChange={(v) => void setVault({ dateFormat: v })} options={dateOptions} className="st-control" aria-label="Date format" />
          </Row>
          <Row id="clock" label="Clock">
            <Segmented
              value={String(vault.clock) as "12" | "24"}
              onValueChange={(v) => void setVault({ clock: Number(v) as 12 | 24 })}
              options={[
                { value: "12", label: `${((h + 11) % 12) + 1}:${mm} ${h < 12 ? "AM" : "PM"}` },
                { value: "24", label: `${pad(h)}:${mm}` },
              ]}
              aria-label="Clock"
            />
          </Row>
        </Group>
      </MoreOptions>
    </div>
  );
}
