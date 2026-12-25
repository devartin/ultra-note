/**
 * A scrollbar that takes no width: a thin thumb laid over the edge of a scroll area whose own bar is hidden (shell.css
 * `.emp-thumb`). The sidebar's sections and the page itself use it, so a page that grows past the window keeps its right
 * edge, and a long and a short screen end at the same place. Kept in step from the scroll event and one ResizeObserver,
 * through attributes and a transform, never through React.
 */
import { useCallback, useEffect, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { cn } from "@/lib/cn";

/** How long the thumb stays after the last scroll (`data-live`). */
const LINGER_MS = 900;

export function ScrollThumb({ scrollRef, className, onSync }: { scrollRef: RefObject<HTMLElement | null>; className?: string; /** Told where the area stands, after every scroll and change of size. */ onSync?: (top: number, over: number) => void }) {
  const thumb = useRef<HTMLDivElement>(null);
  const grab = useRef<{ y: number; top: number } | null>(null);
  const told = useRef(onSync);
  told.current = onSync;
  const sync = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !thumb.current) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const over = scrollHeight - clientHeight;
    told.current?.(scrollTop, over);
    const h = over > 2 ? Math.max(28, (clientHeight * clientHeight) / scrollHeight) : 0;
    thumb.current.style.height = `${h}px`;
    thumb.current.style.transform = `translateY(${over > 2 ? (scrollTop / over) * (clientHeight - h) : 0}px)`;
  }, [scrollRef]);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // What is inside may be exchanged as a whole (a route change): its boxes are watched anew each time.
    const ro = new ResizeObserver(sync);
    const watch = () => {
      ro.disconnect();
      ro.observe(el);
      for (const child of el.children) ro.observe(child);
    };
    const mo = new MutationObserver(watch);
    mo.observe(el, { childList: true });
    watch();
    let still = 0;
    const onScroll = () => {
      sync();
      thumb.current?.setAttribute("data-live", "");
      window.clearTimeout(still);
      still = window.setTimeout(() => thumb.current?.removeAttribute("data-live"), LINGER_MS);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
      window.clearTimeout(still);
      el.removeEventListener("scroll", onScroll);
    };
  }, [scrollRef, sync]);
  const onMove = (e: ReactPointerEvent) => {
    const el = scrollRef.current;
    if (!grab.current || !el || !thumb.current) return;
    const track = el.clientHeight - thumb.current.offsetHeight;
    if (track > 0) el.scrollTop = grab.current.top + ((e.clientY - grab.current.y) / track) * (el.scrollHeight - el.clientHeight);
  };
  return (
    <div
      ref={thumb}
      className={cn("emp-thumb", className)}
      aria-hidden
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        grab.current = { y: e.clientY, top: scrollRef.current?.scrollTop ?? 0 };
      }}
      onPointerMove={onMove}
      onPointerUp={() => (grab.current = null)}
      onPointerCancel={() => (grab.current = null)}
      // The thumb lies beside the area, not in it: the wheel goes on working over it.
      onWheel={(e) => scrollRef.current?.scrollBy({ top: e.deltaY })}
    />
  );
}
