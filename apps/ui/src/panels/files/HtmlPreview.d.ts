import { type ReactNode } from "react";
/**
 * An HTML file as a browser shows it. Its frame is a page of the server's that is empty and takes the file's text from
 * here (`server.ts`, `PREVIEW_PATH`): it has a rule of its own, not the app's page's, which takes pictures and styles
 * from the app's address alone. No allow-same-origin: the file runs in an opaque origin, away from the app's cookies,
 * storage and page; its relative links lead nowhere, not to the app's address (`previewDocument`).
 */
export declare function HtmlPreview({ html, title, }: {
    readonly html: string;
    readonly title: string;
}): ReactNode;
