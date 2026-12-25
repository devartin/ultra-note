/**
 * Loading skeletons for route content (§5.10): used as Suspense fallbacks by routes.tsx and as the resting state of
 * placeholder entry components until their feature owners replace them. Layout mirrors the real screens so the
 * crossfade to content (160ms) does not jump.
 */
import { Skeleton, SkeletonText } from "@/ui/Skeleton";
import { cn } from "@/lib/cn";

export type RouteSkeletonVariant = "doc" | "table" | "dashboard" | "grid" | "list" | "calendar" | "settings";

export interface RouteSkeletonProps {
  variant?: RouteSkeletonVariant;
  /** Accessible label, e.g. "Loading page". */
  label?: string;
  className?: string;
}

export function RouteSkeleton({ variant = "doc", label = "Loading", className }: RouteSkeletonProps) {
  return (
    <div className={cn("emp-route-skeleton", className)} data-variant={variant} role="status" aria-live="polite" aria-label={label}>
      {variant === "doc" ? <DocSkeleton /> : null}
      {variant === "table" ? <TableSkeleton /> : null}
      {variant === "dashboard" ? <DashboardSkeleton /> : null}
      {variant === "grid" ? <GridSkeleton /> : null}
      {variant === "list" ? <ListSkeleton /> : null}
      {variant === "calendar" ? <CalendarSkeleton /> : null}
      {variant === "settings" ? <SettingsSkeleton /> : null}
    </div>
  );
}

/** The band every app opens with (PageBand.tsx): the title and the groove its tabs stand in, on one 60px line. */
function BandSkeleton({ title = 72, tabs }: { title?: number; tabs?: boolean }) {
  return (
    <div className="flex h-[var(--page-band)] max-w-[var(--page-wide)] items-center gap-5">
      <Skeleton width={title} height={18} />
      {tabs ? <span className="h-8 w-[370px] max-w-full rounded-md bg-well shadow-well" /> : null}
    </div>
  );
}

/** Rows under a section head. */
function SectionSkeleton({ rows, head = 110 }: { rows: number; head?: number }) {
  return (
    <div className="min-w-0">
      <div className="flex h-7 items-center">
        <Skeleton width={head} height={12} />
      </div>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex h-[var(--row-list)] items-center">
          <Skeleton width={`${46 - ((i * 11) % 20)}%`} height={10} />
          <Skeleton width={56} height={10} className="ml-auto" />
        </div>
      ))}
    </div>
  );
}

function DocSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[calc(var(--page-reading)+2*var(--page-gutter))] px-[var(--page-gutter)] pt-16">
      <Skeleton width="58%" height={28} />
      <div className="mt-8 flex flex-col gap-6">
        <SkeletonText lines={3} />
        <SkeletonText lines={2} />
        <SkeletonText lines={4} />
      </div>
    </div>
  );
}

function TableSkeleton() {
  return (
    <div className="w-full px-[var(--page-gutter)]">
      <BandSkeleton title={220} tabs />
      <div className="mt-4">
        {Array.from({ length: 10 }, (_, r) => (
          <div key={r} className="flex h-9 items-center gap-6 border-b border-subtle">
            <Skeleton width={r === 0 ? 90 : 180 - ((r * 37) % 70)} height={10} />
            <Skeleton width={70} height={10} />
            <Skeleton width={110 - ((r * 13) % 40)} height={10} />
            <Skeleton width={56} height={10} className="ml-auto" />
          </div>
        ))}
      </div>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="w-full px-[var(--page-gutter)]">
      <BandSkeleton tabs />
      <div className="max-w-[var(--page-wide)]">
        <Skeleton width={240} height={32} className="mt-6" />
        <Skeleton width="100%" height={190} className="mt-5" />
        <div className="mt-9">
          <SectionSkeleton rows={5} />
        </div>
      </div>
    </div>
  );
}

function GridSkeleton() {
  return (
    <div className="flex h-full w-full flex-col">
      <div className="flex h-8 items-center gap-2 border-b border-subtle px-3">
        <Skeleton width={48} height={14} />
        <Skeleton width="40%" height={14} />
      </div>
      <div className="flex-1 overflow-hidden" />
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="w-full px-[var(--page-gutter)]">
      <BandSkeleton title={110} />
      <div className="mt-4 max-w-[var(--page-wide)]">
        <SectionSkeleton rows={7} />
      </div>
    </div>
  );
}

function CalendarSkeleton() {
  return (
    <div className="w-full px-[var(--page-gutter)]">
      <BandSkeleton title={210} />
      <div className="mt-5 grid grid-cols-7">
        {Array.from({ length: 35 }, (_, i) => (
          <div key={i} className="h-[96px] border-b border-subtle p-2">
            <Skeleton width={18} height={10} />
            {i % 4 === 1 ? <Skeleton width="80%" height={12} className="mt-3" /> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function SettingsSkeleton() {
  return (
    <div className="flex h-full w-full">
      <div className="w-[220px] flex-none border-r border-subtle p-4">
        {Array.from({ length: 9 }, (_, i) => (
          <Skeleton key={i} width={`${70 - ((i * 9) % 30)}%`} height={12} className="mb-4" />
        ))}
      </div>
      <div className="flex-1 px-12 pt-12">
        <Skeleton width={200} height={24} />
        <div className="mt-8 flex flex-col gap-6">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="flex items-center gap-4">
              <div className="flex-1">
                <Skeleton width={160} height={12} />
                <Skeleton width={260} height={10} className="mt-2" />
              </div>
              <Skeleton width={120} height={28} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default RouteSkeleton;
