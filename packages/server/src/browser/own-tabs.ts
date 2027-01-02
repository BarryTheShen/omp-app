/** What the app itself does in the tabs of the person's own browser: it looks into them, shows them and closes them. */
import type { BrowserFrame } from "@omp-app/contracts";
import type { AppLine } from "./app-line";
import type { CdpConnection } from "./cdp";

/** The picture of a tab on a card: small, and a new one this often. */
const FILM = { format: "jpeg", quality: 50, maxWidth: 640, maxHeight: 640 };
const PICTURE_MS = 2_500;
/** A page that did not answer by then is busy, or shows a dialog. */
const ANSWER_MS = 5_000;

/** Whether a form in the page holds something that was entered; the parts of a page that are built as one element too. */
const FILLED = `(() => {
  const entered = /^(text|email|tel|url|number|password|date|time|month|week|datetime-local|file)$/;
  const filled = (root) => [...root.querySelectorAll("*")].some((field) => {
    if (field.shadowRoot && filled(field.shadowRoot)) return true;
    const writes = field.matches("textarea") || (field.matches("input") && entered.test(field.type));
    const text = writes ? field.value : field.matches("[contenteditable]") ? field.textContent : "";
    return text.trim() !== "" && field.checkVisibility();
  });
  return filled(document);
})()`;

/**
 * A small picture of the page as it is now. Chrome draws a page that is not in front only for somebody who films it, and
 * the film's first frame is then the page as it was drawn last, so a picture is taken beside it; in the page in front
 * that would flicker, and the frame is right.
 */
async function pictureOf(line: CdpConnection, session: string): Promise<BrowserFrame> {
  const visible = Promise.withResolvers<boolean>();
  const frame = Promise.withResolvers<BrowserFrame>();
  const off = line.on(({ method, params, sessionId }) => {
    if (sessionId !== session) return;
    if (method === "Page.screencastVisibilityChanged") visible.resolve(params.visible === true);
    if (method !== "Page.screencastFrame") return;
    const { deviceWidth = 0, deviceHeight = 0 } = params.metadata as Record<string, number>;
    frame.resolve({
      data: String(params.data),
      width: Math.round(deviceWidth),
      height: Math.round(deviceHeight),
    });
  });
  try {
    await line.send("Page.startScreencast", FILM, session);
    if (await visible.promise) return await frame.promise;
    const { cssVisualViewport: view } = await line.send<{
      cssVisualViewport: Record<"pageX" | "pageY" | "clientWidth" | "clientHeight", number>;
    }>("Page.getLayoutMetrics", {}, session);
    const { pageX: x, pageY: y, clientWidth: width, clientHeight: height } = view;
    const clip = { x, y, width, height, scale: Math.min(1, FILM.maxWidth / width) };
    const shot = { format: FILM.format, quality: FILM.quality, clip };
    const { data } = await line.send<{ data: string }>("Page.captureScreenshot", shot, session);
    return { data, width: Math.round(width), height: Math.round(height) };
  } finally {
    off();
    void line.send("Page.stopScreencast", {}, session).catch(() => undefined);
  }
}

export class OwnTabs {
  readonly #line: AppLine;

  constructor(line: AppLine) {
    this.#line = line;
  }

  async close(tab: string): Promise<void> {
    await this.#line.now()?.send("Target.closeTarget", { targetId: `PAGE${tab}` });
  }

  /** Brings a tab to the front in its window. */
  async show(tab: string): Promise<void> {
    await this.#line.now()?.send("Target.activateTarget", { targetId: `PAGE${tab}` });
  }

  /** Whether the page has a form with something entered; a page that does not say counts as one that has. */
  async filled(tab: string): Promise<boolean> {
    const looked = this.#in(tab, async (line, session) => {
      const call = { expression: FILLED, returnByValue: true };
      const { result } = await line.send<{ result: { value?: unknown } }>(
        "Runtime.evaluate",
        call,
        session,
      );
      return result.value !== false;
    }).catch(() => true);
    return Promise.race([looked, Bun.sleep(ANSWER_MS).then(() => true)]);
  }

  /** Small pictures of a tab, a new one every few seconds if it has changed, until the returned function runs. */
  watch(tab: string, seen: (picture: BrowserFrame) => void): () => void {
    const { promise: over, resolve: stop } = Promise.withResolvers<null>();
    void this.#in(tab, async (line, session) => {
      line.onClose(() => stop(null));
      let last = "";
      for (;;) {
        const picture = await Promise.race([over, pictureOf(line, session)]);
        if (picture === null) return;
        if (picture.data !== last) seen(picture);
        last = picture.data;
        if ((await Promise.race([over, Bun.sleep(PICTURE_MS)])) === null) return;
      }
    }).catch(() => undefined);
    return () => stop(null);
  }

  /** Does something with a session in a tab. */
  async #in<T>(
    tab: string,
    work: (line: CdpConnection, session: string) => Promise<T>,
  ): Promise<T> {
    const line = this.#line.now();
    if (line === null) throw new Error("The browser is not connected.");
    const { sessionId } = await line.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId: `PAGE${tab}`,
      flatten: true,
    });
    try {
      return await work(line, sessionId);
    } finally {
      void line.send("Target.detachFromTarget", { sessionId }).catch(() => undefined);
    }
  }
}
