/**
 * An HTML file as the Files preview shows it, in a sandboxed frame. Such a frame resolves a page's relative links against
 * the app's own address, so its stylesheets, pictures and fetches went to the app (every engine asks; WebKit logs the
 * misses). With this base they lead nowhere: the preview loads nothing from the app's address. Share as a page shows the
 * page with its files. A doctype stays first, so the page keeps its rendering mode.
 */
export declare function previewDocument(html: string): string;
