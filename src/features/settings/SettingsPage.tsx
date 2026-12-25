/**
 * Settings (1.0 brief §2.4): a large dialog over the app (about 960×680) with its own short list on the left, so
 * there is never a second navigation rail beside the sidebar. Five sections (General, Appearance, Privacy & security,
 * Backups & data, Connections), each ending in one "More options" line whose rows open in place, and About at the foot of the list.
 *
 * `#/settings/<section>[:<anchor>]` opens it (routes.tsx keeps the page you came from behind it). Old section ids
 * resolve through `meta.SECTION_ALIASES`; an anchor inside More options opens it and the fold it is in, then scrolls
 * to the row and flashes it. Rows that come with encryption land on the Encryption status on an unencrypted workspace; rows
 * shown only sometimes land on their `fallback`. Closing goes back to where you were.
 *
 * Toasts sit outside the dialog: pressing one (its action, its close button) must not count as a click outside, so
 * the close request that follows is ignored. "Start page: Where I left off" remembers the page under Settings, not
 * Settings itself.
 */
import { Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ComponentType, type KeyboardEvent } from "react";
import { navigate, useRoute } from "@/app/router";
import { cn } from "@/lib/cn";
import { isMac } from "@/lib/platform";
import { useSettings } from "@/stores/settings";
import { useUi } from "@/stores/ui";
import { useVault } from "@/stores/vault";
import { Dialog } from "@/ui/Dialog";
import { Skeleton } from "@/ui/Skeleton";
import { fuzzyAny } from "@/features/search/fuzzy";
import { closeSettings } from "./close";
import { landingFor, placeOf, resolveTarget, SECTIONS, SETTING_ENTRIES, type SectionId } from "./meta";
import { useSettingsUi } from "./parts";
import { ReauthHost } from "./reauth";
import { AboutSection } from "./sections/About";
import { AppearanceSection } from "./sections/Appearance";
import { BackupsSection } from "./sections/Backups";
import { ConnectionsSection } from "./sections/Connections";
import { GeneralSection } from "./sections/General";
import { SecuritySection } from "./security/SecuritySection";
import "./settings.css";

export interface SettingsPageProps {
  section: string;
}

const VIEWS: Record<SectionId, ComponentType> = {
  general: GeneralSection,
  appearance: AppearanceSection,
  security: SecuritySection,
  data: BackupsSection,
  connections: ConnectionsSection,
  about: AboutSection,
};

const MAIN = SECTIONS.filter((s) => !s.foot);
const FOOT = SECTIONS.filter((s) => s.foot);

function flash(anchor: string): boolean {
  const el = document.querySelector<HTMLElement>(`.st-pane [data-setting="${CSS.escape(anchor)}"]`);
  if (!el) return false;
  // Still opening: More options and a fold grow from nothing in 160ms, and a row in them has no place to scroll to before that.
  for (let box = el.closest<HTMLElement>(".emp-collapse"); box; box = box.parentElement?.closest<HTMLElement>(".emp-collapse") ?? null)
    if (box.clientHeight < (box.firstElementChild?.scrollHeight ?? 0) - 1) return false;
  // A programmatic jump scrolls at once (brief §4: scrolling is instant), then the row holds its highlight for 900ms and
  // fades it out over 240ms (settings.css .is-flash).
  el.scrollIntoView({ block: "center", behavior: "auto" });
  el.classList.remove("is-flash");
  void el.offsetWidth;
  el.classList.add("is-flash");
  window.setTimeout(() => el.classList.remove("is-flash"), 1200);
  return true;
}

export default function SettingsPage({ section }: SettingsPageProps) {
  const route = useRoute();
  const target = useMemo(() => resolveTarget(section), [section]);
  const active = target.section;
  const loaded = useSettings((s) => s.loaded && !!s.vault);
  const encrypted = useVault((s) => !!s.status?.encrypted);
  const [q, setQ] = useState("");
  const pane = useRef<HTMLDivElement>(null);
  // Only the main outlet's instance answers the route (a side peek of a settings link renders nothing).
  const mine = route.t === "settings";
  // The dialog's first frame comes first (MOT-13): the section, the expensive part of the first open (its option
  // lists, cold code), renders one frame later, while the dialog is already opening. One frame, once per opening.
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setPainted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  useEffect(() => {
    if (!useSettings.getState().vault) void useSettings.getState().load().catch(() => undefined);
    // More options and folds start closed each time Settings opens.
    return () => useSettingsUi.setState({ more: {}, folds: {} });
  }, []);

  // `#/settings/shortcuts` and friends: shortcuts live in the Ctrl+/ overlay.
  useEffect(() => {
    if (!mine || !target.shortcuts) return;
    closeSettings();
    useUi.getState().setShortcutsOpen(true);
  }, [mine, target.shortcuts]);

  // Deep-link anchor: open More options when the row lives there, wait for it to render, then scroll and flash it.
  // A row this workspace doesn't show lands on the one that stands in for it.
  useEffect(() => {
    if (!mine || !target.anchor || !loaded) return;
    const land = target.entry ? landingFor(target.entry, encrypted) : { anchor: target.anchor, more: target.more, fold: target.fold };
    if (land.more) useSettingsUi.getState().setMore(active, true);
    if (land.fold) useSettingsUi.getState().setFold(land.fold, true);
    const fallback = target.entry?.fallback;
    let tries = 0;
    let timer = 0;
    const tick = () => {
      tries += 1;
      // A row that is there only sometimes gets 300ms to show, then the one that stands in for it is lit instead.
      if (flash(land.anchor) || (fallback && tries > 5 && flash(fallback)) || tries > 25) {
        // Drop the anchor from the URL once shown (keeps back/forward clean).
        navigate({ t: "settings", section: active }, { replace: true });
        return;
      }
      timer = window.setTimeout(tick, 60);
    };
    timer = window.setTimeout(tick, 80);
    return () => window.clearTimeout(timer);
  }, [mine, target.anchor, target.more, target.fold, target.entry, active, loaded, encrypted]);

  // A new section starts at the top.
  useEffect(() => {
    if (!target.anchor && pane.current) pane.current.scrollTop = 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const results = useMemo(() => {
    const query = q.trim();
    if (!query) return null;
    const title = (id: SectionId) => SECTIONS.find((s) => s.id === id)?.title ?? "";
    return [
      ...SECTIONS.map((s) => ({ key: s.id as string, title: s.title, sub: s.description, r: fuzzyAny(query, s.title, s.keywords) })),
      ...SETTING_ENTRIES.map((e) => ({
        key: `${e.section}:${e.id}`,
        title: e.title,
        sub: e.needs === "encryption" && !encrypted ? `${title(e.section)}, comes with encryption` : placeOf(e),
        r: fuzzyAny(query, e.title, e.keywords ?? []),
      })),
    ]
      .filter((h) => h.r && h.r.match > 0.3)
      .sort((a, b) => (b.r?.match ?? 0) - (a.r?.match ?? 0))
      .slice(0, 12);
  }, [q, encrypted]);

  if (!mine) return null;

  const go = (to: string) => navigate({ t: "settings", section: to }, { replace: true });
  const pick = (to: string) => {
    go(to);
    setQ("");
  };
  const View = VIEWS[active];

  // The list is where the keyboard is when Settings opens: Up and Down move through the sections, a letter starts a search
  // with that letter, and Cmd/Ctrl+F goes to the search field from anywhere in the dialog.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    const el = e.target as HTMLElement;
    // A step's own dialog (a password, a restore) sits over Settings: its keys are its own.
    if (!e.currentTarget.contains(el)) return;
    const field = e.currentTarget.querySelector<HTMLInputElement>(".st-search input");
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (mod && !e.altKey && !e.shiftKey && e.code === "KeyF") {
      e.preventDefault();
      field?.focus();
      field?.select();
      return;
    }
    const item = el.closest<HTMLElement>("[data-section-link]");
    if (!item || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-section-link]")];
      const next = items[items.indexOf(item) + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        next.focus();
        go(next.dataset.sectionLink ?? "general");
      }
    } else if (e.key.length === 1 && /\S/.test(e.key)) field?.focus(); // the letter itself lands in the field
  };

  return (
    <Dialog
      open
      // A press, focus or Escape in a toast is not a close request: the kit's Dialog keeps it open (ui/layer.ts).
      onOpenChange={(o) => !o && closeSettings()}
      dismissible={!q}
      size="xl"
      title="Settings"
      hideTitle
      className="st-dialog"
      bodyClassName="st-dialog-body"
    >
      <div className="st-shell" data-section={active} onKeyDown={onKeyDown}>
        <nav className="st-side" aria-label="Settings sections">
          <SettingsSearch q={q} onChange={setQ} onPick={pick} first={results?.[0]?.key} />
          {results ? (
            <SearchResults results={results} q={q} onPick={pick} />
          ) : (
            <>
              <ul className="st-nav">
                {MAIN.map((s) => (
                  <NavItem key={s.id} id={s.id} title={s.title} icon={s.icon} on={s.id === active} onPick={go} />
                ))}
              </ul>
              <ul className="st-nav st-nav-foot">
                {FOOT.map((s) => (
                  <NavItem key={s.id} id={s.id} title={s.title} icon={s.icon} on={s.id === active} onPick={go} />
                ))}
              </ul>
            </>
          )}
        </nav>
        <div ref={pane} className="st-pane" data-region="settings">
          <div className="st-body">{loaded && painted ? <View key={active} /> : <SectionSkeleton />}</div>
        </div>
      </div>
      <ReauthHost />
    </Dialog>
  );
}

function NavItem({ id, title, icon: Icon, on, onPick }: { id: SectionId; title: string; icon: (typeof SECTIONS)[number]["icon"]; on: boolean; onPick: (id: string) => void }) {
  return (
    <li>
      <button type="button" className={cn("st-nav-item", on && "is-active")} aria-current={on ? "page" : undefined} data-autofocus={on ? "" : undefined} data-section-link={id} onClick={() => onPick(id)}>
        <Icon size={16} strokeWidth={1.75} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{title}</span>
      </button>
    </li>
  );
}

interface SearchHit {
  key: string;
  title: string;
  sub: string;
}

function SettingsSearch({ q, onChange, onPick, first }: { q: string; onChange: (q: string) => void; onPick: (key: string) => void; first?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="st-search">
      <Search size={14} aria-hidden />
      <input
        ref={ref}
        value={q}
        onChange={(e) => onChange(e.currentTarget.value)}
        placeholder="Search settings"
        aria-label="Search settings"
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === "Escape" && q) {
            e.stopPropagation();
            onChange("");
          }
          if (e.key === "Enter" && first) onPick(first);
        }}
      />
      {q ? (
        <button type="button" aria-label="Clear search" onClick={() => (onChange(""), ref.current?.focus())}>
          <X size={12} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

function SearchResults({ results, q, onPick }: { results: SearchHit[]; q: string; onPick: (key: string) => void }) {
  return (
    <ul className="st-results" aria-label="Matching settings">
      {results.length ? (
        results.map((h) => (
          <li key={h.key}>
            <button type="button" className="st-result" onClick={() => onPick(h.key)}>
              <span className="st-result-title">{h.title}</span>
              <span className="st-result-sub">{h.sub}</span>
            </button>
          </li>
        ))
      ) : (
        <li className="st-noresults">No settings match “{q.trim()}”.</li>
      )}
    </ul>
  );
}

function SectionSkeleton() {
  return (
    <div className="st-skeleton" role="status" aria-label="Loading settings">
      <Skeleton width={160} height={24} />
      {Array.from({ length: 4 }, (_, i) => (
        <Skeleton key={i} height={20} />
      ))}
    </div>
  );
}
