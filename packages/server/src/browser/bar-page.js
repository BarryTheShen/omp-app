/**
 * The bar in a page of the person's own browser while a chat works there: the chat's name, what it does, Take over and
 * Stop. `bars.ts` puts this text into the page, where it runs in a world of its own: the page sees one element it cannot
 * look into, and none of this code.
 *
 * The chat works on the page as if the bar were not there. While it does something (`acts`), the bar lets everything
 * through to the page under it, and a press of the person on it is known by its place; where the chat presses is told
 * before (`presses`). A picture is taken without it (`hide`). It goes away by itself once the server has been silent for a
 * while: a bar that shows is true.
 */
(() => {
  // The page itself only, no frame in it, and nothing that is no HTML.
  if (window.top !== window || !(document instanceof HTMLDocument)) return;
  const SILENT_MS = 30_000;
  const USED_MS = 3_000;
  const OWN_MS = 1_500;

  // One of a server before this one.
  globalThis.ompAppBarView?.remove();
  const ends = new AbortController();
  const tell = (what) => globalThis.ompAppBar?.(JSON.stringify(what));

  const part = (name, ...inside) => {
    const made = document.createElement("div");
    made.className = name;
    made.append(...inside);
    return made;
  };
  const title = part("title");
  const doing = part("doing");
  const over = part("button");
  const stop = part("button stop", "Stop");
  const bar = part("bar", title, part("row", doing, over, stop));
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host {
      position: fixed !important; inset: auto auto 12px 50% !important; transform: translateX(-50%) !important;
      width: min(420px, calc(100vw - 24px)) !important; height: auto !important;
      margin: 0 !important; padding: 0 !important; border: 0 !important; background: none !important;
      overflow: visible !important; opacity: 1 !important; filter: none !important; clip-path: none !important;
      pointer-events: none !important; z-index: 2147483647 !important;
    }
    .bar {
      all: initial; box-sizing: border-box; display: block; width: 100%; padding: 10px 12px; cursor: grab;
      color: #f1e6d6; background: #1b1511; border: 1px solid #43352b; border-radius: 10px;
      box-shadow: 0 6px 18px #0005; font: 13px/1.45 Inter, system-ui, sans-serif; pointer-events: auto;
      user-select: none; touch-action: none;
    }
    .title, .doing { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .title { font-weight: 600; }
    .row { display: flex; align-items: center; gap: 8px; margin-top: 7px; }
    .doing { flex: 1; color: #cdbba5; font-size: 12.5px; }
    .button {
      flex: none; padding: 5px 11px; font-size: 12.5px; font-weight: 600; cursor: pointer;
      background: #372c24; border: 1px solid #4a3b30; border-radius: 3px;
    }
    .button:hover { filter: brightness(1.15); }
    .go { color: #1b1511; background: #e0a458; border-color: #e0a458; }
    .stop { color: #e0655a; background: #3a211d; border-color: #552c26; }
    @media print { .bar { display: none; } }`);
  const host = document.createElement("div");
  host.setAttribute("popover", "manual");
  host.setAttribute("aria-hidden", "true");
  const root = host.attachShadow({ mode: "closed" });
  root.adoptedStyleSheets = [sheet];
  root.append(bar);

  /** What the server said last; null until it has, and once the bar is over. */
  let state = null;
  let silent = 0;
  /** How far the person moved the bar from its place. */
  let moved = null;
  /** Where the chat presses next: a press there is for the page. */
  let chats = null;
  /** What the person's press began on, where, and the bar's place then. */
  let press = null;
  /** What the person chose here holds against what the server had sent before it heard of it. */
  let own = null;
  let lastUsed = null;
  let lastBox = "";
  let placed = 0;

  /** The field the chat types in, as the page calls it. */
  const fieldName = () => {
    let field = document.activeElement;
    while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
    if (!field || field === document.body) return "";
    const by = field.getAttribute("aria-labelledby")?.split(/\s+/) ?? [];
    const said =
      field.getAttribute("aria-label") ||
      by.map((id) => document.getElementById(id)?.textContent ?? "").join(" ") ||
      field.labels?.[0]?.textContent ||
      field.placeholder ||
      "";
    const name = said.replace(/\s+/g, " ").trim();
    return name.length > 40 ? `${name.slice(0, 39)}…` : name;
  };
  const words = () => {
    if (state.paused) return "Paused. You have control.";
    if (!state.typing) return state.doing;
    const name = fieldName();
    return name === "" ? "Typing" : `Typing in “${name}”`;
  };
  /** The bar shows: it is over while a part of the page fills the screen. */
  const shows = () => state !== null && document.fullscreenElement === null;

  /** The server knows where the bar is: a press of the chat there is told before. */
  const tellPlace = () => {
    const { left, top, right, bottom } = bar.getBoundingClientRect();
    const box = [left, top, right, bottom].map(Math.round);
    if (String(box) === lastBox) return;
    lastBox = String(box);
    tell({ t: "place", box, moved });
  };
  const pointer = (through) => {
    bar.style.pointerEvents = through ? "none" : "";
  };
  const draw = () => {
    if (state === null) return;
    title.textContent = `“${state.title}”`;
    const now = words();
    // The app shows the same words elsewhere, and only the page knows the name of a field.
    if (now !== doing.textContent) tell({ t: "says", words: now });
    doing.textContent = now;
    over.textContent = state.paused ? "Continue" : "Take over";
    over.classList.toggle("go", state.paused);
    if (moved !== null) bar.style.translate = `${moved.x}px ${moved.y}px`;
    bar.style.display = shows() ? "" : "none";
    if (!host.isConnected) {
      // No sooner than a second after the last time: a page that takes out what is not its own would never end with it.
      if (performance.now() - placed < 1_000 && placed > 0) return;
      placed = performance.now();
      document.documentElement?.append(host);
    }
    if (host.isConnected && !host.matches(":popover-open")) host.showPopover();
    tellPlace();
  };
  const away = () => {
    state = null;
    press = null;
    host.remove();
  };
  // At the start of a document there is no element yet to put it in, and a page may replace all it has.
  const watch = new MutationObserver(() => look());
  const look = () => {
    watch.disconnect();
    watch.observe(document, { childList: true });
    if (document.documentElement !== null)
      watch.observe(document.documentElement, { childList: true });
    if (state !== null && !host.isConnected) draw();
  };

  const inside = (element, { clientX: x, clientY: y }) => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return x >= left && x < right && y >= top && y < bottom;
  };
  const isChats = ({ clientX: x, clientY: y }) =>
    chats !== null &&
    performance.now() < chats.until &&
    Math.abs(x - chats.x) < 2 &&
    Math.abs(y - chats.y) < 2;
  const take = (event) => {
    event.stopImmediatePropagation();
    event.preventDefault();
  };
  const on = (types, handler) => {
    for (const type of types)
      addEventListener(type, (event) => event.isTrusted && handler(event), {
        capture: true,
        passive: false,
        signal: ends.signal,
      });
  };
  /** Somebody does something in the page; the server sets apart what the chat does. */
  const used = () => {
    const now = performance.now();
    if (lastUsed !== null && now - lastUsed < USED_MS) return;
    lastUsed = now;
    tell({ t: "used" });
  };

  on(["pointerdown"], (event) => {
    press = null;
    if (isChats(event)) return;
    if (!shows() || !inside(bar, event)) {
      used();
      return;
    }
    const onto = [over, stop].find((button) => inside(button, event)) ?? null;
    const from = moved ?? { x: 0, y: 0 };
    press = { onto, x: event.clientX, y: event.clientY, from, held: true };
    take(event);
  });
  on(["pointermove"], (event) => {
    if (press?.held) {
      take(event);
      if (press.onto !== null) return;
      const { x, y, from } = press;
      moved = { x: from.x + event.clientX - x, y: from.y + event.clientY - y };
      bar.style.translate = `${moved.x}px ${moved.y}px`;
    } else if (state?.acts && !isChats(event)) pointer(!inside(bar, event));
  });
  on(["pointerup", "pointercancel"], (event) => {
    if (!press?.held) return;
    press.held = false;
    take(event);
    if (press.onto === null) {
      tellPlace();
      return;
    }
    if (event.type !== "pointerup" || !inside(press.onto, event)) return;
    if (press.onto === stop) {
      tell({ t: "stop" });
      away();
      return;
    }
    // Shown at once; the server says it again.
    own = { paused: !state.paused, until: performance.now() + OWN_MS };
    state = { ...state, paused: own.paused };
    tell({ t: own.paused ? "take" : "give" });
    draw();
  });
  // What belongs to a press on the bar, for the page too.
  on(
    [
      "mousedown",
      "mouseup",
      "click",
      "auxclick",
      "dblclick",
      "contextmenu",
      "touchstart",
      "touchend",
    ],
    (event) => {
      if (press !== null) take(event);
    },
  );
  on(["keydown"], used);
  // What opens over the page later lies over the bar too: it comes to the front again.
  on(["toggle"], ({ target, newState }) => {
    if (target === host || newState !== "open" || !host.matches(":popover-open")) return;
    host.hidePopover();
    host.showPopover();
  });
  on(["fullscreenchange", "resize"], draw);

  globalThis.ompAppBarView = {
    set(said) {
      const held = own !== null && performance.now() < own.until ? { paused: own.paused } : {};
      if (said.acts !== state?.acts) pointer(said.acts);
      state = { ...said, ...held };
      if (said.presses !== null) {
        chats = { ...said.presses, until: performance.now() + OWN_MS };
        pointer(true);
      }
      moved ??= said.moved;
      clearTimeout(silent);
      silent = setTimeout(away, SILENT_MS);
      draw();
    },
    hide(hidden) {
      bar.style.visibility = hidden ? "hidden" : "";
    },
    remove() {
      clearTimeout(silent);
      watch.disconnect();
      ends.abort();
      away();
    },
  };
  look();
})();
