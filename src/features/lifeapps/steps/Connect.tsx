/**
 * connect (§16): Google Calendar (Tasks) or market data sources (Investments), with honest copy about what leaves the
 * device. Never a dead end: without a Google client the connect dialog explains it in two sentences, offline mode can
 * be turned off from there, and "Not now" always moves on (Calendar can be connected later in Settings, Connections).
 *
 * Steps come in two shapes: options (`{ provider }`, the browser mock's manifests) or none with a boolean default
 * (`{ connect: false, calendars: [] }`, Rust's Tasks manifest). Both render the same two choices. The market data
 * choices are named here too, in the words Settings, Connections uses, whatever a manifest calls them (Rust's said
 * "Keyless (default)" / "Use my provider keys" with no description; EE-N06).
 */
import { CalendarCheck, KeyRound, ShieldCheck, WifiOff } from "lucide-react";
import { useEffect, useState } from "react";
import type { GoogleAccount, Step } from "@/backend/types";
import { Button } from "@/ui/Button";
import { ChoiceCard } from "@/ui/ChoiceCard";
import { Dialog } from "@/ui/Dialog";
import { GoogleSetupSheet } from "@/features/integrations/GoogleSetupSheet";
import { hasScope } from "@/features/integrations/links";
import { ProvidersPanel } from "@/features/integrations/ProvidersPanel";
import { primaryAccount, useGoogleStatus, useOfflineMode } from "@/features/integrations/useGoogle";
import { iconByName } from "../identity";
import { choiceOf, isObj, withChoice, type StepProps } from "./types";

/** A Google Calendar step (by id, by its `google` option or by Rust's `{ connect }` default). */
function isCalendarStep(step: Step): boolean {
  return step.id === "calendar" || !!step.options?.some((o) => o.value === "google") || (isObj(step.default) && typeof step.default.connect === "boolean");
}

/** Plain names for the market data choices (by value), shared by the mock's and Rust's manifests. */
const MARKET_CHOICES: Record<string, { label: string; description: string }> = {
  keyless: { label: "Free prices, no key needed", description: "Stock and fund prices from the end of each trading day, and crypto prices. Nothing to set up." },
  keys: { label: "Add my own keys", description: "A free Finnhub or Tiingo key gives live stock prices, symbol search and dividends." },
};

/** The step's choices: its own options, or Connect / Not now for a boolean `connect` step. */
function choicesOf(step: Step): { value: string; label: string; description?: string; icon?: string }[] {
  if (step.options?.length) return step.options.map((o) => (MARKET_CHOICES[o.value] ? { ...o, ...MARKET_CHOICES[o.value] } : o));
  if (isCalendarStep(step)) {
    return [
      { value: "google", label: "Show my Google Calendar", description: "Events show on Today and in Calendar. Read-only, saved on this device." },
      { value: "none", label: "Not now", description: "You can connect it later in Settings, Connections." },
    ];
  }
  return [];
}

export function Connect({ step, value, onChange }: StepProps) {
  const boolStep = !step.options?.length && isObj(step.default) && typeof step.default.connect === "boolean";
  const current = boolStep ? ((isObj(value) ? value.connect : (step.default as { connect?: unknown }).connect) === true ? "google" : "none") : (choiceOf(step, value) ?? choiceOf(step, step.default));
  const pick = (choice: string) => {
    if (!boolStep) return onChange(withChoice(step, value, choice));
    const base = isObj(value) ? value : (step.default as Record<string, unknown>);
    onChange({ ...base, connect: choice === "google" });
  };
  const calendar = isCalendarStep(step);
  const [googleOpen, setGoogleOpen] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const { status, refresh } = useGoogleStatus(calendar && current === "google");
  const { offline } = useOfflineMode();
  const [account, setAccount] = useState<GoogleAccount | null>(null);
  useEffect(() => {
    const a = primaryAccount(status);
    setAccount(a && a.status === "ok" && hasScope(a, "calendar") ? a : null);
  }, [status]);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-2" role="radiogroup" aria-label={step.title}>
        {choicesOf(step).map((o) => (
          <ChoiceCard key={o.value} className="la-choice la-choice-row" selected={current === o.value} onSelect={() => pick(o.value)} title={o.label} description={o.description} icon={iconByName(o.icon)} />
        ))}
      </div>
      {calendar && current === "google" ? (
        <div className="la-connect well" data-static="" data-google-step={account ? "connected" : "connect"}>
          {account ? (
            <>
              <CalendarCheck size={16} className="text-gain-text" aria-hidden />
              <span className="flex-1 text-body-sm">
                Connected as <strong>{account.email}</strong>. Your calendars sync in the background.
              </span>
            </>
          ) : offline ? (
            <>
              <WifiOff size={16} className="text-tertiary" aria-hidden />
              <span className="flex-1 text-body-sm text-secondary">Offline mode is on. Connect now from the next screen, or later in Settings, Connections.</span>
              <Button size="sm" variant="secondary" onClick={() => setGoogleOpen(true)}>
                Connect Google
              </Button>
            </>
          ) : (
            <>
              <span className="flex-1 text-body-sm text-secondary">{status?.clientConfigured ? "Google opens in your browser to ask for access to your calendars." : "You connect with your own Google Cloud client. The next screen explains it in two sentences."}</span>
              <Button size="sm" variant="secondary" onClick={() => setGoogleOpen(true)}>
                Connect Google
              </Button>
            </>
          )}
        </div>
      ) : null}
      {current === "keys" ? (
        <div className="la-connect well" data-static="">
          <KeyRound size={16} className="text-tertiary" aria-hidden />
          <span className="flex-1 text-body-sm text-secondary">Keys are stored encrypted and only sent to their source.</span>
          <Button size="sm" variant="secondary" onClick={() => setKeysOpen(true)}>
            Add keys
          </Button>
        </div>
      ) : null}
      <p className="flex items-start gap-2 text-caption text-tertiary">
        <ShieldCheck size={14} className="mt-px flex-none" aria-hidden />
        {step.help ?? "Nothing is sent anywhere until you connect."}
      </p>
      <GoogleSetupSheet
        open={googleOpen}
        onOpenChange={(o) => {
          setGoogleOpen(o);
          if (!o) void refresh();
        }}
        feature="calendar"
      />
      <Dialog open={keysOpen} onOpenChange={setKeysOpen} title="Market data sources" description="Free sources work without a key. A free key adds live stock prices." size="lg">
        <ProvidersPanel compact />
      </Dialog>
    </div>
  );
}
