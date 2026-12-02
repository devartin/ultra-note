/**
 * Market data sources (SPEC §17.2, 1.0 brief §2.4; EE-N06, EE-29). One row per source in plain words: what it gives,
 * on or off, and for Finnhub and Tiingo a free key. Saving a key checks it with one real request first: a key the
 * provider refuses is not saved and the field says why; when the provider can't be reached the key is saved and the
 * row says it will be checked later. "Check" runs one request and answers in plain words. Fallback order, rate limits
 * and health dots stay out of sight: the defaults are right for almost everyone.
 *
 * Settings, Connections (More options) and the Investments setup step both render this.
 */
import { CheckCircle2, ExternalLink, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, hasCode } from "@/backend";
import type { ProviderInfo, ProviderTestResult } from "@/backend/types";
import { cn } from "@/lib/cn";
import { notify } from "@/stores/toasts";
import { Button } from "@/ui/Button";
import { SecretField } from "@/ui/SecretField";
import { Skeleton } from "@/ui/Skeleton";
import { Switch } from "@/ui/Switch";
import { keyStorageNote, useKeyStorage } from "./keyStorage";
import { openExternal } from "./useGoogle";
import "./integrations.css";

/** What each source gives, in a few plain words. */
const ABOUT: Record<string, string> = {
  frankfurter: "Exchange rates from the European Central Bank.",
  stooq: "End-of-day prices for stocks and funds.",
  coingecko: "Crypto prices.",
  finnhub: "Live stock prices and symbol search.",
  tiingo: "Price history and dividends for stocks and funds.",
  yahoo: "Prices from an unofficial community source.",
};

/** Where to get a free key. */
const SIGNUP: Record<string, string> = {
  finnhub: "https://finnhub.io/register",
  tiingo: "https://www.tiingo.com/account/api/token",
};

export const PROVIDER_DISCLOSURE = "Sources see which symbols you look up and your IP address. Ultranote never sends quantities, cost basis, account names or balances.";

/** One line under a row after a check or a save. */
type Note = { tone: "ok" | "warn" | "bad"; text: string } | null;

function noteFor(name: string, t: ProviderTestResult, saved: boolean): Note {
  if (t.ok)
    return {
      tone: "ok",
      text: saved ? `Key works. ${name} is on.` : `${name} answered in ${t.latencyMs} ms.`,
    };
  if (saved)
    return {
      tone: "warn",
      text: `Key saved, but not checked yet. ${t.error ?? ""}`.trim(),
    };
  return {
    tone: t.code === "AUTH_REQUIRED" ? "bad" : "warn",
    text: t.error ?? `${name} didn’t answer.`,
  };
}

function ProviderRow({ p, onChange }: { p: ProviderInfo; onChange: (p: ProviderInfo) => void }) {
  const [key, setKey] = useState("");
  const [keyError, setKeyError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<null | "save" | "check" | "toggle" | "remove">(null);
  const [note, setNote] = useState<Note>(null);
  const needsKeyForm = p.needsKey && (!p.configured || editing);
  const storage = keyStorageNote(useKeyStorage());

  const saveKey = async () => {
    setBusy("save");
    setKeyError(null);
    setNote(null);
    try {
      const r = await api.market.providerConfigure({
        id: p.id,
        enabled: true,
        apiKey: key.trim(),
      });
      const { keyCheck, ...info } = r;
      onChange(info);
      setKey("");
      setEditing(false);
      if (keyCheck) setNote(noteFor(p.name, keyCheck, true));
    } catch (e) {
      if (hasCode(e, "INVALID")) setKeyError(errorMessage(e));
      else
        setNote({
          tone: "bad",
          text: errorMessage(e) || `Couldn’t save the ${p.name} key.`,
        });
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (on: boolean) => {
    setBusy("toggle");
    try {
      onChange(await api.market.providerConfigure({ id: p.id, enabled: on }));
      setNote(null);
    } catch (e) {
      notify.fromError(e, `Couldn’t change ${p.name}`);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy("remove");
    try {
      onChange(
        await api.market.providerConfigure({
          id: p.id,
          enabled: p.enabled,
          apiKey: null,
        }),
      );
      setNote(null);
    } catch (e) {
      notify.fromError(e, `Couldn’t remove the ${p.name} key`);
    } finally {
      setBusy(null);
    }
  };

  const check = async () => {
    setBusy("check");
    setNote(null);
    try {
      setNote(noteFor(p.name, await api.market.providerTest({ id: p.id }), false));
    } catch (e) {
      setNote({
        tone: "bad",
        text: errorMessage(e) || `${p.name} didn’t answer.`,
      });
    } finally {
      setBusy(null);
    }
  };

  return (
    <li className="ig-prov" data-provider={p.id}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-body font-medium text-primary">{p.name}</div>
          <div className="text-caption text-tertiary">
            {ABOUT[p.id] ?? p.caps.join(", ")}
            {p.needsKey && !p.configured ? " Needs a free key." : null}
          </div>
        </div>
        {!needsKeyForm ? <Switch checked={p.enabled} disabled={!!busy} onCheckedChange={(on) => void toggle(on)} aria-label={`Use ${p.name}`} /> : null}
      </div>
      {needsKeyForm ? (
        <div className="mt-3 flex flex-col gap-2">
          <div className="flex items-start gap-2">
            <SecretField
              size="sm"
              placeholder={`${p.name} key`}
              value={key}
              onChange={(e) => {
                setKey(e.currentTarget.value);
                setKeyError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && key.trim()) void saveKey();
              }}
              error={keyError ?? undefined}
              // Always set, so the field keeps its wrapper when the error clears and focus stays in it.
              helper={`${storage ? `${storage} ` : ""}Only ever sent to ${p.name}.`}
              fieldClassName="flex-1"
              wrapperClassName="flex-1"
              aria-label={`${p.name} key`}
            />
            <Button size="sm" variant="primary" disabled={!key.trim() || !!busy} loading={busy === "save"} onClick={() => void saveKey()}>
              Save key
            </Button>
            {editing ? (
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            ) : null}
          </div>
          {busy === "save" ? <p className="text-caption text-tertiary">Checking the key with {p.name}</p> : null}
          {SIGNUP[p.id] ? (
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              <button type="button" className="ig-link" onClick={() => openExternal(SIGNUP[p.id])}>
                Get a free key <ExternalLink size={11} aria-hidden />
              </button>
              <button type="button" className="ig-link" onClick={() => openExternal(p.termsUrl)}>
                Terms of use <ExternalLink size={11} aria-hidden />
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          {p.needsKey ? (
            <span className="inline-flex items-center gap-1 text-caption text-secondary">
              <ShieldCheck size={12} aria-hidden /> Key saved
            </span>
          ) : null}
          <button type="button" className="ig-link" disabled={!!busy} onClick={() => void check()}>
            {busy === "check" ? `Checking ${p.name}` : "Check"}
          </button>
          {p.needsKey ? (
            <>
              <button type="button" className="ig-link" disabled={!!busy} onClick={() => setEditing(true)}>
                Replace key
              </button>
              <button type="button" className="ig-link" disabled={!!busy} onClick={() => void remove()}>
                Remove key
              </button>
            </>
          ) : null}
        </div>
      )}
      {note ? (
        <p className={cn("ig-note", `is-${note.tone}`)} role="status">
          {note.tone === "ok" ? <CheckCircle2 size={12} aria-hidden /> : null}
          {note.text}
        </p>
      ) : null}
    </li>
  );
}

/** `onChange` runs after a source is turned on or off or a key is saved or removed (Settings refreshes its summary). */
export function ProvidersPanel({ compact, onChange }: { compact?: boolean; onChange?: () => void }) {
  const [list, setList] = useState<ProviderInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.market
      .providers()
      .then((l) => {
        setList(l);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e) || "Couldn’t load the market data sources."));
  }, []);
  useEffect(() => load(), [load]);

  return (
    <div className="flex flex-col gap-3" data-providers="">
      {!compact ? <p className="text-body-sm text-secondary">Free sources work without a key. A free Finnhub or Tiingo key adds live stock prices, search and dividends.</p> : null}
      {error ? <p className="text-body-sm text-loss-text">{error}</p> : null}
      {!list && !error ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} height={56} radius={10} />
          ))}
        </div>
      ) : null}
      {list ? (
        <ul className="ig-provs">
          {list.map((p) => (
            <ProviderRow
              key={p.id}
              p={p}
              onChange={(np) => {
                setList((l) => l?.map((x) => (x.id === np.id ? np : x)) ?? l);
                onChange?.();
              }}
            />
          ))}
        </ul>
      ) : null}
      <p className="flex items-start gap-2 text-caption text-tertiary">
        <ShieldCheck size={14} className="mt-px flex-none" aria-hidden />
        {PROVIDER_DISCLOSURE}
      </p>
    </div>
  );
}

export default ProvidersPanel;
