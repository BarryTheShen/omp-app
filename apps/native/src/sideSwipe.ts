/**
 * The side swipes (the chats list from the left, the details panel from the right, each shut the way it came) and
 * the lists under them decide by direction: a swipe that goes `SIDE_START` sideways before it goes `SIDE_GIVE_UP`
 * up or down is a swipe; one that goes up or down that far first is the list's scroll. Whichever line a finger
 * crosses first wins, so anything flatter than about 42° is a swipe: a thumb's sideways swipe drifts up or down as
 * it goes.
 *
 * Both lines sit before the list's own scrolling starts: iOS's scroll view begins after a few points of any move it
 * can scroll, and once it has begun the swipe can no longer start (react-native-gesture-handler never runs its pan
 * together with a native scroll view's). With the swipe starting at 24 pt, a swipe with any drift up or down was
 * the list's scroll before it got there (test iPhone, 2026-12-03); started first, the swipe keeps the list still.
 */

/** Sideways this far before the swipe starts. */
export const SIDE_START = 10;

/** Up or down this far before `SIDE_START` sideways, and the touch is the list's scroll. */
export const SIDE_GIVE_UP = 9;

/** The pan setting a side swipe adds: it gives up only once the touch is a scroll. */
export const SCROLL_FIRST: [number, number] = [-SIDE_GIVE_UP, SIDE_GIVE_UP];
