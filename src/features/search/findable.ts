/**
 * For tests: can every feature of an area be found by its name in ⌘K? Uses the palette's own search over the area's
 * commands and places, the general commands, the settings and the palette's own lists, all at once as in the app, and asks
 * that the wanted one is among the first rows. (`expectFindable` throws, so any test runner reports it.)
 *
 *   expectFindable(["add account", ["fill to targets", "money.fillToTargets"]], { commands, places });
 */
import { appCommands, commandTitle, type AppCommand } from "@/app/commands";
import { SETTING_ENTRIES, SECTIONS } from "@/features/settings/meta";
import { featureCommands } from "./lateCommands";
import { searchNames, type Named } from "./names";
import { NESTED } from "./nested";
import { placesFor, type FeaturePlace } from "./places";

/** What to type, or what to type and which command (id), place ("money-hq:goals"), setting ("setting:theme") or list ("list:text") it must find. */
export type FeatureName = string | readonly [typed: string, wanted: string];

export interface FindableOptions {
  /** The area's commands: from its commands.ts, or the ones a component registers. `when` is not asked. */
  commands?: readonly AppCommand[] | (() => readonly AppCommand[]);
  places?: readonly FeaturePlace[];
  /** Every id counts, also of commands no longer than this many rows down in its kind. Default 5, what search shows of a group. */
  within?: number;
}

export interface Missing {
  name: string;
  wanted?: string;
  /** The ids found instead, best first. */
  found: string[];
}

interface Entry extends Named {
  id: string;
}

const APPS = ["money-hq", "portfolio", "tax-organizer", "life-os", "habits", "spreadsheet-studio"];

function entries(opts: FindableOptions): Entry[][] {
  const byId = new Map<string, AppCommand>();
  const own = typeof opts.commands === "function" ? opts.commands() : (opts.commands ?? []);
  for (const c of [...featureCommands(), ...appCommands(), ...own]) byId.set(c.id, c);
  const commands: Entry[] = [...byId.values()].filter((c) => !c.hidden).map((c) => ({ id: c.id, title: commandTitle(c), keywords: c.keywords, danger: c.danger }));
  for (const n of Object.values(NESTED)) commands.push({ id: `list:${n.id}`, title: n.title, keywords: n.keywords });
  // The apps as if all were installed, each with its own id as the instance.
  const places: Entry[] = placesFor(APPS.map((appId) => ({ id: appId, appId, detached: false, rootPageId: "" })), () => undefined, opts.places).map((p) => ({ id: p.id, title: p.title, keywords: [...p.keywords, `${p.app} ${p.title}`] }));
  const settings: Entry[] = [...SECTIONS, ...SETTING_ENTRIES].map((s) => ({ id: `setting:${s.id}`, title: s.title, keywords: s.keywords }));
  return [commands, places, settings];
}

/** The names that do not find what they should. Empty when all is well. */
export function missingNames(names: readonly FeatureName[], opts: FindableOptions = {}): Missing[] {
  const kinds = entries(opts);
  const within = opts.within ?? 5;
  const out: Missing[] = [];
  for (const n of names) {
    const [typed, wanted] = typeof n === "string" ? [n, undefined] : n;
    // Words a person has to know letter by letter don't count: a real match, by word or by name.
    const found = kinds.flatMap((list) => searchNames(typed, list).filter((h) => h.match >= 0.6).slice(0, within));
    const ids = found.sort((a, b) => b.match - a.match).map((h) => h.item.id);
    if (wanted ? !ids.some((id) => id === wanted || id.startsWith(`${wanted}:`)) : !ids.length) out.push({ name: typed, ...(wanted ? { wanted } : null), found: ids.slice(0, 5) });
  }
  return out;
}

export function expectFindable(names: readonly FeatureName[], opts?: FindableOptions): void {
  const missing = missingNames(names, opts);
  if (!missing.length) return;
  const lines = missing.map((m) => `  “${m.name}”${m.wanted ? ` should find ${m.wanted}` : " finds nothing"}${m.found.length ? `, found ${m.found.join(", ")}` : ""}`);
  throw new Error(`${missing.length} of ${names.length} features cannot be found by name in search:\n${lines.join("\n")}`);
}
