// The words and times of the line above the message box and of a failed request (#9), as the web app's
// (`chat/pauseClock.ts`, `chat/usagePause.ts`, `chat/continueTime.ts`). Times of day are formatted by the window
// (`clock(ms)`: "14:01" in its locale, `weekday(ms)`: "Mon"), as Qt's engine has no `Intl` options.

/** How long omp has been at its step, as the working line counts it: `7s`, `3m 05s`. */
export function workingClock(ms) {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    if (seconds < 60) return seconds + "s";
    const rest = String(seconds % 60);
    return Math.floor(seconds / 60) + "m " + (rest.length < 2 ? "0" + rest : rest) + "s";
}

const two = (value) => (value < 10 ? "0" : "") + value;

/** How long the chat has been paused, as omp's pause screen counts it: `0:07`, `12:34`, `1:02:03`. */
export function pauseClock(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const seconds = two(total % 60);
    const minutes = Math.floor(total / 60) % 60;
    const hours = Math.floor(total / 3600);
    return hours > 0 ? hours + ":" + two(minutes) + ":" + seconds : minutes + ":" + seconds;
}

/** A chat's own budget holds it (#14): its part of its provider's 5-hour window (`USAGE_BUDGET_HOLD_RULE`). */
const BUDGET_RULE = "@budget";

/** The chat's own mark holds it (#2781 part 3), not a usage rule (#2836). */
const markHold = (percent, hold) => percent !== null && percent !== undefined && hold.rule === undefined;

/** What holds a chat: "at 95% of anthropic's 5-hour limit", its budget's part, or the rule's condition. */
export function holdLimitWords(percent, hold) {
    if (hold.rule === BUDGET_RULE) return "at its own part of " + hold.providerId + "'s 5-hour window";
    if (markHold(percent, hold)) return "at " + percent + "% of " + hold.providerId + "'s 5-hour limit";
    switch (hold.reason === undefined ? "five_hour" : hold.reason) {
        case "weekly":
            return "by a usage rule: " + hold.providerId + "'s weekly window";
        case "pace":
            return "by a usage rule: the pace of " + hold.providerId + "'s 5-hour window";
        case "hours":
            return "by a usage rule's hours";
        default:
            return "by a usage rule: " + hold.providerId + "'s 5-hour window";
    }
}

/** When a held chat goes on: at the hold's expected end, or once a reading says so. */
export function holdResumeWords(percent, hold, clock) {
    if (hold.until !== null && hold.until !== undefined) return "resumes at " + clock(hold.until);
    if (hold.rule === BUDGET_RULE) return "resumes when the window resets";
    return markHold(percent, hold)
        ? "resumes once its usage is under " + percent + "% again"
        : "resumes once the rule's condition ends";
}

/** The paused line's reason for a held chat: "At 95% of anthropic's 5-hour limit · resumes at 14:01". */
export function holdReason(percent, hold, clock) {
    const limit = holdLimitWords(percent, hold);
    return limit.charAt(0).toUpperCase() + limit.slice(1) + " · " + holdResumeWords(percent, hold, clock);
}

/** When a stopped chat continues by itself: the time alone on the same day, with the weekday on a later one. */
export function continueTime(at, now, clock, weekday) {
    const when = new Date(at);
    const today = new Date(now);
    const sameDay = when.getFullYear() === today.getFullYear() && when.getMonth() === today.getMonth()
        && when.getDate() === today.getDate();
    return sameDay ? clock(at) : weekday(at) + " " + clock(at);
}
