/**
 * When a stopped chat continues by itself, in the reader's own clock: the time alone on the same day (`1:51 AM`), with
 * the weekday on a later one (`Mon 1:51 AM`).
 */
export function continueTime(at: number, now: number = Date.now()): string {
  const when = new Date(at);
  const time = when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return when.toDateString() === new Date(now).toDateString()
    ? time
    : `${when.toLocaleDateString([], { weekday: "short" })} ${time}`;
}
