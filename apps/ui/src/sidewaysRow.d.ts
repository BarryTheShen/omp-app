import { type RefCallback } from "react";
/**
 * A row of tabs or chips that scrolls sideways, styled `row-scroll` (#2802): it draws no scroll bar, since the desktop
 * window draws its own over the labels. A mouse wheel turned over the row scrolls it sideways (a touchpad's sideways
 * swipe already does), leaving the wheel to the page at either end; and the selected tab (`[aria-selected="true"]`) is
 * brought into view each time `selected` changes. The returned ref goes on the row.
 */
export declare function useSidewaysRow(selected: unknown): RefCallback<HTMLElement>;
