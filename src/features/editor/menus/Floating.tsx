/**
 * Floating panel anchored to a virtual rect (caret, selection, node view control). floating-ui flip/shift, fixed
 * strategy, an opaque layer-1 surface. Motion (1.0 brief §4, register menuOpen / keyboardOverlay): opened with the
 * pointer it grows from its anchor, .98 → 1 + fade in 120ms with no travel; opened by typing (/ or @) or another key it
 * is there at once; under reduced motion it never moves (motion's animations are instant). Exit: 80ms fade.
 *
 * The first visible frame is already in its final place: the panel stays invisible until floating-ui has positioned
 * it and measured it once more in the next frame (the anchor can still move in the frame it opens), and the
 * content-size observer skips its initial notification, which used to move the panel again after it had appeared. The
 * pointer entrance starts at that first visible frame, so all of its 120ms is seen.
 * Closes on outside pointer down and Esc when `onClose` is given. A panel that had the focus gives it back to where it
 * came from, unless it went somewhere else already: never to nowhere, where neither typing nor undo does anything.
 */
import { autoUpdate, flip, offset, shift, size, useFloating, type Placement } from '@floating-ui/react';
import { AnimatePresence, m } from 'motion/react';
import { createPortal } from 'react-dom';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/cn';
import { inNewerLayer, inToaster, inTopLayer, useInOverlay } from '@/ui/layer';
import { motionSeconds, REGISTER } from '@/ui/motion/register';
import { ease } from '@/ui/motion/tokens';

export type RectLike = { x: number; y: number; width: number; height: number };

export interface FloatingProps {
  open: boolean;
  /** Static rect or a function re-evaluated on scroll/resize. */
  anchor: RectLike | (() => RectLike | null) | null;
  /** Element whose scroll containers should update the position. */
  context?: Element | null;
  placement?: Placement;
  offsetPx?: number;
  onClose?: () => void;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
  /** Don't steal focus / close on outside clicks (suggestion menus driven by the editor). */
  passive?: boolean;
  maxHeight?: number;
  role?: string;
  ariaLabel?: string;
  zIndex?: number;
  /** Keep the panel at least this wide. */
  minWidth?: number;
}

function toDomRect(r: RectLike): DOMRect {
  return new DOMRect(r.x, r.y, r.width, r.height);
}

export function Floating({ open, anchor, context, placement = 'bottom-start', offsetPx = 6, onClose, className, style, children, passive, maxHeight = 480, role, ariaLabel, zIndex = 40, minWidth }: FloatingProps) {
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  // In a sheet, side peek or dialog (z 60) the panel lifts above it, keeping the order between panels (ui/layer.ts:
  // floating content in overlays sits at z 70).
  const z = useInOverlay() ? zIndex + 30 : zIndex;
  const { refs, floatingStyles, placement: final, isPositioned, update } = useFloating({
    open,
    placement,
    strategy: 'fixed',
    middleware: [
      offset(offsetPx),
      flip({ padding: 8, fallbackAxisSideDirection: 'end' }),
      shift({ padding: 8 }),
      size({
        padding: 8,
        apply({ availableHeight, elements }) {
          elements.floating.style.maxHeight = `${Math.max(120, Math.min(maxHeight, availableHeight))}px`;
        },
      }),
    ],
    // Scroll, window resize and content resize keep it anchored. The content observer is our own so that its initial
    // notification (sent on observe) does not recompute and move a panel that is already on screen.
    whileElementsMounted: (ref, floating, update) => {
      const stop = autoUpdate(ref, floating, update, { animationFrame: false, elementResize: false });
      let first = true;
      const ro = new ResizeObserver(() => {
        if (first) {
          first = false;
          return;
        }
        update();
      });
      ro.observe(floating);
      return () => {
        stop();
        ro.disconnect();
      };
    },
  });

  // Shown only once its position has been measured again in the next frame: in the frame a menu opens its anchor can
  // still move (the editor scrolls the caret into view, a placeholder goes away), and the first visible frame must
  // already be in the final place (no jump after it appears). One frame, once per opening: never a loop.
  const [settled, setSettled] = useState(false);
  useLayoutEffect(() => {
    if (!open) setSettled(false);
  }, [open]);
  useEffect(() => {
    if (!open || !isPositioned || settled) return;
    const id = requestAnimationFrame(() => {
      update();
      setSettled(true);
    });
    return () => cancelAnimationFrame(id);
  }, [open, isPositioned, settled, update]);

  // Opened by typing or another key (data-input=keyboard, MotionProvider): no entrance animation.
  const instant = useMemo(() => (open ? typeof document !== 'undefined' && document.documentElement.getAttribute('data-input') === 'keyboard' : false), [open]);

  // Read while rendering: a field in the panel takes the focus as the panel mounts, before any effect runs.
  const cameFrom = useRef<Element | null>(null);
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) cameFrom.current = document.activeElement;
  wasOpen.current = open;
  useEffect(() => {
    if (!open || passive) return;
    return () => {
      const back = cameFrom.current;
      const give = () => {
        const at = document.activeElement;
        if ((!at || at === document.body) && back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true });
      };
      // At once when the panel is gone at once (opened by a key), and after its fade when the pointer opened it.
      requestAnimationFrame(give);
      setTimeout(give, REGISTER.menuOpen.out + 40);
    };
  }, [open, passive]);

  useLayoutEffect(() => {
    if (!open) return;
    refs.setPositionReference({
      getBoundingClientRect: () => {
        const a = anchorRef.current;
        const r = typeof a === 'function' ? a() : a;
        return toDomRect(r ?? { x: 0, y: 0, width: 0, height: 0 });
      },
      contextElement: context ?? undefined,
    });
  }, [open, refs, context]);

  useEffect(() => {
    if (!open || passive || !onClose) return;
    const down = (e: PointerEvent) => {
      const f = refs.floating.current;
      if (f && e.target instanceof Node && f.contains(e.target)) return;
      // Another editor menu, or a toast (r4-sh-focus d): not a press outside this one (ui/layer.ts).
      if (inTopLayer(e.target)) return;
      onClose();
    };
    const key = (e: KeyboardEvent) => {
      // Escape from a layer opened over the panel (the Command palette, Settings) is that layer's (ui/layer.ts).
      // A focused toast keeps its own Escape (it dismisses that toast).
      if (e.key === 'Escape' && !inNewerLayer(refs.floating.current, e.target) && !inToaster(e.target)) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
    };
  }, [open, passive, onClose, refs]);

  // The entrance starts when the panel becomes visible (positioned and settled), not when it mounts: otherwise the
  // first visible frame came a frame or two into the 120ms animation (opacity .46–.78), showing only its tail.
  const shown = isPositioned && settled;
  const side = final.split('-')[0];
  const origin = `${side === 'top' ? 'bottom' : side === 'bottom' ? 'top' : 'center'} ${final.endsWith('end') ? 'right' : 'left'}`;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <div ref={refs.setFloating} style={{ ...floatingStyles, zIndex: z, minWidth, opacity: shown ? undefined : 0 }} role={role} aria-label={ariaLabel} data-floating-keep="">
          <m.div
            className={cn('emp-floating', className)}
            style={{ transformOrigin: origin, ...style }}
            initial={instant ? false : { opacity: 0, scale: 0.98 }}
            animate={
              instant || shown
                ? { opacity: 1, scale: 1, transition: { duration: instant ? 0 : motionSeconds('menuOpen'), ease: [...ease.out] as [number, number, number, number] } }
                : { opacity: 0, scale: 0.98 }
            }
            exit={{ opacity: 0, transition: { duration: instant ? 0 : REGISTER.menuOpen.out / 1000, ease: [...ease.in] as [number, number, number, number] } }}
          >
            {children}
          </m.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
