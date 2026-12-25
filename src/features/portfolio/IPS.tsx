/**
 * My rules (§16.3, calm plan C4; investors call it an investment policy statement): what the money is for, time and risk,
 * the targets, how money is added, what to do when markets fall, when to read it again. A page of text whose lines are
 * fields: no box until you point at one. Saved per instance in kv `ui.portfolio`; printable.
 */
import { Plus, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { api } from "@/backend";
import { navigate } from "@/app/router";
import type { Id, PortfolioSummary } from "@/backend/types";
import { printView } from "@/features/shell/pageExport";
import { Button } from "@/ui/Button";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { Section } from "@/ui/Section";
import { Segmented } from "@/ui/Segmented";
import { Textarea } from "@/ui/Textarea";
import { dayLabel, todayIso } from "../finance/shared/format";
import { useFlip } from "../finance/shared/hooks";
import { disclose } from "../finance/shared/ui";
import { CLASS_ORDER, usePortfolioBook } from "./data";
import { classInline } from "./words";
import { checklistEvent } from "../finance/shared/checklist";

interface IpsDoc {
  v: 1;
  purpose: string;
  horizon: "<3" | "3-10" | ">10";
  drop: "sell" | "hold" | "buy";
  rebalance: string;
  contributions: string;
  rules: string[];
  reviewDate: string;
  signedBy: string;
  signedOn: string;
}

const DEFAULT: IpsDoc = {
  v: 1,
  purpose: "Grow long-term savings for financial independence, while keeping an emergency fund in cash outside this portfolio.",
  horizon: ">10",
  drop: "hold",
  rebalance: "Check allocation every quarter. Rebalance when a class drifts more than 5 percentage points (or 25% of its target), using new contributions first and avoiding taxable sales.",
  contributions: "Invest $1,000 a month through payroll and automatic transfers, split by target allocation.",
  rules: ["I will not sell because prices have fallen. A 30% drop is expected a few times in a lifetime.", "I keep 6 months of essential spending in cash so I never have to sell in a downturn.", "I rebalance into whatever has fallen, on schedule, without forecasting.", "I wait 72 hours before any change that isn’t on this page."],
  reviewDate: `${new Date().getFullYear() + 1}-01-15`,
  signedBy: "",
  signedOn: "",
};

const RISK: Record<string, string> = {
  "<3|sell": "20–40% stocks",
  "<3|hold": "30–50% stocks",
  "<3|buy": "40–60% stocks",
  "3-10|sell": "40–60% stocks",
  "3-10|hold": "50–70% stocks",
  "3-10|buy": "60–80% stocks",
  ">10|sell": "50–70% stocks",
  ">10|hold": "70–90% stocks",
  ">10|buy": "80–100% stocks",
};

export default function IPS({ instanceId, summary: s }: { instanceId: Id; summary?: PortfolioSummary }) {
  const [doc, setDoc] = useState<IpsDoc | null>(null);
  const [saved, setSaved] = useState<"idle" | "saving" | "saved">("idle");
  // adding/removing a rule: the list and the button below glide (translate FLIP), never a height animation
  const rulesRef = useFlip<HTMLDivElement>(doc?.rules.length ?? 0);
  const page = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const key = `ips:${instanceId}`;
  useEffect(() => {
    api.kv
      .get({ ns: "ui.portfolio", key })
      .then((v) => setDoc({ ...DEFAULT, ...((v as Partial<IpsDoc> | null) ?? {}) }))
      .catch(() => setDoc(DEFAULT));
  }, [key]);
  const update = (patch: Partial<IpsDoc>) => {
    setDoc((d) => {
      const next = { ...(d ?? DEFAULT), ...patch };
      if (timer.current) clearTimeout(timer.current);
      setSaved("saving");
      timer.current = setTimeout(() => {
        api.kv
          .set({ ns: "ui.portfolio", key, value: next })
          .then(() => setSaved("saved"))
          .catch(() => setSaved("idle"));
      }, 500);
      return next;
    });
  };
  const targetsDb = usePortfolioBook(instanceId).dbs.targets;
  if (!doc) return null;
  const targets = (s?.allocation ?? []).filter((a) => a.target > 0).sort((a, b) => CLASS_ORDER.indexOf(a.assetClass) - CLASS_ORDER.indexOf(b.assetClass));
  const stocks = targets.filter((a) => ["US equity", "Intl developed", "Emerging", "REIT"].includes(a.assetClass)).reduce((x, a) => x + a.target, 0);
  const [lo, hi] = RISK[`${doc.horizon}|${doc.drop}`].match(/\d+/g)!.map(Number);
  return (
    <article className="pf-ips" ref={page}>
      <header className="pf-ips-head">
        <h2>My rules for investing</h2>
        <p className="mo-said">Written while calm, to read when markets are not. Click any line to change it.</p>
        <div className="pf-ips-tools print:hidden">
          <Button size="sm" variant="link" onClick={() => printView("My rules for investing", page.current)}>
            Print or save as PDF
          </Button>
          {saved !== "idle" ? <span className="mo-note">{saved === "saving" ? "Saving" : "Saved"}</span> : null}
        </div>
      </header>

      <Section title="What the money is for">
        <Textarea value={doc.purpose} onChange={(e) => update({ purpose: e.target.value })} aria-label="Purpose" className="pf-line" minRows={1} />
      </Section>

      <Section title="Time and risk">
        <div className="pf-ips-ask">
          <span>When will I need most of this money?</span>
          <Segmented className="fh-seg-wrap" value={doc.horizon} onValueChange={(v) => update({ horizon: v })} options={[{ value: "<3", label: "Within 3 years" }, { value: "3-10", label: "3 to 10 years" }, { value: ">10", label: "Later" }]} aria-label="When will I need it" />
        </div>
        <div className="pf-ips-ask">
          <span>If it all fell by 30%, I would</span>
          <Segmented className="fh-seg-wrap" value={doc.drop} onValueChange={(v) => update({ drop: v })} options={[{ value: "sell", label: "Sell" }, { value: "hold", label: "Hold" }, { value: "buy", label: "Buy more" }]} aria-label="Reaction to a drop" />
        </div>
        <p className="mo-none">
          People who answer this way often hold {lo}% to {hi}% in stocks. {targets.length ? (stocks < lo || stocks > hi ? `Your targets hold ${stocks}%, outside that range.` : `Your targets hold ${stocks}%, inside it.`) : ""}
        </p>
      </Section>

      <Section
        title="My targets"
        action={
          targetsDb ? (
            <Button size="sm" variant="link" className="print:hidden" onClick={() => navigate({ t: "db", id: targetsDb })}>
              Edit targets
            </Button>
          ) : undefined
        }
      >
        <p className="pf-ips-text">{targets.length ? `${targets.map((a) => `${a.target}% ${classInline(a.assetClass)}`).join(", ")}.` : "No targets yet."}</p>
      </Section>

      <Section title="How I add money and rebalance">
        <Textarea value={doc.rebalance} onChange={(e) => update({ rebalance: e.target.value })} aria-label="How I rebalance" className="pf-line" minRows={1} />
        <Textarea value={doc.contributions} onChange={(e) => update({ contributions: e.target.value })} aria-label="How I add money" className="pf-line" minRows={1} />
      </Section>

      <Section title="What I do when markets fall">
        <div ref={rulesRef}>
          <ol className="pf-ips-rules">
            <AnimatePresence initial={false} mode="popLayout">
              {doc.rules.map((r, i) => (
                <m.li key={i} {...disclose}>
                  <span className="pf-ips-n">{i + 1}</span>
                  <Input value={r} onChange={(e) => update({ rules: doc.rules.map((x, j) => (j === i ? e.target.value : x)) })} wrapperClassName="flex-1 pf-line" aria-label={`Rule ${i + 1}`} />
                  <IconButton icon={X} size="sm" label="Remove rule" className="mo-quietkey print:hidden" onClick={() => update({ rules: doc.rules.filter((_, j) => j !== i) })} />
                </m.li>
              ))}
            </AnimatePresence>
          </ol>
          <Button size="sm" variant="link" icon={Plus} className="print:hidden" onClick={() => update({ rules: [...doc.rules, ""] })}>
            Add a rule
          </Button>
        </div>
      </Section>

      <Section title="Reading it again">
        <div className="pf-ips-sign">
          <Input label="On" type="date" value={doc.reviewDate} onChange={(e) => update({ reviewDate: e.target.value })} />
          <Input label="Signed" value={doc.signedBy} placeholder="Your name" onChange={(e) => update({ signedBy: e.target.value })} />
          {doc.signedOn ? (
            <span className="mo-note pf-ips-signed">Signed {dayLabel(doc.signedOn, true)}</span>
          ) : (
            <Button
              variant="secondary"
              size="md"
              disabled={!doc.signedBy.trim()}
              onClick={() => {
                update({ signedOn: todayIso() });
                checklistEvent("ips.signed");
              }}
            >
              Sign and date
            </Button>
          )}
        </div>
      </Section>
    </article>
  );
}
