/**
 * Pages of ours around a file that iOS's web view is not given as it stands (`FramedPage`). An HTML file is in a frame
 * without an origin, as in the web app's Files panel: its programs and the network work, and nothing of the app or the
 * phone is in its reach. An SVG is a picture in its page: nothing in it runs, and it fetches nothing.
 */
import { previewDocument } from "../../ui/src/panels/files/previewDocument";

const page = (style: string, body: string): string =>
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;height:100%;background:#fff}${style}</style>${body}`;

export const htmlPage = (html: string): string =>
  page(
    "iframe{display:block;width:100%;height:100%;border:0}",
    `<iframe sandbox="allow-scripts" srcdoc="${previewDocument(html).replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></iframe>`,
  );

/** On white, as iOS itself shows one: most are drawn for paper. */
export const drawingPage = (svg: string): string =>
  page(
    "img{display:block;box-sizing:border-box;width:100%;height:100%;padding:12px;object-fit:contain}",
    `<img alt="" src="data:image/svg+xml,${encodeURIComponent(svg)}">`,
  );
