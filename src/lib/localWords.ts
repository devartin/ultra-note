/**
 * Dates typed in the language of the chosen region: "Rechnung schicken morgen", "jeden Montag", "24. Dezember", "3 de enero". The
 * words are turned into the English ones the date reader knows, with a way back, so the title keeps what was typed. Day
 * and month names come from the system for any language; the few words around them ("tomorrow", "every") are listed here.
 * A month counts only beside a number, and only whole names of days do ("Mi", "Do" and "So" are words of their own).
 */
import { getFormatLocale } from "./format";

const DAY = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const MONTH = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const START = "(?<![\\p{L}\\p{N}])";
const END = "(?![\\p{L}\\p{N}])";

/** Longer phrases first: "übermorgen" before "morgen", "every morning" before "every". */
const WORDS: Record<string, [string, string][]> = {
  de: [
    ["heute abend", "tonight"], ["heute", "today"], ["übermorgen|uebermorgen", "in 2 days"], ["morgen früh", "tomorrow morning"], ["morgen abend", "tomorrow evening"], ["jeden morgen", "every morning"], ["jeden abend", "every evening"],
    ["(?<!(?:am|guten|diesen|gestern) )morgen", "tomorrow"], ["jeden tag|täglich", "every day"], ["jede woche|wöchentlich", "every week"], ["jeden monat|monatlich", "every month"], ["jedes jahr|jährlich", "every year"],
    ["nächste woche", "next week"], ["nächsten monat", "next month"], ["nächstes jahr", "next year"], ["jede[nrs]?", "every"], ["nächste[nrs]?", "next"], ["sonnabend", "saturday"],
  ],
  fr: [["aujourd['’]hui", "today"], ["ce soir", "tonight"], ["après-demain", "in 2 days"], ["demain", "tomorrow"], ["tous les jours|chaque jour", "every day"], ["chaque semaine", "every week"], ["chaque mois|tous les mois", "every month"], ["la semaine prochaine", "next week"], ["tous les|chaque", "every"]],
  es: [["hoy", "today"], ["esta noche", "tonight"], ["pasado mañana", "in 2 days"], ["(?<!la )mañana", "tomorrow"], ["todos los días|cada día", "every day"], ["cada semana", "every week"], ["cada mes", "every month"], ["la próxima semana", "next week"], ["todos los|cada", "every"], ["próximo", "next"]],
  it: [["oggi", "today"], ["stasera", "tonight"], ["dopodomani", "in 2 days"], ["domani", "tomorrow"], ["ogni giorno|tutti i giorni", "every day"], ["ogni settimana", "every week"], ["ogni mese", "every month"], ["la prossima settimana", "next week"], ["ogni|tutti i", "every"], ["prossimo", "next"]],
  nl: [["vandaag", "today"], ["vanavond", "tonight"], ["overmorgen", "in 2 days"], ["morgen", "tomorrow"], ["elke dag|iedere dag|dagelijks", "every day"], ["elke week|iedere week|wekelijks", "every week"], ["elke maand|iedere maand|maandelijks", "every month"], ["volgende week", "next week"], ["elke|iedere", "every"], ["volgende", "next"]],
  pt: [["hoje", "today"], ["depois de amanhã", "in 2 days"], ["amanhã", "tomorrow"], ["todos os dias|cada dia", "every day"], ["toda semana|toda a semana", "every week"], ["todo mês|todos os meses", "every month"], ["próxima semana", "next week"], ["toda|todo|cada", "every"], ["próxim[ao]", "next"]],
  sv: [["i ?dag", "today"], ["i ?morgon", "tomorrow"], ["varje dag", "every day"], ["varje vecka", "every week"], ["varje månad", "every month"], ["nästa vecka", "next week"], ["varje", "every"], ["nästa", "next"]],
  da: [["i ?dag", "today"], ["i ?morgen", "tomorrow"], ["hver dag", "every day"], ["hver uge", "every week"], ["hver måned", "every month"], ["næste uge", "next week"], ["hver", "every"], ["næste", "next"]],
  nb: [["i ?dag", "today"], ["i ?morgen", "tomorrow"], ["hver dag", "every day"], ["hver uke", "every week"], ["hver måned", "every month"], ["neste uke", "next week"], ["hver", "every"], ["neste", "next"]],
  pl: [["dziś|dzisiaj", "today"], ["pojutrze", "in 2 days"], ["jutro", "tomorrow"], ["codziennie", "every day"], ["co tydzień", "every week"], ["co miesiąc", "every month"]],
};
/** Before a day or a date: "bis Freitag", "am 24.12.". */
const JOIN: Record<string, [string, string][]> = { de: [["am", "on"], ["bis(?: zum)?", "by"], ["um", "at"]], nl: [["op", "on"], ["om", "at"]], fr: [["avant", "by"], ["le", "on"]], es: [["el", "on"]], it: [["entro", "by"]] };

type Rule = [RegExp, (m: RegExpExecArray) => string];
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const built = new Map<string, Rule[]>();

function rulesFor(locale: string): Rule[] {
  const lang = locale.split(/[-_]/)[0].toLowerCase().replace(/^no$/, "nb");
  if (!lang || lang === "en") return [];
  const hit = built.get(lang);
  if (hit) return hit;
  const names = (o: Intl.DateTimeFormatOptions, part: "weekday" | "month", at: (i: number) => Date, n: number) => {
    const f = new Intl.DateTimeFormat(lang, o);
    return Array.from({ length: n }, (_, i) => (f.formatToParts(at(i)).find((p) => p.type === part)?.value ?? "").toLocaleLowerCase(lang).replace(/\.$/, ""));
  };
  const rules: Rule[] = [];
  const word = (from: string, to: (m: RegExpExecArray) => string) => rules.push([new RegExp(`${START}(?:${from})${END}`, "giu"), to]);
  try {
    for (const [from, to] of WORDS[lang] ?? []) word(from, () => to);
    const inMonth = (i: number) => new Date(2024, i, 10, 12);
    const months = new Map<string, string>();
    for (const o of [{ month: "long" }, { day: "numeric", month: "long" }, { month: "short" }, { day: "numeric", month: "short" }] as const) names(o, "month", inMonth, 12).forEach((x, i) => /\p{L}{3}/u.test(x) && !months.has(x) && months.set(x, MONTH[i]));
    const any = [...months.keys()].sort((a, b) => b.length - a.length).map(esc).join("|");
    if (any) rules.push([new RegExp(`(?<![\\p{L}\\p{N}.])(\\d{1,2})(?:\\.|er|º)?\\s+(?:de\\s+)?(${any})\\.?(?:\\s+de(?=\\s+\\d{4}))?${END}`, "giu"), (m) => `${m[1]} ${months.get(m[2].toLocaleLowerCase(lang))}`]);
    const days = new Map(names({ weekday: "long" }, "weekday", (i) => new Date(2024, 0, 1 + i, 12), 7).map((x, i) => [x, DAY[i]]));
    if (![...days.keys()].includes("")) word(`(${[...days.keys()].map(esc).join("|")})${lang === "de" ? "" : "s?"}`, (m) => days.get(m[1].toLocaleLowerCase(lang)) ?? m[0]);
    if (lang === "de") rules.push([/(?<![\p{L}\p{N}])(\d{1,2})(?::(\d{2}))?\s*Uhr(?![\p{L}\p{N}])/giu, (m) => `${m[1]}:${m[2] ?? "00"}`]);
    const next = `\\s+(?=\\d|(?:every|next|today|tomorrow|${DAY.join("|")})\\b)`;
    for (const [from, to] of JOIN[lang] ?? []) rules.push([new RegExp(`${START}(?:${from})${next}`, "giu"), () => `${to} `]);
  } catch {
    // A language this system does not know: English and numbers still work.
  }
  built.set(lang, rules);
  return rules;
}

export interface InEnglish {
  text: string;
  /** The typed text under a stretch of `text`. */
  back: (index: number, length: number) => { index: number; length: number };
}

/** `typed` with the region's own date words in English, or null when it has none. */
export function inEnglish(typed: string, locale: string = getFormatLocale()): InEnglish | null {
  let text = typed;
  /** For every place in `text` (and its end): where it began, and where it ended, in what was typed. */
  let from = Array.from({ length: typed.length + 1 }, (_, i) => i);
  let to = [...from];
  for (const [re, say] of rulesFor(locale)) {
    re.lastIndex = 0;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const [at, end, word] = [m.index, m.index + m[0].length, say(m)];
      const [a, b] = [from[at], to[end]];
      from = [...from.slice(0, at), ...Array.from(word, () => a), ...from.slice(end)];
      to = [...to.slice(0, at + 1), ...Array.from({ length: word.length }, () => b), ...to.slice(end + 1)];
      text = text.slice(0, at) + word + text.slice(end);
      re.lastIndex = at + word.length;
    }
  }
  if (text === typed) return null;
  return { text, back: (index, length) => ({ index: from[index], length: to[index + length] - from[index] }) };
}
