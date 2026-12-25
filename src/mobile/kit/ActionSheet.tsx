/** The view behind `actionSheet({ … })` (overlays.ts): one question, its answers, Cancel. */
import { Check } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motionMs, motionOutMs } from '@/ui/motion/register';
import { isReducedMotion } from '@/ui/motion/useReducedEffects';
import { glide } from './drag';
import { rememberFocus } from './focus';
import { closeActionSheet, removeActionSheet, sheetShown, type ActionSheetOptions } from './overlays';
import { dismissKeyboard, keyboardHeight, primeKeyboard } from './keyboard';
import { Icon } from './icon';

export function ActionSheet({ id, closing, title, message, actions, note, cancelLabel = 'Cancel', onCancel }: ActionSheetOptions & { id: number; closing: boolean }) {
  const panel = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const label = useId();
  const [returnFocus] = useState(rememberFocus);
  const chosen = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const p = panel.current;
    if (!p) return;
    const reduced = isReducedMotion();
    const down = `translate3d(0, ${p.offsetHeight + keyboardHeight()}px, 0)`;
    const up = 'translate3d(0, 0, 0)';
    const fade = (from: number, to: number, ms: number) => {
      const s = scrim.current;
      if (!s) return;
      s.style.opacity = String(to);
      // motion: phoneSheet
      if (ms) s.animate([{ opacity: from }, { opacity: to }], { duration: ms });
    };
    if (closing) {
      const ms = motionOutMs('phoneSheet', reduced);
      fade(1, 0, ms);
      glide(p, up, down, ms, () => {
        removeActionSheet(id);
        returnFocus();
        // After the sheet has gone, so an answer that opens another sheet does not cross it.
        (chosen.current ?? onCancel)?.();
      });
      return;
    }
    dismissKeyboard();
    sheetShown(1);
    const ms = motionMs('phoneSheet', reduced);
    fade(0, 1, ms);
    glide(p, down, up, ms);
    return () => sheetShown(-1);
  }, [closing, id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
  }, []);

  const choose = useCallback((fn: () => void, types?: boolean) => {
    if (types) primeKeyboard();
    chosen.current = fn;
    closeActionSheet();
  }, []);

  return createPortal(
    <div className="ph-sheet" data-open={closing ? undefined : ''} data-action="" inert={closing}>
      <div ref={scrim} className="ph-scrim" onClick={closeActionSheet} aria-hidden />
      <div
        ref={panel}
        className="ph-panel"
        data-size="fit"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={title ? label : undefined}
        aria-label={title ? undefined : 'More'}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === 'Escape') closeActionSheet();
        }}
      >
        {title || message ? (
          <div className="ph-ask">
            {title ? (
              <p id={label} className="ph-ask-title">
                {title}
              </p>
            ) : null}
            {message ? <p className="ph-ask-body">{message}</p> : null}
          </div>
        ) : null}
        <div className="ph-choices">
          {actions.map((a, i) => (
            <button key={i} type="button" className="ph-choice" data-danger={a.destructive ? '' : undefined} aria-pressed={a.on} onClick={() => choose(a.onPress, a.types)}>
              {a.icon ? <Icon icon={a.icon} /> : actions.some((x) => x.icon) ? <i aria-hidden /> : null}
              <span>{a.label}</span>
              {a.detail ? <span className="ph-choice-detail">{a.detail}</span> : null}
              {a.on ? <Check size={18} strokeWidth={2} aria-hidden /> : null}
            </button>
          ))}
        </div>
        {note ? <p className="ph-ask-note">{note}</p> : null}
        <button type="button" className="ph-choice" data-cancel="" onClick={closeActionSheet}>
          <span>{cancelLabel}</span>
        </button>
      </div>
    </div>,
    document.body,
  );
}
