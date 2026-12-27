// The window's zoom, as the web app's desktop window (`apps/ui/src/desktop/zoom.ts`, held to it by `tools/zoom.test.ts`):
// Ctrl+=, Ctrl+- and Ctrl+0 step through a browser's levels, and the level is kept for the next start. ES2016, as
// every qml/*.mjs.

export const ZOOM_LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];

/** The kept level, 1 when there is none or it is one these levels do not have. */
export function keptZoom(kept) {
    return ZOOM_LEVELS.indexOf(kept) >= 0 ? kept : 1;
}

/** The level one step in `direction` (1 or -1) from `current`; past either end it stays at the end. */
export function stepZoom(current, direction) {
    if (direction > 0) {
        for (let i = 0; i < ZOOM_LEVELS.length; i++) if (ZOOM_LEVELS[i] > current) return ZOOM_LEVELS[i];
    } else {
        for (let i = ZOOM_LEVELS.length - 1; i >= 0; i--) if (ZOOM_LEVELS[i] < current) return ZOOM_LEVELS[i];
    }
    return current;
}
