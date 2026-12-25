/**
 * Appearance (1.0 brief §2.4): theme (Light, Dark, Midnight, Match system), accent, text size and motion.
 * More options: new pages (font, width, text), writing (spell check, quotes, Markdown), numbers and reading (density,
 * gain and loss colors, contrast, readable font, letter spacing, celebrations). Every change applies at once on this device (device
 * settings) or in this workspace (page defaults, writing behaviour) and persists in Rust.
 */
import { Check } from "lucide-react";
import { useRef, type CSSProperties } from "react";
import type { Accent, DeviceSettings, PageFont, ThemeSetting, VaultSettings } from "@/backend/types";
import { cn } from "@/lib/cn";
import { useSettings } from "@/stores/settings";
import { useWorkspace } from "@/stores/workspace";
import { Button } from "@/ui/Button";
import { Segmented } from "@/ui/Segmented";
import { Switch } from "@/ui/Switch";
import { celebrate, setCelebrationsEnabled } from "@/ui/motion/Celebrate";
import { radioKeys, radioTab } from "@/ui/radioKeys";
import { Block, Fold, Group, Hint, MoreOptions, Row, SectionHeader } from "../parts";

const THEMES: { id: ThemeSetting; name: string }[] = [
  { id: "light", name: "Light" },
  { id: "dark", name: "Dark" },
  { id: "midnight", name: "Midnight" },
  { id: "system", name: "Match system" },
];

export const ACCENTS: { id: Accent; name: string; light: string; dark: string }[] = [
  { id: "graphite", name: "Steel", light: "#2F6EA7", dark: "#87AED6" },
  { id: "iris", name: "Iris", light: "#5E5CE6", dark: "#5E5CE6" },
  { id: "ocean", name: "Ocean", light: "#0B6BDF", dark: "#0B6BDF" },
  { id: "jade", name: "Jade", light: "#0C7D56", dark: "#0C7D56" },
  { id: "amber", name: "Amber", light: "#F5A524", dark: "#F5A524" },
  { id: "ruby", name: "Ruby", light: "#CC3344", dark: "#CC3344" },
  { id: "orchid", name: "Orchid", light: "#A93BBD", dark: "#A93BBD" },
];

const FONTS: { id: PageFont; name: string }[] = [
  { id: "sans", name: "Default" },
  { id: "serif", name: "Serif" },
  { id: "mono", name: "Mono" },
];

const NUMBER_SCHEMES: { id: DeviceSettings["numberColors"]; name: string; note: string }[] = [
  { id: "standard", name: "Standard", note: "Green up, red down" },
  { id: "cvd", name: "Color-blind friendly", note: "Blue up, orange down" },
  { id: "eastasian", name: "East Asian", note: "Red up, green down" },
  { id: "mono", name: "Monochrome", note: "Signs and arrows only" },
];

/**
 * A tiny window drawn from the theme's real tokens (VIS-11): `data-theme-preview` scopes that theme's neutrals
 * (tokens.css) to this element, so each card shows its theme whatever theme the app is in. Only the accent comes from
 * the swatch table, because accents are set on the root.
 */
function Mini({ theme, accent }: { theme: "light" | "dark" | "midnight"; accent: string }) {
  return (
    <span className="st-mini" data-theme-preview={theme} style={{ "--mini-accent": accent } as CSSProperties} aria-hidden>
      <span className="st-mini-side">
        <i className="is-ink" />
        <i className="is-accent" />
        <i />
        <i />
      </span>
      <span className="st-mini-canvas">
        <i className="is-ink" />
        <i />
        <i />
        <i className="is-accent" />
      </span>
    </span>
  );
}

function ThemeCard({ id, name, selected, accent, onPick }: { id: ThemeSetting; name: string; selected: boolean; accent: Accent; onPick: () => void }) {
  const a = ACCENTS.find((x) => x.id === accent) ?? ACCENTS[0];
  return (
    <button type="button" role="radio" aria-checked={selected} tabIndex={radioTab(selected)} className={cn("st-theme", selected && "is-on")} onClick={onPick} data-theme-option={id}>
      <span className="st-theme-preview">
        {id === "system" ? (
          <span className="st-theme-split">
            <Mini theme="light" accent={a.light} />
            <span className="st-theme-split-dark">
              <Mini theme="dark" accent={a.dark} />
            </span>
          </span>
        ) : (
          <Mini theme={id} accent={id === "light" ? a.light : a.dark} />
        )}
        {selected ? (
          <span className="st-theme-check">
            <Check size={12} strokeWidth={3} />
          </span>
        ) : null}
      </span>
      <span className="st-theme-name">{name}</span>
    </button>
  );
}

export function AppearanceSection() {
  const device = useSettings((s) => s.device);
  const vault = useSettings((s) => s.vault) as VaultSettings;
  const setDevice = useSettings((s) => s.setDevice);
  const setVault = useSettings((s) => s.setVault);
  const defaults = useWorkspace((s) => s.workspace?.defaults);
  const setDefaults = useWorkspace((s) => s.setDefaults);
  const partyRef = useRef<HTMLButtonElement>(null);
  if (!device) return null;
  const set = (patch: Partial<DeviceSettings>) => void setDevice(patch);

  const font = FONTS.find((f) => f.id === (defaults?.font ?? "sans")) ?? FONTS[0];
  const newPages = [`${font.name} font`, defaults?.fullWidth ? "full width" : "normal width", defaults?.smallText ? "small text" : ""].filter(Boolean).join(", ");
  const scheme = NUMBER_SCHEMES.find((n) => n.id === device.numberColors) ?? NUMBER_SCHEMES[0];

  return (
    <div>
      <SectionHeader title="Appearance" />

      <Group>
        <Block id="theme">
          <div className="st-themes" role="radiogroup" aria-label="Theme" onKeyDown={radioKeys}>
            {THEMES.map((t) => (
              <ThemeCard key={t.id} id={t.id} name={t.name} selected={device.theme === t.id} accent={device.accent} onPick={() => device.theme !== t.id && set({ theme: t.id })} />
            ))}
          </div>
        </Block>
        <Row id="accent" label="Accent color" description={ACCENTS.find((a) => a.id === device.accent)?.name}>
          <div className="st-swatches" role="radiogroup" aria-label="Accent color" onKeyDown={radioKeys}>
            {ACCENTS.map((a) => {
              const on = device.accent === a.id;
              return (
                <button key={a.id} type="button" role="radio" aria-checked={on} tabIndex={radioTab(on)} aria-label={a.name} title={a.name} className={cn("st-swatch", on && "is-on")} onClick={() => set({ accent: a.id })}>
                  <span className="st-swatch-fill" style={{ ["--sw-l" as string]: a.light, ["--sw-d" as string]: a.dark }}>
                    {on ? <Check size={12} strokeWidth={3} /> : null}
                  </span>
                </button>
              );
            })}
          </div>
        </Row>
        <Row id="text-size" label="Text size">
          <Segmented
            value={device.textSize}
            onValueChange={(v) => set({ textSize: v })}
            options={[
              { value: "s", label: "Smaller" },
              { value: "m", label: "Default" },
              { value: "l", label: "Larger" },
              { value: "xl", label: "Largest" },
            ]}
            aria-label="Text size"
          />
        </Row>
        <Row id="motion" label="Motion">
          <Segmented
            value={device.motion}
            onValueChange={(v) => set({ motion: v })}
            options={[
              { value: "system", label: "Match system" },
              { value: "reduced", label: "Reduced" },
              { value: "full", label: "Full" },
            ]}
            aria-label="Motion"
          />
        </Row>
      </Group>

      <MoreOptions section="appearance" hint="new pages, writing, numbers, reading">
        <Fold id="new-pages" title="New pages" summary={newPages}>
          <Block id="page-font">
            <div className="st-fonts" role="radiogroup" aria-label="Font for new pages" onKeyDown={radioKeys}>
              {FONTS.map((f) => {
                const on = font.id === f.id;
                return (
                  <button key={f.id} type="button" role="radio" aria-checked={on} tabIndex={radioTab(on)} className={cn("st-font", on && "is-on")} data-font={f.id} onClick={() => void setDefaults({ font: f.id })}>
                    <span className="st-font-ag">Ag</span>
                    <span className="st-font-name">{f.name}</span>
                  </button>
                );
              })}
            </div>
          </Block>
          <Row id="full-width" label="Full width" description="Use the whole window, not a reading column.">
            <Switch checked={!!defaults?.fullWidth} onCheckedChange={(v) => void setDefaults({ fullWidth: v })} aria-label="Full width for new pages" />
          </Row>
          <Row id="small-text" label="Small text">
            <Switch checked={!!defaults?.smallText} onCheckedChange={(v) => void setDefaults({ smallText: v })} aria-label="Small text for new pages" />
          </Row>
          <Hint className="st-after">Pages you already have keep their own, in their page options.</Hint>
        </Fold>

        <Fold id="writing" title="Writing" summary={vault.spellcheck ? "Spell check on" : "Spell check off"}>
          <Row id="spellcheck" label="Spell check" description="Uses your system’s dictionary. Nothing is sent.">
            <Switch checked={vault.spellcheck} onCheckedChange={(v) => void setVault({ spellcheck: v })} aria-label="Spell check" />
          </Row>
          <Row id="typography" label="Smart quotes and dashes" description={"\"Straight\" quotes become “curly”, -- becomes —."}>
            <Switch checked={vault.typography} onCheckedChange={(v) => void setVault({ typography: v })} aria-label="Smart quotes and dashes" />
          </Row>
          <Row id="markdown-shortcuts" label="Markdown shortcuts" description="Type # for a heading, - for a list.">
            <Switch checked={vault.markdownShortcuts} onCheckedChange={(v) => void setVault({ markdownShortcuts: v })} aria-label="Markdown shortcuts" />
          </Row>
        </Fold>

        <Fold id="reading" title="Numbers and reading" summary={`${scheme.name} colors`}>
          <Row id="density" label="Density" description="Compact fits more rows on screen.">
            <Segmented value={device.density} onValueChange={(v) => set({ density: v })} options={[{ value: "comfortable", label: "Comfortable" }, { value: "compact", label: "Compact" }]} aria-label="Density" />
          </Row>
          <Block id="number-colors">
            <div className="st-row-label st-block-label">Gain and loss colors</div>
            <div className="st-schemes" role="radiogroup" aria-label="Gain and loss colors" onKeyDown={radioKeys}>
              {NUMBER_SCHEMES.map((s) => {
                const on = device.numberColors === s.id;
                return (
                  <button key={s.id} type="button" role="radio" aria-checked={on} tabIndex={radioTab(on)} className={cn("st-scheme", on && "is-on")} data-numbers-preview={s.id} onClick={() => set({ numberColors: s.id })}>
                    <span className="st-scheme-chips">
                      <span className="st-scheme-chip" data-dir="up">+2.4%</span>
                      <span className="st-scheme-chip" data-dir="down">−1.1%</span>
                    </span>
                    <span className="st-scheme-name">{s.name}</span>
                    <span className="st-scheme-note">{s.note}</span>
                  </button>
                );
              })}
            </div>
          </Block>
          <Row id="contrast" label="Contrast" description="More strengthens borders and quiet text.">
            <Segmented value={device.contrast} onValueChange={(v) => set({ contrast: v })} options={[{ value: "system", label: "Match system" }, { value: "more", label: "More" }]} aria-label="Contrast" />
          </Row>
          <Row id="readable-font" label="Readable font" description="Atkinson Hyperlegible, made for low vision.">
            <Switch checked={device.readableFont} onCheckedChange={(v) => set({ readableFont: v })} aria-label="Readable font" />
          </Row>
          <Row id="letter-spacing" label="Wider letter spacing">
            <Switch checked={device.letterSpacing} onCheckedChange={(v) => set({ letterSpacing: v })} aria-label="Wider letter spacing" />
          </Row>
          <Row id="celebrations" label="Celebrations" description="A quiet check mark when you reach a goal.">
            <Button ref={partyRef} size="sm" variant="ghost" disabled={!vault.celebrations} onClick={() => partyRef.current && celebrate(partyRef.current)}>
              Preview
            </Button>
            <Switch
              checked={vault.celebrations}
              onCheckedChange={(v) => {
                setCelebrationsEnabled(v);
                void setVault({ celebrations: v });
              }}
              aria-label="Celebrations"
            />
          </Row>
        </Fold>
      </MoreOptions>
    </div>
  );
}
