/** Words that say a part is still waiting for what it shows. */
export const WAITING = /^(?:Reading|Loading|Connecting|Waiting|Looking|Fetching|Checking)\b.*…$/;
/** Words that say it could not, or that something other than words was written. */
export const FAILED = /could not|couldn't|failed to|went wrong|\bundefined\b|\[object|\bNaN\b/i;
