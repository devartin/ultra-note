/**
 * choice_cards (§16): one row an option (up to 6), a searchable compact list beyond that. Up and Down move the choice. Object-valued steps keep extra
 * fields (e.g. debt "extra per month", currency "month starts on day") under the cards.
 */
import { Check, Search } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/cn";
import { currenciesWith, currencyName } from "@/lib/currencies";
import { formatCurrency } from "@/lib/format";
import { useSettings } from "@/stores/settings";
import { Slider } from "@/ui/Slider";
import { spring } from "@/ui/motion/tokens";
import { iconByName } from "../identity";
import { FieldInput } from "./fields";
import { ListBuilder } from "./ListBuilder";
import { choiceKey, choiceOf, isObj, orderFields, recommendedChoice, withChoice, type StepProps } from "./types";

/** Extra fields that only apply to some choices (an even split only when splitting, an age only for age-based targets). */
const EXTRA_WHEN: Record<string, (choice: string | null) => boolean> = {
  splitPct: (c) => c === "partner_split",
  age: (c) => c === "age_based",
  custom: (c) => c === "custom",
  calendar: (c) => c === "calendar" || c === "hybrid",
  bandAbs: (c) => c === "threshold" || c === "hybrid",
  bandRel: (c) => c === "threshold" || c === "hybrid",
};
/** Types for extra fields the manifests leave untyped. */
const EXTRA_TYPE: Record<string, string> = { calendar: "enum(quarterly,semiannual,annual)" };

export function ChoiceCards({ step, value, onChange, recommendation, currency, manifest }: StepProps) {
  // Money can be kept in any currency Settings offers, the workspace's own first; the manifest lists only the common ones.
  const own = useSettings((s) => s.vault?.baseCurrency);
  const options = useMemo(() => {
    const listed = step.options ?? [];
    if (manifest.id !== "money-hq" || step.id !== "currency") return listed;
    const all = [...listed, ...currenciesWith(own).filter((c) => !listed.some((o) => o.value === c)).map((c) => ({ value: c, label: currencyName(c), description: c }))];
    return [...all.filter((o) => o.value === own), ...all.filter((o) => o.value !== own)];
  }, [step, manifest.id, own]);
  const current = choiceOf(step, value);
  const rec = recommendedChoice(step, recommendation);
  const [q, setQ] = useState("");
  const many = options.length > 6;
  const shown = useMemo(() => (q ? options.filter((o) => `${o.label} ${o.value} ${o.description ?? ""}`.toLowerCase().includes(q.toLowerCase())) : options), [q, options]);
  const key = choiceKey(step);
  const obj = isObj(value) ? { ...(isObj(step.default) ? step.default : {}), ...value } : isObj(step.default) ? step.default : null;
  // Every other field of an object answer, in a fixed order (a step without options, such as the risk questions, is
  // all fields), minus those that do not apply to the current choice.
  const extras = obj ? orderFields(Object.keys(obj)).filter((k) => k !== key && (EXTRA_WHEN[k]?.(current) ?? true)) : [];
  // A long list opens with its chosen option (the default, a recommendation or an earlier answer) in view, so the step
  // never looks unanswered while its answer sits below the fold.
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = body.current;
    const on = box?.querySelector<HTMLElement>(".la-optrow.is-on");
    if (!box || !on) return;
    const top = on.getBoundingClientRect().top - box.getBoundingClientRect().top;
    if (top < 0 || top + on.offsetHeight > box.clientHeight) box.scrollTop += top - (box.clientHeight - on.offsetHeight) / 2;
    // On open only: choosing another option must not move the list under the pointer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const glyphs = options.every((o) => iconByName("icon" in o ? o.icon : undefined));
  /** Up and Down go through the choices and choose, as in any group of radio buttons. */
  const move = (e: KeyboardEvent<HTMLElement>) => {
    const by = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!by) return;
    const all = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-choice]")];
    const next = all[(all.indexOf(e.target as HTMLElement) + by + all.length) % all.length];
    if (!next) return;
    e.preventDefault();
    next.focus();
    next.click();
  };

  return (
    <div className="flex flex-col gap-4">
      {many ? (
        <div className="la-optlist panel" data-flat="" role="radiogroup" aria-label={step.title}>
          <label className="la-optsearch groove-bottom">
            <Search size={14} aria-hidden />
            <input value={q} onChange={(e) => setQ(e.currentTarget.value)} placeholder="Search" aria-label="Search options" />
          </label>
          <div ref={body} className="la-optlist-body" onKeyDown={move}>
            {shown.map((o) => {
              const on = current === o.value;
              return (
                <button key={o.value} type="button" role="radio" aria-checked={on} tabIndex={on || (o === shown[0] && !shown.some((x) => x.value === current)) ? 0 : -1} data-choice="" className={cn("la-optrow", on && "is-on")} onClick={() => onChange(withChoice(step, value, o.value))}>
                  <span className="la-optrow-label">{o.label}</span>
                  {o.description ? <span className="la-optrow-desc">{o.description}</span> : null}
                  {rec === o.value && !on ? <span className="la-suggested">Suggested</span> : null}
                  <span className="la-optrow-check" aria-hidden>
                    <AnimatePresence>{on ? <m.span initial={{ scale: 0 }} animate={{ scale: 1, transition: spring.bouncy }} exit={{ scale: 0, transition: { duration: 0.1 } }}><Check size={14} strokeWidth={3} /></m.span> : null}</AnimatePresence>
                  </span>
                </button>
              );
            })}
            {!shown.length ? <p className="px-3 py-4 text-body-sm text-tertiary">No matches.</p> : null}
          </div>
        </div>
      ) : (
        <div className="la-choices" role="radiogroup" aria-label={step.title} onKeyDown={move}>
          {options.map((o, i) => {
            const on = current === o.value;
            // An icon on every row or on none: half a column of them reads as a mistake.
            const Icon = glyphs ? iconByName("icon" in o ? o.icon : undefined) : undefined;
            return (
              <button key={o.value} type="button" role="radio" aria-checked={on} data-choice="" tabIndex={on || (i === 0 && !options.some((x) => x.value === current)) ? 0 : -1} className="la-choice" onClick={() => onChange(withChoice(step, value, o.value))}>
                {Icon ? <Icon size={16} strokeWidth={1.75} aria-hidden /> : null}
                <span className="la-choice-what">
                  <span className="la-choice-name">
                    {o.label}
                    {rec === o.value && !on ? <span className="la-suggested">Suggested</span> : null}
                  </span>
                  {o.description ? <span className="la-choice-about">{o.description}</span> : null}
                </span>
                <span className="la-choice-check" aria-hidden>
                  {on ? <Check size={14} strokeWidth={2.5} /> : null}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {extras.length ? (
        <div className="la-extras well" data-static="">
          {extras.map((k) => {
            const v = obj?.[k];
            const set = (nv: unknown) => onChange({ ...(obj ?? {}), [k]: nv });
            // A list inside the answer (custom targets): the item schema is the step's.
            if (Array.isArray(v) && k !== "days") {
              if (!step.itemSchema) return null;
              return (
                <div key={k} className="la-extras-list">
                  <ListBuilder step={{ ...step, kind: "list_builder", default: [], options: [] }} value={v} onChange={set} answers={{}} manifest={manifest} currency={currency} />
                </div>
              );
            }
            const type = EXTRA_TYPE[k] ?? step.itemSchema?.[k] ?? (typeof v === "number" ? "number" : typeof v === "boolean" ? "bool" : Array.isArray(v) ? "multi" : "text");
            if (type === "number" && step.max !== undefined && (k === "extra" || step.max > 100)) {
              const n = typeof v === "number" ? v : 0;
              return (
                <div key={k} className="la-sliderfield">
                  <div className="flex items-baseline justify-between">
                    <span className="text-body-sm font-medium text-secondary">Extra toward debt each month</span>
                    <span className="tabular text-title text-primary">{formatCurrency(n, currency, { maximumFractionDigits: 0 })}</span>
                  </div>
                  <Slider value={[n]} min={step.min ?? 0} max={step.max} step={step.step ?? 1} onValueChange={([x]) => set(x)} formatValue={(x) => formatCurrency(x, currency, { maximumFractionDigits: 0 })} aria-label="Extra per month" />
                </div>
              );
            }
            if (k === "code" || k === "numberFormat") return null;
            return <FieldInput key={k} name={k} type={type} value={v} onChange={set} currency={currency} min={k === "monthStartDay" ? 1 : undefined} max={k === "monthStartDay" ? 28 : undefined} />;
          })}
        </div>
      ) : null}
    </div>
  );
}
