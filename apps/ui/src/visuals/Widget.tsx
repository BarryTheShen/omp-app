import { type ReactNode, useEffect, useRef, useState } from "react";
import { libScripts } from "./widgetLibs";
import { readTheme, themeVars, widgetHead } from "./widgetLook";

/**
 * A ` ```widget ` fence: a small page of its own (a canvas, a game) for what cards cannot do. It runs in an iframe with
 * `sandbox="allow-scripts"` only (an opaque origin: no cookies, storage or access to the app) and a policy that allows
 * no network; its document is posted in once the iframe is ready, so it never sits in the app's page as text. It
 * starts only once the reply has finished (`streaming` false), and tells its height, which the frame takes within
 * 120–800 px.
 */

const POLICY =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:";

/** The frame's first page: it takes the widget's document from the app, writes it, and reports its height. */
const BOOT = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>
addEventListener("message", function once(event) {
  if (event.source !== parent || typeof event.data !== "object" || event.data.kind !== "widget") return;
  removeEventListener("message", once);
  document.open();
  document.write(event.data.html);
  document.close();
  const tell = () => parent.postMessage({ kind: "widget-height", height: document.documentElement.scrollHeight }, "*");
  new ResizeObserver(tell).observe(document.documentElement);
  addEventListener("wheel", (turn) => parent.postMessage({ kind: "widget-wheel", by: turn.deltaY }, "*"), { passive: true });
  tell();
});
parent.postMessage({ kind: "widget-ready" }, "*");
</script>`;

export function Widget({
  source,
  libs,
  reserved,
  title,
  streaming,
}: {
  source: string;
  /** The fence's `libs="…"`: put into the frame before the widget's document (`widgetLibs.ts`). */
  libs?: readonly string[];
  reserved: number;
  title: string;
  streaming: boolean;
}): ReactNode {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(reserved);
  /** The widget told its height: until then the frame holds an estimate, and says that it is busy (`FigureDom`). */
  const [sized, setSized] = useState(false);
  const wanted = libs?.join(",") ?? "";
  useEffect(() => {
    if (streaming) return;
    const onMessage = (event: MessageEvent) => {
      const own = frame.current?.contentWindow;
      if (!own || event.source !== own || typeof event.data !== "object" || event.data === null)
        return;
      const data = event.data as { kind?: string; height?: number; by?: number };
      if (data.kind === "widget-ready") {
        void libScripts(wanted === "" ? undefined : wanted.split(",")).then((scripts) => {
          const html = `<meta http-equiv="Content-Security-Policy" content="${POLICY}">${widgetHead(readTheme())}${scripts}${source}`;
          own.postMessage({ kind: "widget", html }, "*");
        });
      } else if (data.kind === "widget-height" && typeof data.height === "number") {
        setHeight(Math.min(800, Math.max(120, Math.ceil(data.height))));
        setSized(true);
      } else if (data.kind === "widget-wheel") {
        // It scrolls the list around the frame, which hears of no wheel over one: a chat at its end took that back.
        const turn = { deltaY: Number(data.by) || 0, bubbles: true };
        frame.current?.dispatchEvent(new WheelEvent("wheel", turn));
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [source, wanted, streaming]);
  // A theme or light/dark change reaches the running widget: the app's root changes its class or data attributes.
  useEffect(() => {
    if (streaming) return;
    const watch = new MutationObserver(() =>
      frame.current?.contentWindow?.postMessage(
        { kind: "widget-theme", css: themeVars(readTheme()) },
        "*",
      ),
    );
    watch.observe(document.documentElement, { attributes: true });
    return () => watch.disconnect();
  }, [streaming]);
  if (streaming) {
    return (
      <div className="vf-placeholder" style={{ height: reserved }} aria-busy="true">
        <span>Starts when the reply is complete…</span>
      </div>
    );
  }
  return (
    <iframe
      ref={frame}
      className="vf-widget"
      title={title}
      sandbox="allow-scripts"
      srcDoc={BOOT}
      referrerPolicy="no-referrer"
      aria-busy={sized ? undefined : "true"}
      style={{ height }}
    />
  );
}
