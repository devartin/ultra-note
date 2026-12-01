/**
 * Nested palette pages ("Theme →", "Accent →" …). Options read the live settings; theme, accent and density preview
 * on highlight (html data-* only, nothing saved) and the palette restores the previous look on Esc.
 * "Remind me about this…" (1.0) sets a reminder on the open page or row (shown only there).
 */
import { Bell, Monitor, Moon, MoonStar, Palette, Rows3, Settings, Sun, SunMoon, Type, Waves, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { currentRoute, navigate } from "@/app/router";
import { api } from "@/backend";
import { calendarSelection } from "@/features/calendar/focus";
import { formatWhen, reminderPresets, setReminder, type RemindTarget } from "@/features/calendar/reminders";
import { formatTime } from "@/lib/dates";
import { notify } from "@/stores/toasts";
import { useTree } from "@/stores/tree";
import type { Accent, DeviceSettings, ThemeSetting } from "@/backend/types";
import { SECTIONS } from "@/features/settings/meta";
import { resolveTheme } from "@/lib/bootPrefs";
import { useSettings } from "@/stores/settings";
import { switchThemeWithReveal, crossfadeColors } from "@/ui/motion/themeTransition";

export type NestedId = "theme" | "accent" | "density" | "text" | "motion" | "settings" | "remind";

export interface NestedOption {
  value: string;
  title: string;
  subtitle?: string;
  keywords?: string[];
  icon: ReactNode;
  checked?: boolean;
  preview?: () => void;
  apply: (origin: HTMLElement | null) => void;
}

export interface NestedPage {
  id: NestedId;
  title: string;
  placeholder: string;
  icon: LucideIcon;
  keywords: string[];
  options: () => NestedOption[];
  /** Shown only when this says so (e.g. "Remind me" needs an open page or row). */
  available?: () => boolean;
}

/**
 * What the open screen is, for "Remind me about this…": a page (documents, databases, spreadsheets), a row, or on the
 * Calendar the event whose details were opened last. A row's title is read when the reminder is set (the tree holds
 * pages only).
 */
function remindTarget(): (RemindTarget & { label: string }) | null {
  const r = currentRoute();
  if (r.t === "calendar") {
    const sel = calendarSelection();
    return sel ? { ...sel, label: sel.title || "This event" } : null;
  }
  const id = r.t === "page" || r.t === "db" || r.t === "sheet" || r.t === "row" ? r.id : null;
  if (!id) return null;
  if (r.t === "row") return { kind: "row", id, title: "", label: "This row" };
  const title = useTree.getState().byId.get(id)?.title || "Untitled";
  return { kind: "page", id, title, label: title };
}

/** The palette entry's group: what the reminder is for. */
export function remindLabel(): string {
  const t = remindTarget();
  return t?.kind === "event" || (t?.kind === "row" && t.title) ? t.label : t?.kind === "row" ? "This row" : "This page";
}

/** A row's title (its primary property), for the reminder text. */
async function rowTitle(id: string): Promise<string> {
  try {
    const g = await api.db.rowGet({ id });
    const schema = await api.db.getSchema({ id: g.databaseId });
    const cell = g.row.values[schema.database.primaryPropId];
    const text = cell && cell.t === "text" ? cell.v.map((x) => x.text).join("").trim() : "";
    return text || "Untitled";
  } catch {
    return "Untitled";
  }
}

function remindPresets(now = new Date()): { value: string; title: string; at: Date }[] {
  const at = (days: number, h: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, h, 0, 0, 0);
  const out = [{ value: "1h", title: "In 1 hour", at: new Date(now.getTime() + 3_600_000) }];
  if (now.getHours() < 17) out.push({ value: "eve", title: `This evening at ${formatTime(at(0, 18))}`, at: at(0, 18) });
  out.push({ value: "tom", title: `Tomorrow at ${formatTime(at(1, 9))}`, at: at(1, 9) });
  const toMon = ((8 - now.getDay()) % 7) || 7;
  out.push({ value: "mon", title: `Next Monday at ${formatTime(at(toMon, 9))}`, at: at(toMon, 9) });
  out.push({ value: "week", title: "In a week", at: at(7, 9) });
  return out;
}

const device = (): DeviceSettings | null => useSettings.getState().device;
const setDevice = (patch: Partial<DeviceSettings>) => void useSettings.getState().setDevice(patch);
const root = () => document.documentElement;

function tile(children: ReactNode, style?: React.CSSProperties): ReactNode {
  return (
    <span className="cmdk-icon" style={style} aria-hidden>
      {children}
    </span>
  );
}

const ACCENTS: { id: Accent; name: string; color: string }[] = [
  { id: "graphite", name: "Graphite", color: "#3F3F46" },
  { id: "iris", name: "Iris", color: "#5E5CE6" },
  { id: "ocean", name: "Ocean", color: "#0B6BDF" },
  { id: "jade", name: "Jade", color: "#0C7D56" },
  { id: "amber", name: "Amber", color: "#F5A524" },
  { id: "ruby", name: "Ruby", color: "#CC3344" },
  { id: "orchid", name: "Orchid", color: "#A93BBD" },
];

const THEMES: { id: ThemeSetting; name: string; sub: string; icon: LucideIcon }[] = [
  { id: "system", name: "Match system", sub: "Follows your OS appearance", icon: Monitor },
  { id: "light", name: "Light", sub: "Bright and paper-like", icon: Sun },
  { id: "dark", name: "Dark", sub: "Easy on the eyes at night", icon: Moon },
  { id: "midnight", name: "Midnight", sub: "True black for OLED screens", icon: MoonStar },
];

export const NESTED: Record<NestedId, NestedPage> = {
  theme: {
    id: "theme",
    title: "Theme",
    placeholder: "Choose a theme…",
    icon: SunMoon,
    keywords: ["dark mode", "light mode", "appearance", "midnight"],
    options: () =>
      THEMES.map((t) => ({
        value: t.id,
        title: t.name,
        subtitle: t.sub,
        icon: tile(<t.icon size={16} strokeWidth={1.75} />),
        checked: device()?.theme === t.id,
        preview: () => {
          crossfadeColors(160);
          root().setAttribute("data-theme", resolveTheme(t.id));
        },
        apply: (origin) => switchThemeWithReveal(() => setDevice({ theme: t.id }), origin),
      })),
  },
  accent: {
    id: "accent",
    title: "Accent colour",
    placeholder: "Choose an accent…",
    icon: Palette,
    keywords: ["color", "colour", "tint", "highlight"],
    options: () =>
      ACCENTS.map((a) => ({
        value: a.id,
        title: a.name,
        subtitle: a.id === "graphite" ? "Monochrome (default)" : undefined,
        icon: tile(<span className="cmdk-swatch" style={{ background: a.color }} />),
        checked: device()?.accent === a.id,
        preview: () => {
          crossfadeColors(160);
          root().setAttribute("data-accent", a.id);
        },
        apply: () => setDevice({ accent: a.id }),
      })),
  },
  density: {
    id: "density",
    title: "Density",
    placeholder: "Comfortable or compact…",
    icon: Rows3,
    keywords: ["compact", "spacing", "rows"],
    options: () =>
      (["comfortable", "compact"] as const).map((d) => ({
        value: d,
        title: d === "comfortable" ? "Comfortable" : "Compact",
        subtitle: d === "comfortable" ? "Roomy rows and cards" : "4px tighter rows, menus and cards",
        icon: tile(<Rows3 size={16} strokeWidth={d === "compact" ? 2.25 : 1.5} />),
        checked: device()?.density === d,
        preview: () => root().setAttribute("data-density", d),
        apply: () => setDevice({ density: d }),
      })),
  },
  text: {
    id: "text",
    title: "Text size",
    placeholder: "Small, default or large…",
    icon: Type,
    keywords: ["font size", "zoom", "bigger", "smaller"],
    options: () =>
      ([
        ["s", "Small", "13 px interface · 15 px pages"],
        ["m", "Default", "14 px interface · 16 px pages"],
        ["l", "Large", "15 px interface · 17.5 px pages"],
      ] as const).map(([v, name, sub]) => ({
        value: v,
        title: name,
        subtitle: sub,
        icon: tile(<span style={{ fontSize: v === "s" ? 11 : v === "m" ? 13 : 15, fontWeight: 600 }}>Aa</span>),
        checked: device()?.textSize === v,
        apply: () => setDevice({ textSize: v }),
      })),
  },
  motion: {
    id: "motion",
    title: "Motion",
    placeholder: "System, reduced or full…",
    icon: Waves,
    keywords: ["animation", "reduced motion", "accessibility"],
    options: () =>
      ([
        ["system", "Match system", "Follows your OS “reduce motion” setting"],
        ["reduced", "Reduced", "Crossfades only, no movement"],
        ["full", "Full", "Every transition and celebration"],
      ] as const).map(([v, name, sub]) => ({
        value: v,
        title: name,
        subtitle: sub,
        icon: tile(<Waves size={16} strokeWidth={1.75} />),
        checked: device()?.motion === v,
        apply: () => setDevice({ motion: v }),
      })),
  },
  remind: {
    id: "remind",
    title: "Remind me about this",
    placeholder: "When should Ultranote remind you?",
    icon: Bell,
    keywords: ["reminder", "notify", "alarm", "later", "snooze"],
    available: () => !!remindTarget(),
    options: () => {
      const t = remindTarget();
      if (!t) return [];
      // On the Calendar: the event's own choices ("1 hour before" …) first; they follow a row's date when it moves.
      const own = t.start ? reminderPresets(t.start, t.allDay).filter((p) => p.anchored) : [];
      const choices = [...own.map((p) => ({ value: `ev-${p.key}`, title: p.label, at: p.at, anchored: true })), ...remindPresets().map((p) => ({ ...p, anchored: false }))];
      return choices.map((p) => ({
        value: p.value,
        title: p.title,
        subtitle: formatWhen(p.at.getTime()),
        icon: tile(<Bell size={16} strokeWidth={1.75} />),
        apply: () =>
          void (async () => {
            const title = t.kind === "row" && !t.title ? await rowTitle(t.id) : t.title;
            await setReminder({ ...t, title }, p.at, null, p.anchored);
            notify.success("Reminder set", { description: `${title} · ${formatWhen(p.at.getTime())}` });
          })().catch((e) => notify.fromError(e, "Couldn’t set the reminder")),
      }));
    },
  },
  settings: {
    id: "settings",
    title: "Open settings",
    placeholder: "Jump to a settings section…",
    icon: Settings,
    keywords: ["preferences", "options", "configure"],
    options: () =>
      SECTIONS.map((s) => ({
        value: s.id,
        title: s.title,
        subtitle: s.description,
        keywords: s.keywords,
        icon: tile(<s.icon size={16} strokeWidth={1.75} />),
        apply: () => navigate({ t: "settings", section: s.id }),
      })),
  },
};
