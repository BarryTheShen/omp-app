// The Ports panel's groups and words as the web app's (`panels/ports/PortsPanel.tsx`, `fmtDuration` of
// `vendor/collab-web/lib/format.ts`), held to them by `tools/ports.test.ts`. ES2016, as Qt's engine reads it.

/** How long, as the web's `fmtDuration`: "850ms", "12.5s", "3m07s", "2h05m". */
export function fmtDuration(ms) {
  if (!isFinite(ms) || ms < 0) return "0ms";
  if (ms < 1000) return Math.round(ms) + "ms";
  const s = ms / 1000;
  if (s < 60) return s.toFixed(1) + "s";
  const min = Math.floor(s / 60);
  const pad = (n) => (n < 10 ? "0" : "") + n;
  if (min < 60) return min + "m" + pad(Math.round(s % 60)) + "s";
  const h = Math.floor(min / 60);
  return h + "h" + pad(min % 60) + "m";
}

/** The share of a listening service, when it is shared. */
export function shareOf(list, service) {
  for (let at = 0; at < list.shares.length; at++) {
    const share = list.shares[at];
    if (share.kind === "service" && share.port === service.port) return share;
  }
  return undefined;
}

/**
 * The panel's groups: the chats' services and the shared ones first, every other listening port folded away, then the
 * shared pages.
 */
export function groupsOf(list) {
  const mine = (service) => service.threadId !== null || shareOf(list, service) !== undefined;
  return {
    ours: list.services.filter(mine),
    others: list.services.filter((service) => !mine(service)),
    pages: list.shares.filter((share) => share.kind === "page"),
  };
}

/** The line at the top: whether anything can be shared. */
export function addressNote(list) {
  return list.address === null
    ? "This machine has no address for shares, so nothing can be shared."
    : "Shared services and pages open only on devices paired with the app, each at an address of its own.";
}

/** Why the list could not be read: an app server from before shares refuses their port as unknown. */
export function listProblem(code, message) {
  return code === "not_found" || code === "invalid_args"
    ? "This server can't share pages yet: it needs the app's next update."
    : "Could not list the services: " + message;
}

/** A service's program, else whose it is. */
export function programWords(service) {
  return service.program === null ? "another user's program" : service.program;
}

/** How long a service has run; "" when the app cannot tell. */
export function runningWords(service, now) {
  return service.startedAt === null ? "" : "running " + fmtDuration(now - service.startedAt);
}

/** Who opened a share, after "Shared by itself." when a chat's service was shared without a click. */
export function openedWords(share) {
  return (share.automatic ? "Shared by itself. " : "") +
    (share.openedBy.length > 0 ? "Opened on " + share.openedBy.join(", ") + "." : "Not opened yet.");
}

/** What an ended share says instead of its buttons. */
export function endedWords(share) {
  return share.kind === "service" ? "This share ended: the service stopped." : "This share ended.";
}
