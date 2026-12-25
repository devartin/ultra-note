import { createContext, useContext } from "react";
import { currencySymbol } from "@/lib/format";
import { selectBaseCurrency, useSettings } from "@/stores/settings";
import { currencyDecimals, formatMoney, parseMoneyInput } from "@/lib/money";
import { NumberField, type NumberFieldProps } from "./NumberField";

export interface MoneyFieldProps extends Omit<NumberFieldProps, "value" | "onChange" | "onCommit" | "format" | "parse" | "prefix"> {
  /** Decimal string amount (scale ≤ 8) or null. */
  value: string | null;
  /** Live per keystroke (parsed) and again on commit; see NumberField. */
  onChange: (amount: string | null) => void;
  /** Commit only (blur, Enter, steps): use it for writes that persist. */
  onCommit?: (amount: string | null) => void;
  /** Decimals kept when the amount has more than its currency's own: 4 for a price per share ($0.0345). */
  maxDecimals?: number;
  /** ISO 4217 code. Defaults to the surrounding `MoneyFieldCurrency`, else the workspace base currency (Settings, General). */
  currency?: string;
}

/** The default currency of the money inputs inside it (a Money app’s screens: the currency chosen in its setup). */
export const MoneyFieldCurrency = createContext<string | null>(null);

/**
 * Money input (§5.2): NumberField semantics with currency symbol prefix and currency-precision formatting.
 * Emits decimal strings (never floats) so values round-trip to Rust losslessly. Hide numbers covers it like every other
 * amount (NumberField `sensitive`); pass `sensitive={false}` for a figure that is not the person's own.
 */
export function MoneyField({ value, onChange, onCommit, currency: currencyProp, maxDecimals, ...rest }: MoneyFieldProps) {
  const base = useSettings(selectBaseCurrency);
  const inherited = useContext(MoneyFieldCurrency);
  const currency = currencyProp ?? inherited ?? base;
  const digits = currencyDecimals(currency);
  const most = Math.max(digits, maxDecimals ?? 0);
  // "12.50", and "12.3456" where more decimals are kept: never fewer than the currency writes.
  const text = (n: number) => {
    const full = n.toFixed(most);
    const extra = full.length - full.replace(/0+$/, "").length;
    return n.toFixed(Math.max(digits, most - extra));
  };
  const num = value === null || value === "" ? null : Number(value);
  return (
    <NumberField
      sensitive
      {...rest}
      value={num !== null && Number.isFinite(num) ? num : null}
      prefix={currencySymbol(currency).trim()}
      format={(n) => formatMoney({ amount: text(n), currency }, { digits: text(n).split(".")[1]?.length ?? 0 }).replace(currencySymbol(currency), "").trim()}
      parse={(t) => {
        const d = parseMoneyInput(t);
        return d === null ? null : Number(d);
      }}
      onChange={(n) => onChange(n === null ? null : text(n))}
      onCommit={onCommit ? (n) => onCommit(n === null ? null : text(n)) : undefined}
    />
  );
}
