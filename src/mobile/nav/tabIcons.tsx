/**
 * The tab bar's icons (docs/design/LOOK.md §6): Lucide outlines at rest; the selected one is filled, with its detail cut
 * out in the colour of the bar. Drawn here because a fill needs to know which part of the drawing is the body.
 */
import type { ReactNode } from 'react';
import type { TabId } from './routes';

/** [body, detail]: the body is filled when selected, the detail is then a cut. */
const SHAPES: Record<TabId, [body: ReactNode, detail: ReactNode]> = {
  today: [
    <path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
    <path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8" />,
  ],
  tasks: [<circle cx="12" cy="12" r="9.5" />, <path d="m16 9.5-5.2 5.2L8 12" />],
  calendar: [
    <>
      <rect x="3" y="4" width="18" height="17" rx="2.5" />
      <path d="M8 2v3M16 2v3" />
    </>,
    <path d="M3.5 9.5h17" />,
  ],
  money: [
    <path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5" />,
    <path d="M21.5 11H18a2 2 0 0 0 0 4h3.5" />,
  ],
  habits: [
    <>
      <path d="M14 9.5V7a4 4 0 0 1 4-4h1.5a.5.5 0 0 1 .5.5V5a4 4 0 0 1-4 4 4 4 0 0 0-2 .5z" />
      <path d="M4 9a5 5 0 0 1 8 4 5 5 0 0 1-8-4z" />
    </>,
    null,
  ],
  search: [<circle cx="11" cy="11" r="7.5" />, null],
  browse: [
    <path d="M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z" />,
    null,
  ],
};
/** Lines that stay lines in both states. */
const LINES: Partial<Record<TabId, ReactNode>> = {
  habits: <path d="M12 13c0 2 1 3 1 5a5 5 0 0 1-1 3M12 13a4 4 0 0 1 2-3.5M5 21h14" />,
  search: <path d="m21 21-4.4-4.4" />,
  browse: (
    <>
      <path d="M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12" />
      <path d="M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17" />
    </>
  ),
};

export function TabIcon({ tab, on }: { tab: TabId; on: boolean }) {
  const [body, detail] = SHAPES[tab];
  return (
    <svg className="ph-tabicon" data-on={on ? '' : undefined} viewBox="0 0 24 24" width={24} height={24} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <g className="ph-tabicon-body">{body}</g>
      {detail ? <g className="ph-tabicon-cut">{detail}</g> : null}
      {LINES[tab]}
    </svg>
  );
}
