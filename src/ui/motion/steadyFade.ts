/**
 * Fades that the user actually sees (1.0 brief §4: route change and skeleton → content are a 120 ms fade).
 *
 * Two things went wrong with a plain mount animation on desktop (WebKitGTK paints opacity on the main thread):
 *   1. A route's first visit mounts a skeleton (its chunk or its data is still loading): the fade ran over the empty
 *      skeleton, and the content popped in 200–250 ms later with no fade at all.
 *   2. A long frame right after mount (a document building its editor, a section rendering) froze the fade: one frame
 *      at opacity 0.3, nothing for 150 ms, then fully opaque.
 *
 * `fadeInOnContent` starts the fade on the first DOM change that brings real content (text, a field, a canvas or an
 * image outside the route skeleton), from a MutationObserver callback, so the content's first painted frame is
 * already at opacity 0. `steadyFade` keeps the ramp visible across long frames: while it runs it watches the frame
 * gaps and winds the animation back by the time a stalled frame swallowed, so every fade shows its frames. Both stop
 * when the fade ends; nothing runs while nothing changes.
 */
import { css } from "./tokens";

/** A frame gap longer than this counts as a stall (three 60 Hz frames). */
const STALL_MS = 50;
/** One frame's worth of progress kept from a stalled frame. */
const FRAME_MS = 16;
/**
 * At the first painted frame an entrance may be at most this far in (about one frame). WebKit starts an animation's
 * clock at the frame time before the long task that created it (the mount of a menu, a dialog, the palette), so
 * without this rule the first frame a person sees is already 30–110 ms (a third to two thirds) into the entrance.
 */
const FIRST_FRAME_SLACK_MS = 20;
/** Never wind a fade back by more than this in total, so it always ends. */
const MAX_REWIND_MS = 800;
/** Stop waiting for content after this; the route then shows as it is. */
const CONTENT_WAIT_MS = 3_000;

/**
 * Keep an animation's frames visible through long frames: while it runs, watch the gaps between frames and, after a
 * stalled one (a long task, a big first paint), set its clock back to one frame after what was last seen, so the next
 * painted frame carries on from there instead of jumping ahead (or to the end). The first frame is always held to the
 * start: an entrance created inside a long task (or whose clock started before it) is wound back to 0 when its first
 * frame is painted, so what a person sees first is the beginning of it (FIRST_FRAME_SLACK_MS). `clock` reads and sets
 * the animation's time in ms; `done` says it was cancelled or finished early. Runs only while the animation does.
 */
export function holdFramesThroughStalls(clock: { get: () => number; set: (ms: number) => void; done: () => boolean }, totalMs: number): void {
  if (typeof requestAnimationFrame !== "function") return;
  let last = performance.now();
  // Never outlive the animation: whatever the clock says (a stopped animation can freeze its time), the watch ends
  // once the longest possible run is over.
  const deadline = last + totalMs + MAX_REWIND_MS + 250;
  /** The animation time the previous frame showed. */
  let shown = 0;
  let rewound = 0;
  let first = true;
  const step = (t: number) => {
    if (clock.done() || t > deadline) return;
    const gap = t - last;
    last = t;
    let now = clock.get();
    if (first) {
      // The first painted frame: nothing of the entrance has been seen yet, so it starts here.
      first = false;
      if (now > FIRST_FRAME_SLACK_MS) {
        rewound += now;
        now = 0;
        clock.set(0);
      }
    } else if (gap > STALL_MS && rewound < MAX_REWIND_MS) {
      const back = Math.min(now - Math.min(now, shown + FRAME_MS), MAX_REWIND_MS - rewound);
      if (back > 0) {
        now -= back;
        clock.set(now);
        rewound += back;
      }
    }
    shown = now;
    if (now >= totalMs) return;
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** A WAAPI fade-in whose visible ramp survives long frames. Returns the animation (cancel it to stop). */
export function steadyFade(el: HTMLElement, ms: number, frames: Keyframe[] = [{ opacity: 0 }, { opacity: 1 }]): Animation {
  const anim = el.animate(frames, { duration: ms, easing: css.easeOut, fill: "backwards" });
  holdFramesThroughStalls(
    {
      get: () => Number(anim.currentTime ?? 0),
      // Seeking a finished animation back before its end plays it on from there.
      set: (t) => {
        anim.currentTime = t;
      },
      done: () => anim.playState === "idle" || anim.playState === "paused" || !el.isConnected,
    },
    ms,
  );
  return anim;
}

/** The route's own loading placeholders: not content. */
const SKELETON = ".emp-route-skeleton";
const FIELDS = "input, textarea, canvas, img, video, [contenteditable]";

/** Whether `host` shows real content: some text or a field outside the route skeleton. */
export function hasContent(host: HTMLElement): boolean {
  if (host.querySelector(SKELETON)) return false;
  if (host.querySelector(FIELDS)) return true;
  const walk = document.createTreeWalker(host, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.textContent && n.textContent.trim()) return true;
  return false;
}

/**
 * Fade `host` in over `ms` once it shows real content: at once when it already does, else on the DOM change that
 * brings it (the lazy chunk resolving, the data arriving). Returns a cleanup that stops waiting and ends the fade.
 */
export function fadeInOnContent(host: HTMLElement, ms: number): () => void {
  let anim: Animation | null = null;
  let observer: MutationObserver | null = null;
  let timer = 0;
  const stop = () => {
    observer?.disconnect();
    observer = null;
    window.clearTimeout(timer);
  };
  const start = () => {
    stop();
    anim = steadyFade(host, ms);
  };
  if (hasContent(host)) start();
  else if (typeof MutationObserver === "function") {
    observer = new MutationObserver(() => {
      if (hasContent(host)) start();
    });
    observer.observe(host, { subtree: true, childList: true, characterData: true });
    timer = window.setTimeout(stop, CONTENT_WAIT_MS);
  }
  return () => {
    stop();
    anim?.cancel();
  };
}

/**
 * CSS entrances held to their start at the first painted frame: the kit's menus, popovers, selects and tooltips
 * (`.emp-pop`, `.emp-tip`: emp-pop-in, .98 → 1 + fade over 120ms). Their clock starts at the frame time before the
 * long task that mounts them, so their first visible frame used to be 60–85% through the entrance.
 */
const CSS_ENTRANCES = new Set(["emp-pop-in"]);

/**
 * Install once (MotionProvider): when one of CSS_ENTRANCES starts (animationstart is dispatched while the browser
 * updates animations, before that frame's callbacks and paint), hold its frames like steadyFade does: the first
 * painted frame is its start and a stalled frame does not skip it ahead. Event driven; nothing runs between menus.
 */
export function installEntranceGuard(): () => void {
  if (typeof document === "undefined") return () => undefined;
  const onStart = (e: AnimationEvent) => {
    if (!CSS_ENTRANCES.has(e.animationName) || e.pseudoElement) return;
    const el = e.target;
    if (!(el instanceof Element) || typeof el.getAnimations !== "function") return;
    const anim = el.getAnimations().find((a) => "animationName" in a && (a as CSSAnimation).animationName === e.animationName);
    if (!anim) return;
    const total = Number(anim.effect?.getComputedTiming().endTime ?? 0);
    if (!(total > 0)) return;
    holdFramesThroughStalls(
      {
        get: () => Number(anim.currentTime ?? 0),
        set: (t) => {
          anim.currentTime = t;
        },
        done: () => anim.playState !== "running" || !el.isConnected,
      },
      total,
    );
  };
  document.addEventListener("animationstart", onStart, true);
  return () => document.removeEventListener("animationstart", onStart, true);
}
