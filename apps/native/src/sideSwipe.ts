/**
 * The side swipes (the chats list from the left, the details panel from the right, each shut the way it came) and
 * the lists under them decide by direction: a swipe that goes `SIDE_START` sideways before it goes `SIDE_GIVE_UP`
 * up or down is a swipe; one that goes up or down that far first is the list's scroll. Whichever line a finger
 * crosses first wins, so anything flatter than about 42° is a swipe: a thumb's sideways swipe drifts up or down as
 * it goes. (Before, the chats list gave up after 5 pt of drift, React Navigation's own limit, and the panel after
 * 14 pt: most swipes ended as scrolls.)
 */

/**
 * Sideways this far before the swipe starts: past iOS's own pan (about 10 pt), so a wide table or code block under
 * the finger scrolls sideways first (at 12 a sideways swipe on a wide table opened the panel, 2026-12-02).
 */
export const SIDE_START = 24;

/** Up or down this far before `SIDE_START` sideways, and the touch is the list's scroll. */
export const SIDE_GIVE_UP = 22;

/** The pan setting a side swipe adds: it gives up only once the touch is a scroll. */
export const SCROLL_FIRST: [number, number] = [-SIDE_GIVE_UP, SIDE_GIVE_UP];
