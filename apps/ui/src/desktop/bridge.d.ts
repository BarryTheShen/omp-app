/**
 * The desktop window's commands. Tauri's bridge is on the window's pages only; a browser has none. The window's engine
 * (WebKitGTK) gives a page nothing for a copied picture in its paste event, and a file a file manager copied may come as
 * its path alone, so the window reads them itself (`apps/desktop/src-tauri/src/clipboard.rs`); the window also opens
 * other servers and shows desktop notifications (`commands.rs` there).
 */
export interface Bridge {
    readonly invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}
/** Tauri's bridge when this page is in the desktop window; null in a browser. */
export declare function desktopBridge(): Bridge | null;
/**
 * The picture on the desktop window's clipboard, as a PNG file named for its paste. Null outside the window, or when
 * the clipboard holds no picture; a read the window refuses rejects.
 */
export declare function readDesktopClipboardPicture(sequence: number): Promise<File | null>;
/** A file a file manager copied, as the desktop window lists it: its name and its size in bytes. */
export interface CopiedFile {
    readonly name: string;
    readonly size: number;
}
/**
 * The files a file manager copied, read by the desktop window (#2833), as files the message box takes (a picture with
 * its type, so it goes to the model as one picked does). A file larger than `maxBytes` is not read: it comes back in
 * `tooLarge`. Null outside the window. A desktop app older than this rejects with the words for it.
 */
export declare function readDesktopClipboardFiles(maxBytes: number): Promise<{
    readonly files: readonly File[];
    readonly tooLarge: readonly CopiedFile[];
} | null>;
/**
 * The servers the desktop window can open: this computer's, and those on other computers it opened, newest first, by
 * computer name. `current` is the one it shows; null is this computer's. `names` holds the names the person gave them,
 * by host (none in a desktop app older than names).
 */
export interface DesktopServers {
    readonly current: string | null;
    readonly remote: readonly string[];
    readonly names: Readonly<Record<string, string>>;
}
export declare function desktopServers(bridge: Bridge): Promise<DesktopServers>;
/** A server's name for people: the one they gave it, else its address. */
export declare const serverLabel: (servers: DesktopServers, host: string) => string;
/** Names a server the window opened before; an empty name takes it away. */
export declare function renameDesktopServer(bridge: Bridge, host: string, name: string): Promise<unknown>;
/** Forgets a server the window opened before (not the one it shows). */
export declare function forgetDesktopServer(bridge: Bridge, host: string): Promise<unknown>;
/** Opens a server the window opened before in a new window; this window stays where it is. */
export declare function openDesktopServerWindow(bridge: Bridge, host: string): Promise<unknown>;
/** Whether a server the window opened before accepts a connection now; false for a desktop app without the check. */
export declare function checkDesktopServer(bridge: Bridge, host: string): Promise<boolean>;
/** Where the desktop window can go: a pasted link, a computer it opened before, or this computer's server. */
export type ServerChoice = {
    readonly kind: "link";
    readonly link: string;
} | {
    readonly kind: "host";
    readonly host: string;
} | {
    readonly kind: "local";
};
/**
 * Moves the desktop window to that server; the window then leaves this page for it. A refusal (a link of another shape,
 * a computer the window never opened) rejects with the window's reason.
 */
export declare function openDesktopServer(bridge: Bridge, choice: ServerChoice): Promise<unknown>;
/**
 * Opens another desktop window, on the server this window shows, at the next free window of the app. A refusal (the
 * server does not answer, or a desktop app older than New window) rejects with the words for it.
 */
export declare function openDesktopWindow(bridge: Bridge): Promise<unknown>;
/** A refusal's words: the window rejects a command with its reason as text. */
export declare const refusalText: (failure: unknown) => string;
/** A desktop notification from the window; nothing in a browser. The window never answers it. */
export declare function notifyDesktop(summary: string, body: string): void;
