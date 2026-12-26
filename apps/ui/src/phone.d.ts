/** Tailwind's `sm` breakpoint: below it, the phone's layout, with one pane. */
export declare const PHONE = "(max-width: 639px)";
/** Whether the page has the phone's layout now. */
export declare function isPhone(): boolean;
/** A tablet: a touch screen as the main pointer, wider than a phone; the CSS `tablet:` variant is the same query. */
export declare const TABLET = "(pointer: coarse) and (min-width: 640px)";
/** Whether the page is on a tablet now. */
export declare function isTablet(): boolean;
/** Whether the page has the phone's layout, following the window's width. */
export declare function usePhone(): boolean;
/** The CSS `short:` variant: a phone on its side, an iPad's small window, a short computer window. */
export declare const SHORT = "(max-height: 700px)";
/** Whether the window is short now (`SHORT`): the chat list then keeps its room for chats. */
export declare function useShort(): boolean;
