import * as RD from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { animate, AnimatePresence, m, usePresence } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactElement, type ReactNode, type Ref, type RefObject } from "react";
import { cn } from "@/lib/cn";
import { IconButton } from "./IconButton";
import { focusedElement, openerNow, returnFocus } from "./focusReturn";
import { inTopLayer, OverlayLayer } from "./layer";
import { presets } from "./motion/presets";
import { motionMs, REGISTER } from "./motion/register";
import { steadyFade } from "./motion/steadyFade";
import { ease } from "./motion/tokens";
import { isReducedMotion } from "./motion/useReducedEffects";

export type DialogSize = "sm" | "md" | "lg" | "xl" | "full";

export interface DialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Uncontrolled trigger element. */
  trigger?: ReactElement;
  title?: ReactNode;
  description?: ReactNode;
  /** Visually hide the title (still announced). */
  hideTitle?: boolean;
  size?: DialogSize;
  /** Alert dialogs are vertically centred and use role=alertdialog. */
  alert?: boolean;
  footer?: ReactNode;
  /** Split footer: first child left, rest right. */
  footerSplit?: boolean;
  closeButton?: boolean;
  /** Block outside-click / Esc dismissal (e.g. while a job runs). */
  dismissible?: boolean;
  children?: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Header icon slot (alert dialogs). */
  icon?: ReactNode;
  /**
   * The element the dialog grows from and closes back into. Defaults to the control pressed just before opening;
   * without one (keyboard shortcut, off-screen trigger) the dialog drops in from above.
   */
  originRef?: RefObject<Element | null>;
}


type PanelProps = HTMLAttributes<HTMLDivElement> & { originEl?: Element | null; kind: "dialog" | "sheet"; ref?: Ref<HTMLDivElement> };

/**
 * The dialog / sheet panel (1.0 brief §4, register.ts `dialog` / `sheet`). A dialog fades in and settles from .98 over
 * 180ms (C2, ease-out, no overshoot, no blur), opened with the pointer or the keyboard alike; a sheet slides in from
 * the right over 200ms. Exit: a 100ms fade (sheets slide out in 140ms). Content never staggers. Reduced motion: both
 * appear and leave at once (MotionGlobalConfig.instantAnimations makes motion's animate() instant). `originEl` is
 * accepted for API compatibility; panels no longer grow from it.
 */
export function OriginPanel({ originEl: _origin, kind, className, children, ref, ...rest }: PanelProps) {
  void _origin;
  const [isPresent, safeToRemove] = usePresence();
  const node = useRef<HTMLDivElement | null>(null);

  const setRef = (el: HTMLDivElement | null) => {
    node.current = el;
    if (typeof ref === "function") ref(el);
    else if (ref) (ref as { current: HTMLDivElement | null }).current = el;
  };

  useLayoutEffect(() => {
    const el = node.current;
    if (!el || isReducedMotion()) return;
    // WAAPI (what motion would use for opacity / transform anyway), so the entrance can keep its frames: the panel's
    // first paint and a heavy body rendering right after it can take longer than a frame, and the fade then carries
    // on from what was last seen instead of skipping ahead (steadyFade.ts; MOT-13).
    if (kind === "sheet") steadyFade(el, motionMs("sheet"), [{ transform: "translateX(100%)" }, { transform: "none" }]);
    else steadyFade(el, motionMs("dialog"), [{ opacity: 0, transform: "scale(0.985)" }, { opacity: 1, transform: "none" }]);
    // mount-only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (isPresent) return;
    const el = node.current;
    if (!el || isReducedMotion()) {
      safeToRemove?.();
      return;
    }
    const done =
      kind === "sheet"
        ? animate(el, { x: "100%" }, { duration: REGISTER.sheet.out / 1000, ease: ease.in })
        : animate(el, { opacity: 0, scale: 0.99 }, { duration: REGISTER.dialog.out / 1000, ease: ease.in });
    Promise.resolve(done)
      .catch(() => undefined)
      .finally(() => safeToRemove?.());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPresent]);

  return (
    <div ref={setRef} className={className} {...rest}>
      {children}
    </div>
  );
}

/**
 * Dialog (docs/DESIGN.md §6.3; brief §4): an opaque layer-2 panel, radius 14, padding 24. Fades in and settles from
 * .985 over 140ms; the scrim is an opacity fade (150ms in, 100ms out) with no blur. Positioned 12vh from the top
 * (alerts centred).
 * Initial focus: first `[data-autofocus]`, else first input, else the panel itself.
 */
export function Dialog({
  open: openProp,
  onOpenChange,
  trigger,
  title,
  description,
  hideTitle,
  size = "md",
  alert,
  footer,
  footerSplit,
  closeButton = !alert,
  dismissible = true,
  children,
  className,
  bodyClassName,
  icon,
  originRef,
}: DialogProps) {
  const [inner, setInner] = useState(false);
  const open = openProp ?? inner;
  const setOpen = (v: boolean) => {
    if (openProp === undefined) setInner(v);
    onOpenChange?.(v);
  };
  // What opened the dialog, for the focus to go back to when it closes (r4-sh-focus b). Read on the closed → open
  // render, before the dialog takes the focus; Radix's own return goes to its trigger, and most dialogs here have none
  // (a shortcut, a route such as Settings, a menu item), so without this the focus dropped to <body>.
  const openers = useRef<{ atOpen: HTMLElement | null; atFocus: HTMLElement | null }>({ atOpen: null, atFocus: null });
  const wasOpen = useRef(false);
  if (open && !wasOpen.current) openers.current = { atOpen: openerNow(), atFocus: null };
  wasOpen.current = open;
  return (
    <RD.Root open={open} onOpenChange={setOpen}>
      {trigger ? <RD.Trigger asChild>{trigger}</RD.Trigger> : null}
      <AnimatePresence>
        {open ? (
          <RD.Portal forceMount key="dlg">
            <RD.Overlay asChild forceMount>
              <m.div className="emp-scrim" {...presets.scrim} />
            </RD.Overlay>
            <div className="emp-dialog-pos" data-centered={alert ? "" : undefined}>
              <RD.Content
                asChild
                forceMount
                role={alert ? "alertdialog" : "dialog"}
                {...(description ? {} : { "aria-describedby": undefined })}
                onOpenAutoFocus={(e) => {
                  // Still outside the dialog here: what Radix itself would return to (a menu has handed the focus
                  // back to its button by now).
                  openers.current.atFocus = focusedElement();
                  const root = e.currentTarget as HTMLElement | null;
                  const target =
                    root?.querySelector<HTMLElement>("[data-autofocus]") ??
                    root?.querySelector<HTMLElement>("input:not([type=hidden]):not([disabled]), textarea:not([disabled])");
                  if (target) {
                    e.preventDefault();
                    target.focus();
                  } else if (!alert && root) {
                    // Nothing to type into: the dialog itself has the focus, not a ring round its Close key. Tab goes in.
                    e.preventDefault();
                    root.focus({ preventScroll: true });
                  }
                }}
                onCloseAutoFocus={(e) => {
                  if (trigger) return; // Radix hands the focus back to the trigger
                  e.preventDefault();
                  // Never take the focus from something that has it already (a dialog or editor opened next).
                  if (focusedElement()) return;
                  returnFocus(openers.current.atOpen, openers.current.atFocus);
                }}
                // A toast or an editor menu floats over the dialog without belonging to it (ui/layer.ts): pressing,
                // focusing or Escape there never dismisses the dialog.
                onEscapeKeyDown={(e) => (!dismissible || inTopLayer(e.target)) && e.preventDefault()}
                onPointerDownOutside={(e) => (!dismissible || inTopLayer(e.target)) && e.preventDefault()}
                onInteractOutside={(e) => (!dismissible || inTopLayer(e.target)) && e.preventDefault()}
              >
                <OriginPanel kind="dialog" originEl={originRef?.current} className={cn("emp-dialog", className)} data-size={size}>
                  <OverlayLayer.Provider value>
                    {title || description || icon ? (
                      <div className={cn("emp-dialog-header", hideTitle && "sr-only")}>
                        {icon}
                        {title ? <RD.Title className="emp-dialog-title">{title}</RD.Title> : null}
                        {description ? <RD.Description className="emp-dialog-desc">{description}</RD.Description> : null}
                      </div>
                    ) : (
                      <RD.Title className="sr-only">Dialog</RD.Title>
                    )}
                    {children !== undefined ? <div className={cn("emp-dialog-body", bodyClassName)}>{children}</div> : null}
                    {footer ? (
                      <div className="emp-dialog-footer" data-split={footerSplit ? "" : undefined}>
                        {footer}
                      </div>
                    ) : null}
                    {closeButton ? (
                      <RD.Close asChild>
                        <IconButton className="emp-dialog-close" icon={X} label="Close" size="sm" noTooltip />
                      </RD.Close>
                    ) : null}
                  </OverlayLayer.Provider>
                </OriginPanel>
              </RD.Content>
            </div>
          </RD.Portal>
        ) : null}
      </AnimatePresence>
    </RD.Root>
  );
}

export const DialogClose = RD.Close;
