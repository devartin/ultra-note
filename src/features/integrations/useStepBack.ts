/**
 * A step shown in place of a Settings section (Connect Google, Import from Google) is nested, not a dialog of its
 * own: Escape and the section's own item in the Settings nav go back to the section instead of closing Settings or
 * doing nothing (VIS-12). Going back presses the step's own back link, so its rules hold (it is disabled while a
 * sign-in or an import runs, and then Escape does nothing rather than close Settings under the job). A menu, picker or
 * confirmation open inside the step still takes Escape first.
 *
 *   useStepBack(!!step, 'connections');
 */
import { useEffect } from 'react';

/** Open floating layers that own Escape before the step does (Radix poppers, nested alerts). */
const LAYERS = '[data-radix-popper-content-wrapper], [role="alertdialog"], [role="listbox"]';

function pressBack() {
  document.querySelector<HTMLButtonElement>('.ig-step .ig-step-back:not(:disabled)')?.click();
}

export function useStepBack(active: boolean, section: string) {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      if (document.querySelector(LAYERS)) return;
      // Window capture runs before the dialog's own Escape handler (on the document), so Settings stays open.
      e.preventDefault();
      e.stopImmediatePropagation();
      pressBack();
    };
    const onClick = (e: MouseEvent) => {
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest(`[data-section-link="${section}"]`)) pressBack();
    };
    window.addEventListener('keydown', onKey, true);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      document.removeEventListener('click', onClick, true);
    };
  }, [active, section]);
}
