/** An HTML file or an SVG as a page (`framed.ts`), which iOS's web view takes from a file. */
import { useEffect, useMemo, useState } from "react";
import { drawingPage, htmlPage } from "./framed";
import { Preview } from "./Preview";
import { bringPage } from "./previews";

export function FramedPage({ kind, text }: { kind: "html" | "drawing"; text: string }) {
  const page = useMemo(() => (kind === "html" ? htmlPage : drawingPage)(text), [kind, text]);
  const [uri, setUri] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void bringPage(page).then((here) => live && setUri(here));
    return () => {
      live = false;
    };
  }, [page]);
  return uri === null ? null : <Preview uri={uri} />;
}
