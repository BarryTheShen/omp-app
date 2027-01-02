/**
 * The bar in a page of the person's own browser while a chat works there: the chat's name, what it does, Take over and
 * Stop. `bars.ts` puts this text into the page, where it runs in a world of its own: the page sees one element it cannot
 * look into, and none of this code.
 *
 * The chat works on the page as if the bar were not there. While it does something (`acts`), the bar lets everything
 * through to the page under it, and a press of the person on it is known by its place; where the chat presses is told
 * before (`presses`). A picture is taken without it (`hide`). It goes away by itself once the server has been silent for a
 * while: a bar that shows is true.
 *
 * What the person presses holds until the server has said so too (`owed`), as the line to it may be cut: the bar shows it,
 * and answers with it each time it is told something.
 *
 * `app.name` is this bar's alone: its way to the server, and how it finds the one before it in the same document, which
 * may be in a world that nobody reaches any more. `app.key` comes with all it says, as the chat could call the server by
 * the same way. `app.asks`: what was pressed in the one before did not reach the server.
 */
// biome-ignore lint/correctness/noUnusedVariables: `bars.ts` calls it.
const ompAppBar = (app) => {
  // The page itself only, no frame in it, and nothing that is no HTML.
  if (window.top !== window || !(document instanceof HTMLDocument)) return;
  const SILENT_MS = 30_000;
  /** The same while the server owes an answer to a press. */
  const OWED_MS = 600_000;
  const USED_MS = 3_000;
  /** The chat's press comes after its place was told, over a line that may be slow. */
  const CHATS_MS = 10_000;
  /** How long a picture may take: the bar would stay hidden for a chat that left meanwhile. */
  const HIDDEN_MS = 5_000;
  const AGAIN_MS = 1_000;

  /** What the person pressed last, in which chat's bar, until the server has heard of it. */
  let owed = null;
  const ends = new AbortController();
  const send = globalThis[app.name];
  const tell = (what) => send?.(JSON.stringify({ ...what, key: app.key }));
  // The one before hands over what it is owed, and goes.
  const handed = `${app.name}-owed`;
  const takes = ({ detail }) => {
    if (app.asks) owed = JSON.parse(detail);
  };
  document.addEventListener(handed, takes);
  document.dispatchEvent(new CustomEvent(app.name));
  document.removeEventListener(handed, takes);
  const leaves = () => {
    document.dispatchEvent(new CustomEvent(handed, { detail: JSON.stringify(owed) }));
    remove();
  };
  document.addEventListener(app.name, leaves, { signal: ends.signal });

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
      display: block !important; visibility: visible !important; content-visibility: visible !important;
      mask: none !important; mix-blend-mode: normal !important; clip: auto !important;
      translate: none !important; scale: none !important; rotate: none !important;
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
  let hidden = 0;
  let again = 0;
  /** How far the person moved the bar from its place. */
  let moved = null;
  /** Where the chat presses next: a press there is for the page. */
  let chats = null;
  /** What the person's press began on, where, and the bar's place then. */
  let press = null;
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
    if (owed?.press === "stop") return "Stopping…";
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
    for (const button of [over, stop]) button.style.display = owed?.press === "stop" ? "none" : "";
    if (moved !== null) bar.style.translate = `${moved.x}px ${moved.y}px`;
    bar.style.display = shows() ? "" : "none";
    if (!host.isConnected) {
      // No sooner than a second after the last time: a page that takes out what is not its own would never end with it.
      const wait = placed > 0 ? placed + AGAIN_MS - performance.now() : 0;
      if (wait > 0) {
        clearTimeout(again);
        again = setTimeout(draw, wait);
        return;
      }
      placed = performance.now();
      document.documentElement?.append(host);
    }
    if (host.getAttribute("popover") !== "manual") host.setAttribute("popover", "manual");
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
    const pressed = press.onto === stop ? "stop" : state.paused ? "give" : "take";
    owed = { press: pressed, chat: state.chat };
    // Shown at once; the server says it again.
    if (pressed !== "stop") state = { ...state, paused: pressed === "take" };
    tell({ t: pressed });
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

  const remove = () => {
    clearTimeout(silent);
    clearTimeout(again);
    watch.disconnect();
    ends.abort();
    away();
  };
  const isHeard = (said) => owed !== null && owed.press === (said.paused ? "take" : "give");
  globalThis.ompAppBarView = {
    /** What the server says now; answers with what the person pressed and it has not heard of. */
    set(said) {
      if (isHeard(said)) owed = null;
      const answer = owed && { ...owed, key: app.key };
      // Another chat is in the tab by now.
      if (owed !== null && owed.chat !== said.chat) owed = null;
      if (said.acts !== state?.acts) pointer(said.acts);
      state = { ...said };
      if (owed !== null && owed.press !== "stop") state.paused = owed.press === "take";
      if (said.presses !== null) {
        chats = { ...said.presses, until: performance.now() + CHATS_MS };
        pointer(true);
      }
      moved ??= said.moved;
      clearTimeout(silent);
      silent = setTimeout(away, owed === null ? SILENT_MS : OWED_MS);
      draw();
      return answer;
    },
    hide(now) {
      clearTimeout(hidden);
      bar.style.visibility = now ? "hidden" : "";
      if (now) hidden = setTimeout(() => ompAppBarView.hide(false), HIDDEN_MS);
    },
    remove,
  };
  look();
};
