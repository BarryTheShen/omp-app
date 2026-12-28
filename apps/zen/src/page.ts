/**
 * What the extension runs inside its tab, through `scripting.executeScript`: Firefox sends each function's source to the
 * page, so a function here uses nothing outside itself (no imports, no helpers of this module), and takes and returns only
 * plain data.
 *
 * Each takes omp app's own origins first (`appOrigins` in `tools.ts`: its address and, for an app on this computer, the
 * other loopback names of it) and refuses to run on a page of them (`OFF_LIMITS` in `tools.ts`, the same words): the check
 * runs in the page itself, so a tab that went to the app a moment before is refused too. So is any page with omp app's
 * root marker (`data-app-root` on the app's and the lite view's root, `data-omp-app` on its pairing, no-link, refused,
 * failed and connecting screens), whatever address it came by: the app may be reached at an address the panel was not
 * given. A chat acting on the app's pages could answer its own approvals, a pairing request or the settings.
 */

export interface PageLink {
  readonly text: string;
  readonly href: string;
}

export interface PageReading {
  readonly title: string;
  readonly url: string;
  readonly selection: string;
  readonly text: string;
  /** The page had more text than was read. */
  readonly truncated: boolean;
  readonly links: readonly PageLink[];
}

/** Either what was done, or why not, in a sentence. */
export type PageOutcome =
  | { readonly done: string }
  | { readonly error: string }
  /** Nothing was done: it leads to this address, on a site that is not open to the chat yet (`Sites`). */
  | { readonly leads: string };

/** The page's title, address, selection, text (the first `maxChars`) and its first `maxLinks` web links. */
export function readPage(
  blocked: readonly string[],
  maxChars: number,
  maxLinks: number,
): PageReading {
  if (
    blocked.includes(location.origin) ||
    document.querySelector("[data-app-root], [data-omp-app]") !== null
  )
    throw new Error("omp app's own pages are off limits to this panel.");
  // A title, an address or a link of any length would make one reading as long as the page wants.
  const LONGEST = 2_000;
  const collapse = (value: string): string =>
    value
      .replace(/[ \t\u00a0]+/g, " ")
      .replace(/\n[ \t]*\n(\s*\n)+/g, "\n\n")
      .trim();
  const full = collapse(document.body?.innerText ?? "");
  const links: PageLink[] = [];
  for (const anchor of Array.from(document.querySelectorAll("a[href]"))) {
    if (links.length >= maxLinks) break;
    const href = (anchor as HTMLAnchorElement).href;
    if (!/^https?:/i.test(href)) continue;
    const text = collapse(
      (anchor as HTMLElement).innerText || anchor.getAttribute("aria-label") || "",
    ).slice(0, 120);
    links.push({ text, href: href.slice(0, LONGEST) });
  }
  return {
    title: document.title.slice(0, LONGEST),
    url: location.href.slice(0, LONGEST),
    selection: collapse(String(getSelection() ?? "")).slice(0, 8_000),
    text: full.slice(0, maxChars),
    truncated: full.length > maxChars,
    links,
  };
}

/** Clicks the element `selector` matches, or the first visible link or button whose words hold `text`. */
export function clickTarget(
  blocked: readonly string[],
  selector: string | null,
  text: string | null,
  open: readonly string[],
): PageOutcome {
  if (
    blocked.includes(location.origin) ||
    document.querySelector("[data-app-root], [data-omp-app]") !== null
  )
    throw new Error("omp app's own pages are off limits to this panel.");
  const visible = (element: Element): boolean => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width > 0 && box.height > 0 && style.visibility !== "hidden";
  };
  // A field's value is what the person typed, or a password the browser filled: only a button's value is its words.
  const buttonValue = (element: Element): string =>
    element instanceof HTMLInputElement && /^(button|submit|reset)$/i.test(element.type)
      ? element.value
      : "";
  const wordsOf = (element: Element): string =>
    (
      (element as HTMLElement).innerText ||
      element.getAttribute("aria-label") ||
      buttonValue(element) ||
      element.getAttribute("title") ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim();
  const named = (element: Element): string => {
    const words = wordsOf(element).slice(0, 80);
    return `${element.tagName.toLowerCase()}${words === "" ? "" : ` “${words}”`}`;
  };
  let target: Element | null = null;
  if (selector !== null) {
    try {
      target = document.querySelector(selector);
    } catch {
      return { error: `"${selector}" is not a CSS selector.` };
    }
    if (target === null) return { error: `Nothing on the page matches "${selector}".` };
  } else if (text !== null) {
    const wanted = text.replace(/\s+/g, " ").trim().toLowerCase();
    const clickable = Array.from(
      document.querySelectorAll(
        "a, button, summary, label, input[type=button], input[type=submit], input[type=checkbox], input[type=radio], [role=button], [role=link], [role=tab], [role=menuitem], [role=option], [role=checkbox]",
      ),
    );
    target =
      clickable.find((element) => visible(element) && wordsOf(element).toLowerCase() === wanted) ??
      clickable.find(
        (element) => visible(element) && wordsOf(element).toLowerCase().includes(wanted),
      ) ??
      null;
    if (target === null) return { error: `No visible link or button says "${text}".` };
  } else {
    return { error: "Say what to click: a CSS selector, or the words on it." };
  }
  // Where the click leads, by the link or the form it is on: another site only once the person let the chat go there.
  const link = target.closest("a[href], area[href]");
  const send = target.closest("button, input[type=submit], input[type=image]");
  const address =
    link !== null
      ? link.getAttribute("href")
      : (send?.getAttribute("formaction") ?? send?.closest("form")?.getAttribute("action"));
  try {
    const goes = new URL(address ?? "", document.baseURI);
    if (/^https?:$/.test(goes.protocol) && !open.includes(goes.host.replace(/^www\./, "")))
      return { leads: goes.href };
  } catch {
    // Not an address: the page decides what the click does.
  }
  (target as HTMLElement).scrollIntoView({ block: "center" });
  (target as HTMLElement).click();
  return { done: `Clicked ${named(target)}.` };
}

/** Types `text` into the field `selector` matches (or the one with the focus), as a person would; `submit` sends its form. */
export function typeInto(
  blocked: readonly string[],
  selector: string | null,
  text: string,
  submit: boolean,
  open: readonly string[],
): PageOutcome {
  if (
    blocked.includes(location.origin) ||
    document.querySelector("[data-app-root], [data-omp-app]") !== null
  )
    throw new Error("omp app's own pages are off limits to this panel.");
  let field: Element | null = null;
  if (selector !== null) {
    try {
      field = document.querySelector(selector);
    } catch {
      return { error: `"${selector}" is not a CSS selector.` };
    }
    if (field === null) return { error: `Nothing on the page matches "${selector}".` };
  } else {
    field = document.activeElement;
    if (field === null || field === document.body)
      return { error: "No field has the focus: say which field, with a CSS selector." };
  }
  const isText = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
  const rich = (field as HTMLElement).isContentEditable;
  if (!isText && !rich)
    return { error: `The ${field.tagName.toLowerCase()} is not a field to type into.` };
  // A form that sends to another site, only once the person let the chat go there.
  const action = submit ? field.closest("form")?.getAttribute("action") : null;
  if (action) {
    const goes = new URL(action, document.baseURI);
    if (/^https?:$/.test(goes.protocol) && !open.includes(goes.host.replace(/^www\./, "")))
      return { leads: goes.href };
  }
  (field as HTMLElement).focus();
  if (isText) {
    // The element's own setter, not the page's: a page that tracks its fields (React) then sees the change.
    const prototype =
      field instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    document.execCommand("selectAll");
    document.execCommand("insertText", false, text);
  }
  if (submit) {
    const form = (field as HTMLInputElement).form ?? field.closest("form");
    if (form !== null) form.requestSubmit();
    else {
      for (const type of ["keydown", "keypress", "keyup"])
        field.dispatchEvent(
          new KeyboardEvent(type, { key: "Enter", code: "Enter", bubbles: true }),
        );
    }
  }
  return {
    done: `Typed ${text.length} characters into the ${field.tagName.toLowerCase()}${submit ? ", and sent it" : ""}.`,
  };
}

/** Scrolls to the top or the bottom, by some pixels, or to the element `selector` matches. */
export function scrollPage(
  blocked: readonly string[],
  to: "top" | "bottom" | null,
  by: number | null,
  selector: string | null,
): PageOutcome {
  if (
    blocked.includes(location.origin) ||
    document.querySelector("[data-app-root], [data-omp-app]") !== null
  )
    throw new Error("omp app's own pages are off limits to this panel.");
  if (selector !== null) {
    let target: Element | null;
    try {
      target = document.querySelector(selector);
    } catch {
      return { error: `"${selector}" is not a CSS selector.` };
    }
    if (target === null) return { error: `Nothing on the page matches "${selector}".` };
    target.scrollIntoView({ block: "center" });
  } else if (to === "top") window.scrollTo(0, 0);
  else if (to === "bottom") window.scrollTo(0, document.documentElement.scrollHeight);
  else if (by !== null) window.scrollBy(0, by);
  else return { error: "Say where to: top, bottom, some pixels, or a CSS selector." };
  const height = document.documentElement.scrollHeight;
  return { done: `The page is at ${Math.round(window.scrollY)} of ${height} pixels.` };
}

/** Whether the page's text holds `text`, in any case. */
export function hasText(blocked: readonly string[], text: string): boolean {
  if (
    blocked.includes(location.origin) ||
    document.querySelector("[data-app-root], [data-omp-app]") !== null
  )
    throw new Error("omp app's own pages are off limits to this panel.");
  return (document.body?.innerText ?? "").toLowerCase().includes(text.toLowerCase());
}

/**
 * Refuses omp app's own pages, as every page function does, for a tool that needs no other page function to run (the
 * picture): it throws the same words on a page of the app and does nothing elsewhere.
 */
export function refuseApp(blocked: readonly string[]): void {
  if (
    blocked.includes(location.origin) ||
    document.querySelector("[data-app-root], [data-omp-app]") !== null
  )
    throw new Error("omp app's own pages are off limits to this panel.");
}

export interface TranscriptReading {
  readonly title: string;
  readonly url: string;
  /** The video's length and where it is, in seconds; null without a video. */
  readonly duration: number | null;
  readonly at: number | null;
  /** Where the lines came from ("YouTube's transcript", "the video's English track"); empty when none was found. */
  readonly source: string;
  /** `[m:ss] words`, one line each, in the range asked for. */
  readonly lines: readonly string[];
  /** All the lines the transcript has, and whether more were in the range than `maxChars` took. */
  readonly total: number;
  readonly truncated: boolean;
}

/**
 * The transcript of the video on the page, with times: YouTube's own (its Show transcript panel, opened for the reading
 * and shut again if it was shut), else the video's caption track (loaded hidden for the reading when it is off). Only
 * the lines from `from` to `to` seconds (either left out: the start or the end), at most `maxChars` of them.
 */
export async function videoTranscript(
  blocked: readonly string[],
  from: number | null,
  to: number | null,
  maxChars: number,
): Promise<TranscriptReading> {
  if (
    blocked.includes(location.origin) ||
    document.querySelector("[data-app-root], [data-omp-app]") !== null
  )
    throw new Error("omp app's own pages are off limits to this panel.");
  const pause = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
  const clock = (seconds: number): string => {
    const whole = Math.max(0, Math.floor(seconds));
    const [hours, minutes, rest] = [
      Math.floor(whole / 3600),
      Math.floor((whole % 3600) / 60),
      whole % 60,
    ];
    const two = (value: number): string => String(value).padStart(2, "0");
    return hours > 0 ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`;
  };
  const video =
    Array.from(document.querySelectorAll("video"))
      .filter((each) => Number.isFinite(each.duration) && each.duration > 0)
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ?? null;
  let cues: { at: number; text: string }[] = [];
  let source = "";

  if (/(^|\.)youtube\.com$/.test(location.hostname)) {
    // Its panel's lines, in the look YouTube shows now and the one before it.
    const segments = (): { at: number; text: string }[] =>
      [
        ...Array.from(document.querySelectorAll("transcript-segment-view-model")).map((segment) => [
          segment.querySelector(".ytwTranscriptSegmentViewModelTimestamp")?.textContent ?? "",
          segment.querySelector(".ytAttributedStringHost")?.textContent ?? "",
        ]),
        ...Array.from(document.querySelectorAll("ytd-transcript-segment-renderer")).map(
          (segment) => [
            segment.querySelector(".segment-timestamp")?.textContent ?? "",
            segment.querySelector(".segment-text")?.textContent ?? "",
          ],
        ),
      ].flatMap(([stamp = "", text = ""]) =>
        /^\d+(:\d+)+$/.test(stamp.trim()) && text.trim() !== ""
          ? [
              {
                at: stamp
                  .trim()
                  .split(":")
                  .reduce((sum, part) => sum * 60 + Number(part), 0),
                text: text.replace(/\s+/g, " ").trim(),
              },
            ]
          : [],
      );
    cues = segments();
    if (cues.length === 0) {
      const show = Array.from(document.querySelectorAll("button")).find((button) =>
        /^show transcript$/i.test(
          (button.getAttribute("aria-label") ?? button.textContent ?? "").trim(),
        ),
      );
      if (show !== undefined) {
        show.click();
        for (let waited = 0; waited < 10_000 && cues.length === 0; waited += 250) {
          await pause(250);
          cues = segments();
        }
        // Shut again, as it was: the panel's own close button.
        const panel = document
          .querySelector("transcript-segment-view-model, ytd-transcript-segment-renderer")
          ?.closest("ytd-engagement-panel-section-list-renderer");
        const close = panel?.querySelector<HTMLElement>('button[aria-label^="Close" i]');
        close?.click();
      }
    }
    if (cues.length > 0) source = "YouTube's transcript";
  }

  // The playing video's tracks, or those of a video still loading.
  const captioned =
    video ??
    Array.from(document.querySelectorAll("video")).find((each) => each.textTracks.length > 0) ??
    null;
  if (cues.length === 0 && captioned !== null) {
    const tracks = Array.from(captioned.textTracks).filter(
      (track) => track.kind === "subtitles" || track.kind === "captions",
    );
    const track = tracks.find((each) => each.mode === "showing") ?? tracks[0];
    if (track !== undefined) {
      const was = track.mode;
      if (was === "disabled") track.mode = "hidden";
      for (let waited = 0; waited < 3_000 && (track.cues?.length ?? 0) === 0; waited += 150)
        await pause(150);
      cues = Array.from(track.cues ?? []).map((cue) => ({
        at: cue.startTime,
        text: ((cue as VTTCue).text ?? "")
          .replace(/<[^>]+>/g, "")
          .replace(/\s+/g, " ")
          .trim(),
      }));
      if (was === "disabled") track.mode = "disabled";
      if (cues.length > 0)
        source = `the video's ${track.label || track.language || "caption"} track`;
    }
  }

  const lines: string[] = [];
  let length = 0;
  let truncated = false;
  for (const cue of cues) {
    if ((from !== null && cue.at < from) || (to !== null && cue.at > to) || cue.text === "")
      continue;
    const line = `[${clock(cue.at)}] ${cue.text}`;
    if (length + line.length > maxChars) {
      truncated = true;
      break;
    }
    lines.push(line);
    length += line.length + 1;
  }
  return {
    title: document.title.slice(0, 2_000),
    url: location.href.slice(0, 2_000),
    duration: video === null ? null : video.duration,
    at: video === null ? null : video.currentTime,
    source,
    lines,
    total: cues.length,
    truncated,
  };
}

/**
 * Tells the panel what the person sees of the page, until the page is left: run once in the bound tab after each load.
 * Firefox gives the function its extension's `browser` in the page's content-script world. It sends the text on screen
 * (`visible`, at most `maxChars`, headed by how far down the page it is) at once and a moment after each scroll, resize
 * or selection, and what is selected; math the page draws with KaTeX goes as its TeX source, as the page was written. On
 * omp app's own pages it watches nothing, and it looks again at each change, since the app may draw itself after this was
 * installed. A page script can select text by itself, and the selection goes with the person's messages: a selection
 * counts only when it follows the person's own pointer or key, which a script cannot fake but can react to.
 */
export function watchView(blocked: readonly string[], maxChars: number): void {
  const appPage = (): boolean =>
    blocked.includes(location.origin) ||
    document.querySelector("[data-app-root], [data-omp-app]") !== null;
  if (appPage()) return;
  const flag = "__ompAppWatchesView";
  const scope = window as unknown as Record<string, unknown>;
  if (scope[flag] === true) return;
  scope[flag] = true;
  let lastTrusted = 0;
  const trust = (event: Event): void => {
    if (event.isTrusted) lastTrusted = Date.now();
  };
  for (const type of ["pointerdown", "pointerup", "mouseup", "touchend", "keydown", "keyup"])
    document.addEventListener(type, trust, true);
  // A drag that selects goes on after the pointer went down: its moves with a button held count too.
  document.addEventListener(
    "pointermove",
    (event) => {
      if (event.isTrusted && event.buttons !== 0) lastTrusted = Date.now();
    },
    true,
  );

  const SKIPPED = new Set([
    "SCRIPT",
    "STYLE",
    "NOSCRIPT",
    "TEMPLATE",
    "SVG",
    "CANVAS",
    "VIDEO",
    "AUDIO",
  ]);
  const onScreen = (rects: DOMRectList): boolean => {
    for (const rect of Array.from(rects))
      if (rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < innerHeight)
        return true;
    return false;
  };
  const blockOf = (node: Node): Element | null => {
    let element = node.parentElement;
    while (element !== null && element !== document.body) {
      const display = getComputedStyle(element).display;
      if (display !== "inline" && display !== "contents") return element;
      element = element.parentElement;
    }
    return element;
  };
  let looks = 0;
  /**
   * The text on screen: whole text nodes that show in the window, a line between blocks, KaTeX as `$…$`. Any part of
   * the page may hold what shows (a dialog stands anywhere in it), so all of it is read, in short stretches: a very long
   * page draws its own frames in between. Null when a later look began meanwhile.
   */
  const visibleText = async (): Promise<string | null> => {
    const look = ++looks;
    let pauseAt = performance.now() + 8;
    if (document.body === null) return "";
    const parts: string[] = [];
    let length = 0;
    let lastBlock: Element | null = null;
    const add = (piece: string, block: Element | null): void => {
      if (lastBlock !== null && block !== lastBlock) parts.push("\n");
      lastBlock = block;
      parts.push(piece);
      length += piece.length;
    };
    // Drawn math is read as its source, once: the filter takes it and leaves out its drawing and MathML copy.
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode: (node) => {
          if (!(node instanceof Element)) return NodeFilter.FILTER_ACCEPT;
          if (
            SKIPPED.has(node.tagName.toUpperCase()) ||
            node.getAttribute("aria-hidden") === "true"
          )
            return NodeFilter.FILTER_REJECT;
          if (!node.classList.contains("katex")) return NodeFilter.FILTER_SKIP;
          const tex =
            node.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? "";
          if (tex !== "" && onScreen(node.getClientRects()))
            add(
              node.closest(".katex-display") === null ? `$${tex}$` : `\n$$${tex}$$\n`,
              blockOf(node),
            );
          return NodeFilter.FILTER_REJECT;
        },
      },
    );
    const range = document.createRange();
    for (
      let node = walker.nextNode();
      node !== null && length < maxChars;
      node = walker.nextNode()
    ) {
      if (performance.now() > pauseAt) {
        await new Promise((done) => setTimeout(done));
        if (look !== looks) return null;
        // The page took away where the reading stood: nothing follows it any more.
        if (!node.isConnected) return visibleText();
        pauseAt = performance.now() + 8;
      }
      const text = (node.textContent ?? "").replace(/\s+/g, " ");
      if (text.trim() === "") continue;
      range.selectNodeContents(node);
      if (onScreen(range.getClientRects())) add(text, blockOf(node));
    }
    return parts
      .join("")
      .replace(/[ \t]*\n[ \t]*/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
      .slice(0, maxChars);
  };
  const clock = (seconds: number): string => {
    const whole = Math.max(0, Math.floor(seconds));
    const [hours, minutes, rest] = [
      Math.floor(whole / 3600),
      Math.floor((whole % 3600) / 60),
      whole % 60,
    ];
    const two = (value: number): string => String(value).padStart(2, "0");
    return hours > 0 ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`;
  };
  /** The largest playable video on screen: where it is, whether it plays, and its captions now (when they show). */
  const shownVideo = (): HTMLVideoElement | null =>
    Array.from(document.querySelectorAll("video"))
      .filter(
        (each) =>
          Number.isFinite(each.duration) && each.duration > 0 && onScreen(each.getClientRects()),
      )
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0] ?? null;
  const videoLine = (): string => {
    const video = shownVideo();
    if (video === null) return "";
    let captions = Array.from(document.querySelectorAll(".ytp-caption-segment"))
      .map((segment) => segment.textContent ?? "")
      .join(" ");
    if (captions.trim() === "")
      for (const track of Array.from(video.textTracks))
        if (track.mode !== "disabled")
          for (const cue of Array.from(track.activeCues ?? []))
            captions += ` ${(cue as VTTCue).text ?? ""}`;
    captions = captions
      .replace(/<[^>]+>/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 400);
    return [
      `Video: ${clock(video.currentTime)} of ${clock(video.duration)}, ${video.paused ? "paused" : "playing"}.`,
      captions === "" ? "" : ` Captions now: ${captions}`,
      " Its transcript, with times: the video_transcript tool.",
    ].join("");
  };
  const send = async (): Promise<void> => {
    if (appPage()) return;
    const selected =
      Date.now() - lastTrusted <= 1_000 ? String(getSelection() ?? "").slice(0, 8_000) : null;
    const height = document.documentElement.scrollHeight;
    const down = height <= innerHeight ? 0 : Math.round((scrollY / (height - innerHeight)) * 100);
    const shown = await visibleText();
    if (shown === null || appPage()) return;
    const visible = shown === "" ? "" : `On screen now, ${down}% down the page:\n${shown}`;
    browser.runtime
      .sendMessage({
        type: "omp-app-view",
        visible,
        video: videoLine(),
        ...(selected === null ? {} : { selection: selected }),
      })
      .catch(() => undefined);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = (): void => {
    clearTimeout(timer);
    timer = setTimeout(send, 300);
  };
  addEventListener("scroll", soon, { capture: true, passive: true });
  addEventListener("resize", soon, { passive: true });
  document.addEventListener("selectionchange", () => {
    if (Date.now() - lastTrusted <= 1_000) soon();
  });
  // A video's events do not bubble: heard on the way down. While one plays, where it is goes again every 5 seconds.
  for (const type of ["play", "pause", "seeked", "loadedmetadata"])
    document.addEventListener(type, soon, true);
  setInterval(() => {
    const video = shownVideo();
    if (video !== null && !video.paused) soon();
  }, 5_000);
  void send();
}
