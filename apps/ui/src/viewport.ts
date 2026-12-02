/**
 * The shortest on-screen keyboard: a touch screen's software keyboard takes at least this much of the visual viewport,
 * the shortcut bar iPadOS shows over a page while a hardware keyboard types takes less.
 */
const KEYBOARD_MIN_PX = 150;

/**
 * Whether a touch screen's on-screen keyboard is up now: the visual viewport is shorter than the page by at least a
 * keyboard (iOS lays the keyboard over the page; see `followVisualViewport`), not zoomed. An iPad typing on a hardware
 * keyboard has none, so its Enter can send as a computer's does.
 */
export function onScreenKeyboard(
  viewport: VisualViewport | null | undefined = window.visualViewport,
  coarse = window.matchMedia("(pointer: coarse)").matches,
): boolean {
  if (!coarse || viewport === null || viewport === undefined) return false;
  if (Math.abs(viewport.scale - 1) > 0.01) return false;
  return document.documentElement.clientHeight - viewport.height >= KEYBOARD_MIN_PX;
}

/**
 * Keeps the page the height of what is visible while an on-screen keyboard covers part of it. On iOS the keyboard
 * overlays the page instead of shrinking it (WebKit has no `interactive-widget`, bug 259770): only the visual viewport
 * gets shorter, and the message box at the foot of the page stays under the keyboard. So the page takes the visual
 * viewport's height (`--app-height`, read by `styles/index.css`), drops the home indicator's inset, which the keyboard
 * covers (`--app-bottom`), and stays at the top, where Safari would pan it to the focused field. A pinch also shrinks
 * the visual viewport; the page does not follow a zoom.
 *
 * With the keyboard up, iOS also pans the page under a finger whose drag no box takes. Pulling the page back at every
 * step of that pan fought iOS's own movement and its momentum, and the app shook for about two seconds. So while the
 * keyboard is up a drag no box can take is stopped before it pans the page (`guardTouches`), and a pan that happens
 * anyway is undone once it has stopped. A pan with no finger on the screen (iOS bringing the focused box into view) is
 * undone at once.
 */
export function followVisualViewport(viewport = window.visualViewport): () => void {
  if (viewport === null || viewport === undefined) return () => {};
  const root = document.documentElement;
  let fingers = 0;
  let settling: ReturnType<typeof setTimeout> | undefined;
  let unguard: (() => void) | null = null;
  const toTop = (): void => {
    if (window.scrollY !== 0 || viewport.offsetTop !== 0) window.scrollTo(0, 0);
  };
  /** Undoes a pan once nothing has moved the page for a moment and no finger is on the screen. */
  const settle = (): void => {
    clearTimeout(settling);
    settling = setTimeout(() => {
      settling = undefined;
      if (fingers === 0) toTop();
    }, PAN_SETTLE_MS);
  };
  /** The page's height the keyboard left it, as last set; null while the keyboard is down. */
  let fitted: string | null = null;
  /** Stops watching the typed-in box's scroller (`showFocused`). */
  let unwatch: (() => void) | null = null;
  /**
   * The text box being typed in, brought into view inside its own scroller once the page fits the visible area: iOS's
   * own pan to it is undone (`toTop`), and a box in a panel's list (a Workbench question's answer) would stay under the
   * keyboard. A box already in view does not move. The scroller may take its new height a few frames later (a
   * question card sized on its next render: still its old height when the box was shown, which left the box under the
   * keyboard, #153), so for a second the box is shown again each time its scroller changes size.
   */
  const showFocused = (): void => {
    unwatch?.();
    unwatch = null;
    const focused = document.activeElement;
    if (!(focused instanceof HTMLTextAreaElement || focused instanceof HTMLInputElement)) return;
    const bring = (): void => {
      if (document.activeElement === focused) focused.scrollIntoView?.({ block: "nearest" });
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(bring);
    else bring();
    if (typeof ResizeObserver !== "function") return;
    let scroller = focused.parentElement;
    while (scroller !== null && !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY))
      scroller = scroller.parentElement;
    if (scroller === null) return;
    let first = true;
    const watch = new ResizeObserver(() => {
      // Its first report is the size it has now, which `bring` above already served.
      if (first) first = false;
      else bring();
    });
    watch.observe(scroller);
    const stop = setTimeout(() => unwatch?.(), 1_000);
    unwatch = () => {
      clearTimeout(stop);
      watch.disconnect();
      unwatch = null;
    };
  };
  const release = (): void => {
    root.style.removeProperty("--app-height");
    root.style.removeProperty("--app-bottom");
    fitted = null;
    unwatch?.();
    unguard?.();
    unguard = null;
    clearTimeout(settling);
    settling = undefined;
    fingers = 0;
  };
  /**
   * The visible height last seen. In the iPhone app the keyboard shrinks the whole web view (Capacitor's
   * `resize: "native"`): the root gets as short as the visual viewport, so there is no overlay to fit, but the box typed
   * in still has to come into view inside its own scroller (#155).
   */
  let lastHeight = viewport.height;
  const update = (): void => {
    if (Math.abs(viewport.scale - 1) > 0.01) return;
    // The keyboard is up while the visual viewport is shorter than the layout viewport, whose height (the root's
    // `clientHeight`) the keyboard leaves alone. `innerHeight` does not do: a Home Screen app on iOS 27 reports it as
    // short as the visual viewport (478 of 812) the moment the keyboard opens.
    if (root.clientHeight - viewport.height > 1) {
      const height = `${Math.round(viewport.height)}px`;
      root.style.setProperty("--app-height", height);
      root.style.setProperty("--app-bottom", "0px");
      unguard ??= guardTouches((count) => {
        fingers = count;
        if (count === 0) settle();
      });
      if (fingers > 0 || settling !== undefined) settle();
      else toTop();
      // The keyboard came up or changed height: the box typed in is shown again (not at every pan, which `toTop` undoes).
      if (fitted !== height) {
        fitted = height;
        showFocused();
      }
    } else {
      release();
      if (window.scrollY !== 0 || viewport.offsetTop !== 0) {
        // The page itself never scrolls in the app's layout, but iOS pans it to a box typed in when it can: in the iPhone
        // app on iOS 26 the page grew taller than the app while a Workbench thread was open, and its pan of 371 pt to the
        // reply box stayed, the box at the top and nothing below it (#157). Undone once the page is still (no touch guard
        // runs here to tell a finger's pan from iOS's), and the box shown inside its own scroller instead.
        clearTimeout(settling);
        settling = setTimeout(() => {
          settling = undefined;
          toTop();
          showFocused();
        }, PAN_SETTLE_MS);
      } else if (viewport.height < lastHeight - 1) {
        // The page itself got shorter (a keyboard that resizes the web view): the box typed in is shown.
        showFocused();
      }
    }
    lastHeight = viewport.height;
  };
  viewport.addEventListener("resize", update);
  viewport.addEventListener("scroll", update);
  update();
  return () => {
    viewport.removeEventListener("resize", update);
    viewport.removeEventListener("scroll", update);
    release();
  };
}

/** How long the page must have been still, with no finger on the screen, before a pan of it is undone. */
export const PAN_SETTLE_MS = 150;

type Axis = "x" | "y";

/** What `scrollerAlong` reads of an element: its parent, its sizes and its overflow. */
interface Box {
  readonly parentElement: Box | null;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly scrollWidth: number;
  readonly clientWidth: number;
}

/**
 * The nearest box from `target` up that scrolls along `axis` (its overflow lets it, and its content is larger than it),
 * short of the page itself; null when only the page would move.
 */
export function scrollerAlong(
  target: Box | null,
  axis: Axis,
  page: { readonly documentElement: unknown; readonly body: unknown } = document,
  overflowOf: (box: Box) => { readonly overflowX: string; readonly overflowY: string } = (box) =>
    getComputedStyle(box as unknown as Element),
): Box | null {
  for (let at = target; at !== null; at = at.parentElement) {
    if (at === page.documentElement || at === page.body) return null;
    const style = overflowOf(at);
    const overflow = axis === "y" ? style.overflowY : style.overflowX;
    if (overflow !== "auto" && overflow !== "scroll") continue;
    if (axis === "y" ? at.scrollHeight > at.clientHeight + 1 : at.scrollWidth > at.clientWidth + 1)
      return at;
  }
  return null;
}

/**
 * A drag the page must not stop: on the focused text field, where iOS moves the caret and the selection with a finger
 * (a pan it makes there is undone once it stops); on a text selection; on a slider.
 */
function adjusting(target: Element | null): boolean {
  if (target === null) return false;
  if (
    (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) &&
    target === document.activeElement
  )
    return true;
  const selection = document.getSelection();
  if (selection !== null && !selection.isCollapsed && selection.containsNode(target, true))
    return true;
  return target instanceof HTMLInputElement && target.type === "range";
}

/**
 * Stops a one-finger drag that no box can take along its direction, so that iOS does not pan the page (React Aria's
 * `usePreventScroll` on iOS does the same for its overlays). Boxes scroll as before, and they hand nothing on to the
 * page at their ends: the page's touch screens give every element `overscroll-behavior: contain` (`styles/index.css`).
 * `fingers` hears how many fingers are on the screen.
 */
function guardTouches(fingers: (count: number) => void): () => void {
  let start: { readonly x: number; readonly y: number; readonly target: Element | null } | null =
    null;
  const down = (event: TouchEvent): void => {
    fingers(event.touches.length);
    const touch = event.touches[0];
    const target = event.target instanceof Element ? event.target : null;
    start =
      touch === undefined || event.touches.length > 1 || adjusting(target)
        ? null
        : { x: touch.clientX, y: touch.clientY, target };
  };
  const move = (event: TouchEvent): void => {
    const touch = event.touches[0];
    if (start === null || touch === undefined || event.touches.length > 1 || !event.cancelable)
      return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (dx === 0 && dy === 0) return;
    const axis: Axis = Math.abs(dy) >= Math.abs(dx) ? "y" : "x";
    if (scrollerAlong(start.target, axis) === null) event.preventDefault();
  };
  const up = (event: TouchEvent): void => {
    if (event.touches.length === 0) start = null;
    fingers(event.touches.length);
  };
  document.addEventListener("touchstart", down, { capture: true, passive: true });
  document.addEventListener("touchmove", move, { capture: true, passive: false });
  document.addEventListener("touchend", up, { capture: true, passive: true });
  document.addEventListener("touchcancel", up, { capture: true, passive: true });
  return () => {
    document.removeEventListener("touchstart", down, { capture: true });
    document.removeEventListener("touchmove", move, { capture: true });
    document.removeEventListener("touchend", up, { capture: true });
    document.removeEventListener("touchcancel", up, { capture: true });
  };
}
