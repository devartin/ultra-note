/* Dev-only gallery sections for docs/design/LOOK.md: planes and edges, type, a calm screen, keys, money, icons, motion. */
import { Filter, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useState, type ReactNode } from "react";
import { money } from "@/lib/money";
import { Amount } from "./Amount";
import { Badge } from "./Badge";
import { Button, type ButtonVariant } from "./Button";
import { Checkbox } from "./Checkbox";
import { Delta } from "./Delta";
import { IconButton } from "./IconButton";
import { IconPickerPanel } from "./IconPickerPanel";
import EMOJI_MAP from "./icons/emoji-map.json";
import { Glyph, PageGlyph } from "./icons/Icon";
import { PAGE_ICON_GROUPS } from "./icons/pageIcons";
import { Kbd } from "./Kbd";
import { CLASSES, REGISTER } from "./motion/register";
import { RollingNumber } from "./motion/RollingNumber";
import { Progress } from "./Progress";
import { Section } from "./Section";
import { Tabs } from "./Tabs";
import { Text } from "./Text";

function GSection({ id, title, lead, children }: { id: string; title: string; lead?: string; children: ReactNode }) {
  return (
    <section id={id} className="flex flex-col gap-5 scroll-mt-20">
      <div className="flex flex-col gap-1">
        <Text v="h2">{title}</Text>
        {lead ? (
          <Text v="body" tone="secondary" className="max-w-[680px]">
            {lead}
          </Text>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function Label({ children }: { children: ReactNode }) {
  return (
    <Text v="small" tone="tertiary">
      {children}
    </Text>
  );
}

/* ─────────────── Light and colour ─────────────── */
const PLANES: [string, string][] = [
  ["--bg-floor", "Floor, welcome"],
  ["--bg-window", "Chassis"],
  ["--bg-well", "Well"],
  ["--bg-canvas", "Sheet"],
  ["--bg-raised", "Raised"],
  ["--bg-raised-hover", "Hover"],
  ["--bg-raised-press", "Pressed"],
  ["--bg-overlay", "Float"],
];
const EDGES: [string, string, string][] = [
  ["sheet", "--bg-canvas", "the page"],
  ["well", "--bg-well", "type into it"],
  ["field", "--bg-field", "a text field"],
  ["raised", "--bg-raised", "press it"],
  ["pressed", "--bg-raised-press", "held or done"],
  ["accent", "--accent-solid", "the one key"],
  ["float", "--bg-overlay", "summoned"],
];
const CONTENT = ["blue", "teal", "green", "amber", "coral", "rose", "slate"] as const;

/** A patch of one plane, with one edge. */
function Swatch({ className, bg, edge }: { className: string; bg: string; edge?: string }) {
  return <span className={className} style={{ background: bg, boxShadow: edge ? `var(--edge-${edge})` : undefined }} />;
}

export function MaterialsSection() {
  return (
    <GSection id="materials" title="Light and colour" lead="Light comes from above: what you type into is cut in, what you press stands proud, what is done goes back down. Colour is for the person’s own things.">
      <div className="grid grid-cols-8 gap-3">
        {PLANES.map(([v, l]) => (
          <div key={v} className="flex flex-col gap-1.5">
            <Swatch className="block h-12 rounded-md" bg={`var(${v})`} edge="line-strong" />
            <Text v="small">{l}</Text>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-5">
        {EDGES.map(([e, bg, l]) => (
          <div key={e} className="flex flex-col gap-2">
            <Swatch className="block h-14 rounded-lg" bg={`var(${bg})`} edge={e} />
            <Text v="small" tone="tertiary">
              {e}, {l}
            </Text>
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-5">
        {CONTENT.map((c) => (
          <div key={c} className="flex flex-col items-start gap-2">
            <span className="flex w-full gap-1 h-6">
              <Swatch className="flex-1 rounded-xs" bg={`var(--c-${c})`} />
              <Swatch className="flex-1 rounded-xs" bg={`color-mix(in srgb, var(--c-${c}) var(--tint-later), var(--bg-well))`} />
              <Swatch className="flex-1 rounded-xs" bg={`color-mix(in srgb, var(--c-${c}) var(--tint-past), var(--bg-well))`} />
            </span>
            <span className="emp-tag" style={{ ["--tag-fg" as string]: `var(--c-${c}-text)`, ["--tag-bg" as string]: `var(--c-${c}-wash)` }}>
              {c}
            </span>
            <Progress value={0.62} color={`var(--c-${c})`} />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-4">
        <Text v="ui" tone="now">
          5 days late
        </Text>
        <Badge tone="now">Over by $2.37</Badge>
        <Badge tone="gain">Paid</Badge>
        <Badge tone="warning">Near the limit</Badge>
        <Badge tone="accent">New</Badge>
        <Badge tone="solid">3</Badge>
        <Badge>Draft</Badge>
        <Badge tone="outline">Private</Badge>
      </div>
      <div className="flex flex-col w-[640px] rounded-lg bg-canvas">
        <div className="emp-row" data-interactive="">
          <Checkbox checked shape="round" aria-label="Done" />
          <span className="flex-1 text-tertiary">Finalize homepage copy with Maya</span>
          <Text v="ui" tone="tertiary">9:30 AM</Text>
        </div>
        <div className="emp-row" data-current="">
          <Checkbox shape="round" aria-label="Copy review" />
          <span className="flex-1">Copy review</span>
          <Text v="ui" tone="tertiary">until 11:15 AM</Text>
        </div>
        <div className="emp-row" data-interactive="">
          <Checkbox shape="round" aria-label="Review drafts" />
          <span className="flex-1">Review case-study drafts</span>
          <Text v="ui" tone="tertiary">Website relaunch</Text>
        </div>
      </div>
    </GSection>
  );
}

/* ─────────────── Type ─────────────── */
export function TypeSection() {
  const rows: [Parameters<typeof Text>[0]["v"], string, string][] = [
    ["doctitle", "doctitle 28/36 600", "Lisbon in March"],
    ["hero", "hero 40/44 600", "$217,016"],
    ["title", "title 20/28 600", "Money"],
    ["figure", "figure 28/36 600", "4.7 months"],
    ["lede", "lede 14/20 400", "33 minutes left in Copy review, then free until 3:30"],
    ["h1", "h1 20/28 600", "Pay the quarterly estimate by Jan 15"],
    ["h2", "h2 20/28 600", "Pay the quarterly estimate by Jan 15"],
    ["section", "section 15/20 600", "Budget"],
    ["body", "body 14/20 400", "Pay the quarterly estimate by Jan 15"],
    ["doc", "doc 16/26 400", "Pay the quarterly estimate by Jan 15"],
    ["ui", "ui 13/20 400", "Pay the quarterly estimate by Jan 15"],
    ["small", "small 12/16 400", "Pay the quarterly estimate by Jan 15"],
    ["micro", "micro 12/16 500", "Pay the quarterly estimate by Jan 15"],
    ["mono", "mono 13/20", "=SUM(B2:B14)"],
  ];
  return (
    <GSection id="type" title="Type" lead="One face, the system’s own. 400 for text, 500 for controls and row titles, 600 for headings, figures and the current item.">
      <div data-area="money" className="flex flex-col">
        {rows.map(([v, spec, sample]) => (
          <div key={v} className="grid grid-cols-[200px_1fr] items-baseline gap-4 py-2 border-b border-subtle">
            <Label>{spec}</Label>
            <Text v={v} as="span">
              {sample}
            </Text>
          </div>
        ))}
      </div>
    </GSection>
  );
}

/* ─────────────── A calm screen ─────────────── */
const BILLS: [string, string, string, boolean][] = [
  ["Rent, Parkside Residences", "Dec 1", "$2,150.00", false],
  ["Metro Transit pass", "Dec 1", "$98.00", false],
  ["Harbor CU auto loan", "Nov 24", "$345.00", true],
];

/** Section 0 of ALMANAC.md as one screen: one figure, one key, three regions; the rest is one step away. */
export function CalmSection() {
  const [tab, setTab] = useState("overview");
  return (
    <GSection id="calm" title="A calm screen, full power" lead="At rest: what this is for, the one thing that matters now, one key. Row actions come in on hover and focus, the rest lives in More.">
      <div data-area="money" className="flex flex-col gap-9 border border-default p-10 rounded-lg">
        <div className="flex items-end gap-8 border-b border-default">
          <h2 className="t-app pb-2">Money</h2>
          <Tabs
            plain
            value={tab}
            onValueChange={setTab}
            aria-label="Money sections"
            items={[
              { value: "overview", label: "Overview" },
              { value: "transactions", label: "Transactions", count: 12 },
              { value: "budget", label: "Budget" },
              { value: "accounts", label: "Accounts" },
            ]}
          />
          <div className="ml-auto flex items-center gap-2 pb-2">
            <Button size="sm" icon={Upload}>
              Import
            </Button>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <Amount role="hero" value={money(1342)} />
          <Text v="lede" tone="secondary">
            left to spend, $335 a day for the 4 days to go
          </Text>
        </div>
        <div className="grid grid-cols-2 gap-8">
          <Section title="Budget" summary="$3,538 of $4,880" action={<Button variant="link">All 8</Button>}>
            {(
              [
                ["Utilities", 1, "$2 over", true],
                ["Groceries", 0.68, "$219 left", false],
                ["Household", 0.66, "$37 left", false],
              ] as const
            ).map(([n, v, l, over]) => (
              <div key={n} className="emp-row">
                <span className="w-24">{n}</span>
                <Progress size={8} value={v} color={over ? "var(--now)" : undefined} className="flex-1" />
                <span className={over ? "w-20 text-right text-now-text" : "w-20 text-right text-secondary"}>{l}</span>
              </div>
            ))}
          </Section>
          <Section title="Next bills" summary="$2,593 this week">
            {BILLS.map(([n, d, a, late]) => (
              <div key={n} className="emp-row" tabIndex={0}>
                <span className={late ? "w-14 text-now-text" : "w-14 text-secondary"}>{d}</span>
                <span className="flex-1 truncate">{n}</span>
                <span className="emp-reveal-actions">
                  <IconButton icon={Pencil} label="Edit" size="xs" />
                </span>
                <span className="tabular">{a}</span>
              </div>
            ))}
          </Section>
        </div>
        <table className="emp-data">
          <thead>
            <tr>
              <th>Payee</th>
              <th>Category</th>
              <th>Date</th>
              <th data-num>Amount</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["Blue Bottle Coffee", "Dining out", "Nov 26", "\u2212$6.25"],
              ["Trader Joe\u2019s", "Groceries", "Nov 25", "\u2212$84.17"],
              ["Northwind payroll", "Income", "Nov 24", "$3,120.00"],
            ].map((r) => (
              <tr key={r[0]} data-interactive>
                <td>{r[0]}</td>
                <td className="text-secondary">{r[1]}</td>
                <td className="text-secondary">{r[2]}</td>
                <td data-num>{r[3]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </GSection>
  );
}

/* ─────────────── Keys ─────────────── */
const STATES = [
  ["Rest", undefined],
  ["Hover", "hover"],
  ["Pressed", "press"],
  ["Focus", "focus"],
  ["Disabled", "disabled"],
] as const;

export function StateMatrix() {
  const rows: [string, ButtonVariant, ReactNode, typeof Plus | undefined][] = [
    ["Primary, the ink key", "primary", "New entry", Plus],
    ["Secondary, the quiet key", "secondary", "Import", Upload],
    ["Ghost", "ghost", "Rules", Filter],
    ["Destructive", "destructive", "Delete", Trash2],
  ];
  const force = (s: (typeof STATES)[number][1]) =>
    s === "hover" ? { "data-force": "hover" } : s === "press" ? { "data-pressing": "" } : s === "focus" ? { "data-force": "focus" } : {};
  return (
    <div className="grid grid-cols-[170px_repeat(5,1fr)] items-center gap-y-4 gap-x-2">
      <span />
      {STATES.map(([l]) => (
        <Label key={l}>{l}</Label>
      ))}
      {rows.map(([label, v, text, Icon]) => (
        <Row4 key={label} label={label}>
          {STATES.map(([l, s]) => (
            <div key={l}>
              <Button variant={v} icon={Icon} disabled={s === "disabled"} {...(force(s) as object)}>
                {text}
              </Button>
            </div>
          ))}
        </Row4>
      ))}
      <Row4 label="Icon">
        {STATES.map(([l, s]) => (
          <div key={l} className="flex gap-2">
            <IconButton variant="secondary" icon={Pencil} label="Edit" noTooltip disabled={s === "disabled"} {...(force(s) as object)} />
            <IconButton variant="ghost" icon={Plus} label="Add" noTooltip disabled={s === "disabled"} {...(force(s) as object)} />
          </div>
        ))}
      </Row4>
    </div>
  );
}

function Row4({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <Text v="ui" tone="secondary">
        {label}
      </Text>
      {children}
    </>
  );
}

export function KeycapExtras() {
  return (
    <div className="grid grid-cols-2 gap-8">
      <div className="flex flex-col gap-3">
        <Text v="section">Kbd chips</Text>
        <Text v="ui" tone="secondary">
          Outlined chips where shortcuts are the subject; plain text inside menus, keys, fields and tooltips. A chip goes down for 120ms only when its exact shortcut fires outside a text field: press Ctrl K here. Typing never moves one.
        </Text>
        <div className="flex items-center gap-4">
          <Kbd keys="mod+k" />
          <Kbd keys="mod+shift+l" />
          <Kbd keys="esc" />
          <Button variant="primary" kbd="mod+enter">
            Save
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <Text v="section">Depth budget</Text>
        <Text v="ui" tone="secondary">
          One ink key per view, quiet keys for the rest, an ink wash for ghosts. Press is scale .98 in 100ms, and it comes back in 100ms. Only what floats has a shadow; nothing lifts, glows or tilts on hover.
        </Text>
      </div>
    </div>
  );
}

/* ─────────────── Money ─────────────── */
export function MoneySection() {
  const [n, setN] = useState(1342);
  return (
    <GSection
      id="money"
      title="Money, set like a statement"
      lead="Tabular Plex figures, the currency symbol at full size, a true minus before the symbol, no parentheses. One hero per view. Deltas are written as text; colour appears only on deltas and over-budget amounts."
    >
      <div className="grid grid-cols-3 gap-8">
        <div className="flex flex-col gap-1">
          <Text v="ui" tone="secondary">
            Net worth
          </Text>
          <Amount role="hero" value={money("243279.18")} />
          <Text v="ui" className="flex gap-2">
            <Delta money={money("65905")} percent={0.372} />
            <span className="text-secondary">past year</span>
          </Text>
        </div>
        <div className="flex flex-col gap-1">
          <Text v="ui" tone="secondary">
            Checking, exact balance
          </Text>
          <Amount role="hero" exact value={money("4218.37")} />
          <Text v="ui" tone="secondary">
            Superscript cents at 0.55em in secondary ink
          </Text>
        </div>
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-0.5">
            <Text v="small" tone="secondary">
              Left to assign
            </Text>
            <Amount role="lg" value={money("1342")} />
          </div>
          <div className="flex flex-col gap-0.5">
            <Text v="small" tone="secondary">
              Effective tax rate
            </Text>
            <Text v="h2" tabular>
              16%
            </Text>
            <Text v="small">
              <Delta points={1.2} digits={1} invert label="vs 2025" />
            </Text>
          </div>
        </div>
      </div>
      <div className="flex flex-col">
        {[
          ["Whole Foods", "-84.17", "Groceries"],
          ["Payroll", "4210.00", "Income"],
          ["Rent", "-2150.00", "Housing"],
          ["Total", "1975.83", ""],
        ].map(([who, amt, cat]) => (
          <div key={who} className="grid grid-cols-[1fr_160px_120px] items-center h-9 border-b border-default">
            <Text v="body">{who}</Text>
            <Text v="small" tone="secondary">
              {cat}
            </Text>
            <Amount role="row" total={who === "Total"} align="end" className="text-right" value={money(amt)} />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-6">
        <Text v="ui" tone="secondary">
          A number rolls only after your own edit:
        </Text>
        <Button variant="secondary" onClick={() => setN((v) => v + 125)}>
          Add 125
        </Button>
        <Text v="h2" tabular>
          <RollingNumber value={n} format={(x) => x.toLocaleString("en-US")} />
        </Text>
      </div>
    </GSection>
  );
}

/* ─────────────── Icons ─────────────── */
/** A legacy emoji icon from stored data (read from the map so no emoji literal lives in UI source). */
const LEGACY_ROCKET = Object.keys(EMOJI_MAP).find((k) => (EMOJI_MAP as Record<string, string>)[k] === "rocket") ?? "";

export function IconsSection() {
  const [pick, setPick] = useState<string>("plane");
  return (
    <GSection
      id="icons"
      title="One monochrome glyph language"
      lead="Curated Lucide only, always absoluteStrokeWidth: 16px at 1.25 in rows and the sidebar, 14px inline, 40px at 1.75 in the page header. Secondary ink in chrome, ink in the header. No emoji anywhere: legacy emoji icons render through the emoji map; unmapped ones show nothing in a header and a neutral file glyph in lists."
    >
      <div className="grid grid-cols-[1fr_340px] gap-8 items-start">
        <div className="flex flex-col gap-6">
          <div className="flex items-end gap-8">
            <div className="flex flex-col gap-2 items-start">
              <PageGlyph icon={{ t: "lucide", v: pick }} context="header" />
              <Label>header 40 @ 1.75</Label>
            </div>
            <div className="flex flex-col gap-2 items-start">
              <span className="flex items-center gap-2 h-7">
                <PageGlyph icon={{ t: "lucide", v: pick }} context="row" />
                <Text v="body">Lisbon in March</Text>
              </span>
              <Label>row 16 @ 1.25</Label>
            </div>
            <div className="flex flex-col gap-2 items-start">
              <span className="flex items-center gap-2 h-7">
                <PageGlyph icon={{ t: "emoji", v: LEGACY_ROCKET }} context="row" />
                <Text v="body">Legacy emoji, mapped</Text>
              </span>
              <span className="flex items-center gap-2 h-7">
                <PageGlyph icon={null} context="row" />
                <Text v="body">No icon</Text>
              </span>
            </div>
          </div>
          {PAGE_ICON_GROUPS.slice(0, 3).map((g) => (
            <div key={g.id} className="flex flex-col gap-2">
              <Label>{g.label}</Label>
              <div className="flex flex-wrap gap-3 text-secondary">
                {g.icons.map((i) => (
                  <Glyph key={i.name} name={i.name} context="row" size={18} aria-label={i.name} />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="emp-popover">
          <IconPickerPanel value={pick} onSelect={setPick} />
        </div>
      </div>
    </GSection>
  );
}

/* ─────────────── Motion register ─────────────── */
export function MotionLab() {
  return (
    <GSection
      id="motion"
      title="Motion register"
      lead="Motion is earned. The more often something happens, the less it moves. Every animation belongs to one class; the register test fails when an entry leaves its budget. Only three moments get a scene."
    >
      <div className="grid grid-cols-4 gap-6">
        {(Object.keys(CLASSES) as (keyof typeof CLASSES)[]).map((c) => (
          <div key={c} className="flex flex-col gap-2">
            <Text v="section">
              {c} {CLASSES[c].label}
            </Text>
            <Text v="small" tone="secondary">
              in ≤ {CLASSES[c].maxIn}ms, out ≤ {CLASSES[c].maxOut}ms
            </Text>
            <div className="flex flex-col">
              {Object.entries(REGISTER)
                .filter(([, e]) => e.cls === c)
                .map(([k, e]) => (
                  <div key={k} className="flex justify-between gap-2 py-1 border-b border-default">
                    <Text v="ui">{k}</Text>
                    <Text v="ui" tone="tertiary" tabular>
                      {e.in}ms
                    </Text>
                  </div>
                ))}
            </div>
          </div>
        ))}
      </div>
    </GSection>
  );
}
