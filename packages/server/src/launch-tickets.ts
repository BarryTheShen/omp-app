/**
 * Tickets in the launch token's place, for the program that opens the browser: every account of the computer can read a
 * program's arguments, and the token is good for as long as the app keeps it. A ticket is good once and for a minute; the
 * page it opens gives it for the token. Whoever reads one and is faster has the app too, but then the person's own page
 * says that its link was used.
 */
import { LaunchTicket, type LaunchTicketUsed } from "@omp-app/contracts";
import { constantTimeEqual } from "./devices/pairing";
import { newLaunchToken } from "./launch-token";

export const LAUNCH_TICKET_MS = 60_000;

export class LaunchTickets {
  readonly #until = new Map<string, number>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  make(): string {
    this.#prune();
    const ticket = newLaunchToken();
    this.#until.set(ticket, this.#now() + LAUNCH_TICKET_MS);
    return ticket;
  }

  /** Whether it is a ticket of the last minute that nobody has used; now it is used. */
  use(ticket: string): boolean {
    this.#prune();
    return this.#until.delete(ticket);
  }

  #prune(): void {
    const now = this.#now();
    for (const [ticket, until] of this.#until) if (until <= now) this.#until.delete(ticket);
  }
}

/** `LAUNCH_TICKET_PATH`: a ticket for a program that has the token, and the token for a page that has a ticket. */
export async function launchTicketRoute(
  request: Request,
  options: {
    readonly tickets: LaunchTickets;
    readonly token: string;
    /** A program on the app's own computer asks, or a page this app serves there. */
    readonly from: "program" | "page" | "elsewhere";
  },
): Promise<Response> {
  const answer = (status: number, value: unknown): Response =>
    Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
  if (request.method !== "POST") return answer(405, { error: "Method not allowed" });
  if (options.from === "elsewhere") return answer(403, { error: "Only on the app's own computer" });
  if (options.from === "program") {
    const bearer = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
    return constantTimeEqual(options.token, bearer)
      ? answer(200, { ticket: options.tickets.make() } satisfies LaunchTicket)
      : answer(401, { error: "The app's launch token is needed" });
  }
  const asked = LaunchTicket.safeParse(await request.json().catch(() => undefined));
  return asked.success && options.tickets.use(asked.data.ticket)
    ? answer(200, { token: options.token } satisfies LaunchTicketUsed)
    : answer(410, { error: "This link was already used, or it is older than one minute" });
}
