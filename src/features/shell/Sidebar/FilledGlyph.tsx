/**
 * The glyph of the current place, filled in (LOOK.md §6): the shape in full ink with its detail cut out in the row's own
 * colour. Drawn on the same 24 grid as the Lucide outline it stands in for, so nothing moves when a row becomes current.
 * A glyph without a filled drawing (a line has nothing to fill) stays an outline in full ink.
 */
import { Calendar, ChartPie, CircleCheck, House, ReceiptText, Sheet, Wallet } from "lucide-react";
import type { ComponentType, ReactNode } from "react";

type Glyph = ComponentType<{ "aria-hidden"?: boolean }>;

const cut = { stroke: "var(--sb-on)", fill: "none" } as const;

const DRAWN = new Map<unknown, ReactNode>([
  [
    House,
    <>
      <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M9.75 21.5v-7.25h4.5v7.25" {...cut} />
    </>,
  ],
  [
    Calendar,
    <>
      <path d="M8 2v4M16 2v4" />
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M4.5 9.5h15" {...cut} />
    </>,
  ],
  [
    Wallet,
    <>
      <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2" fill="none" />
      <path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1H5a2 2 0 0 1-2-2z" />
      <path d="M6 6.9h11" {...cut} />
      <path d="M17.5 14h.01" {...cut} strokeWidth={3} />
    </>,
  ],
  [
    ChartPie,
    <>
      <path d="M21.21 15.89A10 10 0 1 1 8 2.83V14z" transform="translate(0 .1)" />
      <path d="M21 11.5A9 9 0 0 0 12.5 3v8.5z" />
    </>,
  ],
  [
    ReceiptText,
    <>
      <path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2l-2 1-2-1-2 1-2-1-2 1-2-1-2 1z" />
      <path d="M8 8h8M8 12h8M8 16h5" {...cut} />
    </>,
  ],
  [
    CircleCheck,
    <>
      <circle cx="12" cy="12" r="10" />
      <path d="m8.5 12.2 2.4 2.4 4.6-4.8" {...cut} />
    </>,
  ],
  [
    Sheet,
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M4 9h16M4 15h16M9.5 9.5V20" {...cut} />
    </>,
  ],
]);

export function FilledGlyph({ icon: Icon }: { icon: Glyph }) {
  const drawn = DRAWN.get(Icon);
  if (!drawn) return <Icon aria-hidden />;
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {drawn}
    </svg>
  );
}
