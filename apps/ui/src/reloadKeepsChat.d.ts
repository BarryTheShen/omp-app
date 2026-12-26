/** The next load of this page comes back to the chat shown now (the app's own reload, or the iPhone app's new pages). */
export declare function keepChatOnNextLoad(): void;
/** Reloads the page; the chat shown now is shown again after it. */
export declare function reloadKeepingChat(): void;
/** The app's pages over the chats: one that a part's reload was for is open again after it. */
export type AppPage = "settings" | "dashboard";
/**
 * Loads the app again because a part of it comes no other way (`PartLost`, `parts.ts`): the chat, and `page`, are open
 * again after it. False where it does not: the app is not on this device (`public/sw.js`), and with the server away
 * nothing would be left of it; it would cut something off; or it was done for this a moment ago.
 */
export declare function reloadForPart(page: AppPage | null): boolean;
export declare const openAgain: AppPage | null;
/** Whether this page load comes back to the chat the page showed, read once as the page loads (the mark is used up). */
export declare const loadKeepsChat: boolean;
