import { PREVIEW_PATH } from "@omp-app/contracts";
import { type ReactNode, useEffect, useRef } from "react";
import { previewDocument } from "./previewDocument";

/**
 * An HTML file as a browser shows it. Its frame is a page of the server's that is empty and takes the file's text from
 * here (`server.ts`, `PREVIEW_PATH`): it has a rule of its own, not the app's page's, which takes pictures and styles
 * from the app's address alone. No allow-same-origin: the file runs in an opaque origin, away from the app's cookies,
 * storage and page; its relative links lead nowhere, not to the app's address (`previewDocument`).
 */
export function HtmlPreview({
  html,
  title,
}: {
  readonly html: string;
  readonly title: string;
}): ReactNode {
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const own = frame.current;
    if (own === null) return;
    const onMessage = (event: MessageEvent) => {
      if (event.source !== own.contentWindow) return;
      if ((event.data as { kind?: unknown } | null)?.kind !== "preview-ready") return;
      own.contentWindow?.postMessage({ html: previewDocument(html) }, "*");
    };
    window.addEventListener("message", onMessage);
    // Each text begins with an empty page: what the one before left running is gone.
    own.src = PREVIEW_PATH;
    return () => window.removeEventListener("message", onMessage);
  }, [html]);
  return (
    <iframe ref={frame} title={title} sandbox="allow-scripts" className="h-full w-full bg-white" />
  );
}
