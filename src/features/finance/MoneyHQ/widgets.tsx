/** Money widgets: the month switch, the hero figure, a transaction in a short list. */
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CSSProperties } from "react";
import { hue } from "@/charts/hue";
import { cn } from "@/lib/cn";
import { dayText } from "@/lib/dates";
import { Amount } from "@/ui/Amount";
import { IconButton } from "@/ui/IconButton";
import { addMonths, todayIso, toMoney } from "../shared/format";
import { baseCurrency } from "../shared/currency";
import type { Category, Txn } from "./ledger";

/** "November"; "November 2025" in another year (or always, `withYear`). */
export function longMonth(month: string, withYear = false): string {
  const [y, m] = month.split("-").map(Number);
  const name = dayText(new Date(y, m - 1, 1), { month: "long" });
  return withYear || y !== new Date().getFullYear() ? `${name} ${y}` : name;
}

/** The month a screen is about, with the one before and after it. Pressing its name goes back to this month. */
export function MonthSwitch({ month, last, onChange }: { month: string; last: string; onChange: (m: string) => void }) {
  const now = todayIso().slice(0, 7);
  return (
    <div className="mo-month" role="group" aria-label="Month">
      <IconButton icon={ChevronLeft} size="sm" label="Previous month" onClick={() => onChange(addMonths(month, -1))} />
      <button type="button" className="mo-month-name" onClick={() => onChange(now)} title={month === now ? undefined : "Back to this month"} aria-label={month === now ? longMonth(month) : `${longMonth(month)}. Back to this month`}>
        {longMonth(month)}
      </button>
      <IconButton icon={ChevronRight} size="sm" label="Next month" disabled={month >= last} onClick={() => onChange(addMonths(month, 1))} />
    </div>
  );
}

/**
 * The one figure of a screen (LOOK.md §4: 40/44 600), in whole units everywhere; the figure's own explanation has the
 * cents. Under ten units the cents are the amount ("$0.52 to assign" is not "$1"), so there they show, at full size.
 */
export function HeroMoney({ value, currency = baseCurrency(), className }: { value: number; currency?: string; className?: string }) {
  const small = Math.abs(value) < 10 && Math.abs(value - Math.round(value)) > 0.004;
  return <Amount value={toMoney(value, currency)} role="hero" dimCents={false} noCents={!small} className={cn("fh-hero-amount", className)} />;
}

/** One transaction in a short list: when, who, its category's mark, how much. */
export function TxnLine({ t, when, category, hue: color, currency, onClick }: { t: Txn; when: string; category?: Category; hue?: string; currency?: string; onClick?: () => void }) {
  const split = t.splits.length > 0;
  const words = t.transferId ? "Transfer" : split ? `Split in ${t.splits.length}` : (category?.name ?? "No category yet");
  return (
    <button type="button" className="mo-txn" onClick={onClick}>
      <span className="mo-when">{when}</span>
      <span className="mo-who">{t.payee || "Unknown payee"}</span>
      <span className="mo-cat">
        <i className="mo-dot" style={category ? ({ "--c": hue(color) } as CSSProperties) : undefined} data-none={category ? undefined : ""} aria-hidden />
        <span className="truncate">{words}</span>
      </span>
      <Amount value={toMoney(t.amount, currency)} signed={t.amount > 0} className={cn("mo-amt", t.amount > 0 && !t.transferId && "emp-gain")} align="end" />
    </button>
  );
}

