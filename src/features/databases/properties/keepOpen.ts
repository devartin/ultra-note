import { useEffect, type RefObject } from 'react';
import { inToaster } from '@/ui/layer';

/**
 * A press on a toast leaves a database popover (a cell editor, a property menu) as it was (fix round 5, r5-db-popovers).
 * `keepOpenForTopLayer` stops Radix from dismissing the popover, and this keeps the focus where it was: a mouse press on
 * the toaster while the focus is inside `ref` does not move it, so a text field there does not blur (its blur saves
 * and closes the editor) and the popover still answers its keys. The toast still gets its click.
 */
export function useToastPressKeepsFocus(ref: RefObject<HTMLElement | null>, active = true): void {
  useEffect(() => {
    if (!active) return;
    const onDown = (e: MouseEvent) => {
      const panel = ref.current;
      if (panel && inToaster(e.target) && panel.contains(document.activeElement)) e.preventDefault();
    };
    window.addEventListener('mousedown', onDown, true);
    return () => window.removeEventListener('mousedown', onDown, true);
  }, [ref, active]);
}
