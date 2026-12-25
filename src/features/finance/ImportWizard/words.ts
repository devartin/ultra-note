/** What an import will do, in sentences: only what there is to say, the count of new transactions first. */
import { formatNumber } from "@/lib/format";

export interface ImportCounts {
  /** Will be added. */
  add: number;
  /** Exactly the same as one already here: left out. */
  already: number;
  /** Look like one already here: the person decides. */
  alike: number;
  transfers: number;
  /** Have a category already. */
  sorted: number;
  /** Of those, how many the built-in list of shops guessed. */
  suggested?: number;
}

const n = (v: number) => formatNumber(v);

export function importWords(c: ImportCounts): string {
  const guessed = Math.min(c.suggested ?? 0, c.sorted);
  // What the built-in list guessed is called what it is; what rules and earlier choices gave is simply there.
  const category = guessed && guessed >= c.sorted ? "a suggested category" : "a category";
  const sorted = !c.sorted ? "" : c.sorted >= c.add ? (c.add === 1 ? `, with ${category}` : `, all with ${category}`) : `, ${n(c.sorted)} with ${category}`;
  const out = [c.add ? `${n(c.add)} new ${c.add === 1 ? "transaction" : "transactions"} to add${sorted}.` : "Nothing new to add."];
  if (c.add && guessed) out.push(guessed < c.sorted ? `${n(guessed)} of ${guessed === 1 ? "them is a suggestion" : "those are suggestions"}: change what is wrong.` : `Change ${guessed === 1 ? "it if it" : "what"} is wrong.`);
  if (c.already) out.push(`${n(c.already)} ${c.already === 1 ? "is" : "are"} already here and left out.`);
  if (c.alike) out.push(`${n(c.alike)} ${c.alike === 1 ? "looks" : "look"} like one you already have: check ${c.alike === 1 ? "it" : "them"} below.`);
  if (c.transfers) out.push(`${n(c.transfers)} ${c.transfers === 1 ? "is a transfer" : "are transfers"} between your accounts.`);
  return out.join(" ");
}
