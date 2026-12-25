/**
 * The built-in list of shops and words a first import is sorted by (shared/merchants.ts), closed at the foot of Rules: look
 * one up, give it another category, or switch it off. Your own rules and earlier choices always come before it.
 */
import { useMemo, useState } from "react";
import { api } from "@/backend";
import type { Id } from "@/backend/types";
import { notify } from "@/stores/toasts";
import { SearchField } from "@/ui/SearchField";
import { Select } from "@/ui/Select";
import { useAsync } from "../shared/hooks";
import { categoryNames, merchantEditsKey, PLACES, readMerchantEdits, WORDS, type MerchantEdits, type MerchantEntry } from "../shared/merchants";
import { useLedgerCtx } from "../MoneyHQ/ledger";

const NS = "ui.money" as const;
const OFF = "__off";
const NONE = "__none";
const SHOWN = 60;

export default function KnownShops({ instanceId }: { instanceId: Id }) {
  const l = useLedgerCtx();
  const [q, setQ] = useState("");
  const saved = useAsync(async () => readMerchantEdits(await api.kv.get({ ns: NS, key: merchantEditsKey(instanceId) })), [instanceId]);
  const [mine, setMine] = useState<MerchantEdits | null>(null);
  const edits = mine ?? saved.data ?? {};
  const all = useMemo(() => [...PLACES, ...WORDS].map((e) => ({ e, label: e.name ?? `“${e.match[0]}”`, find: `${e.name ?? ""} ${e.match.join(" ")}`.toLowerCase() })), []);
  const needle = q.trim().toLowerCase();
  // Without a search: what you changed first, then the start of the list.
  const found = useMemo(() => (needle ? all.filter((x) => x.find.includes(needle)) : [...all].sort((a, b) => Number(b.e.match[0] in edits) - Number(a.e.match[0] in edits))), [all, needle, edits]);
  const usual = (e: MerchantEntry) => {
    for (const n of categoryNames(e)) {
      const c = l.categories.find((x) => x.name.toLowerCase() === n.toLowerCase());
      if (c) return c.name;
    }
    return null;
  };
  const change = (e: MerchantEntry, v: string) => {
    const before = edits;
    const key = e.match[0];
    const kept = Object.fromEntries(Object.entries(edits).filter(([k]) => k !== key));
    const next: MerchantEdits = v === OFF ? { ...kept, [key]: null } : v === usual(e) ? kept : { ...kept, [key]: v };
    setMine(next);
    api.kv.set({ ns: NS, key: merchantEditsKey(instanceId), value: Object.keys(next).length ? next : null }).catch((err) => {
      setMine(before);
      notify.fromError(err, "Couldn’t save that");
    });
  };
  const options = [{ value: OFF, label: "Don’t suggest" }, ...l.categories.map((c) => ({ value: c.name, label: c.name, group: c.group }))];
  return (
    <div className="flex flex-col gap-3">
      <p className="mo-none !py-0">New transactions no rule covers get a category from this list, to be confirmed in To review. It works offline.</p>
      <SearchField shortcut={null} value={q} onChange={(e) => setQ(e.target.value)} onClear={() => setQ("")} placeholder="Find a shop or a word" aria-label="Find a shop or a word" />
      <ul className="mo-list">
        {found.slice(0, SHOWN).map(({ e, label }) => {
          const own = edits[e.match[0]];
          const value = own === null ? OFF : (own ?? usual(e) ?? NONE);
          return (
            <li key={e.match[0]} className="mo-fact">
              <span className="mo-who truncate">{label}</span>
              <Select size="sm" searchable value={value} onValueChange={(v) => change(e, v)} options={value === NONE ? [{ value: NONE, label: "No category for it" }, ...options] : options} aria-label={`Category for ${label}`} className="w-[200px]" />
            </li>
          );
        })}
      </ul>
      {found.length > SHOWN ? <p className="mo-none !py-0">{(found.length - SHOWN).toLocaleString()} more: search to find them.</p> : null}
      {!found.length ? <p className="mo-none !py-0">Not on the list. Add a rule for it above.</p> : null}
    </div>
  );
}
