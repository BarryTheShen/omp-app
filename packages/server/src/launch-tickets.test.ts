import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { LAUNCH_TICKET_PATH, LaunchTicket, LaunchTicketUsed } from "@omp-app/contracts";
import { LAUNCH_TICKET_MS, LaunchTickets } from "./launch-tickets";
import { linkForBrowser } from "./launcher/launcher";
import { type AppServer, createAppServer } from "./server";

const TOKEN = "launch-token";
const apps: AppServer[] = [];
afterEach(async () => {
  for (const app of apps.splice(0)) await app.stop();
});

function serve(): AppServer {
  const app = createAppServer({
    port: 0,
    token: TOKEN,
    uiRoot: join(import.meta.dir, "test-fixtures/ui"),
    remote: { origin: "https://devbox.tail1234.ts.net", host: "devbox.tail1234.ts.net" },
  });
  apps.push(app);
  return app;
}

/** What the page a link opened does: it gives the ticket, from the app's own address. */
const give = (app: AppServer, ticket: string, headers: Record<string, string> = {}) =>
  fetch(new URL(LAUNCH_TICKET_PATH, app.url), {
    method: "POST",
    headers: { "content-type": "application/json", origin: app.url, ...headers },
    body: JSON.stringify({ ticket }),
  });
const ticketIn = (link: string): string =>
  new URLSearchParams(new URL(link).hash.slice(1)).get("ticket") ?? "";

describe("the link the browser is started with", () => {
  test("holds a ticket and not the token; the page has the token for it once", async () => {
    const app = serve();
    const link = await linkForBrowser(`${app.url}/#token=${TOKEN}&folder=%2Fhome%2Fuser`);
    expect(link).not.toContain(TOKEN);
    expect(link).toContain("folder=%2Fhome%2Fuser");
    const first = await give(app, ticketIn(link ?? ""));
    expect(LaunchTicketUsed.parse(await first.json())).toEqual({ token: TOKEN });
    expect((await give(app, ticketIn(link ?? ""))).status).toBe(410);
  });

  test("a ticket works for a minute", () => {
    let now = 1_000;
    const tickets = new LaunchTickets(() => now);
    const [early, late] = [tickets.make(), tickets.make()];
    now += LAUNCH_TICKET_MS - 1;
    expect(tickets.use(early)).toBe(true);
    now += 1;
    expect(tickets.use(late)).toBe(false);
  });

  test("a ticket is made for the token only, and taken from the app's page on this computer only", async () => {
    const app = serve();
    const ask = (headers: Record<string, string>) =>
      fetch(new URL(LAUNCH_TICKET_PATH, app.url), { method: "POST", headers });
    expect((await ask({})).status).toBe(401);
    expect((await ask({ authorization: "Bearer another" })).status).toBe(401);
    const made = await ask({ authorization: `Bearer ${TOKEN}` });
    const { ticket } = LaunchTicket.parse(await made.json());
    // Another site's page, and a page that came through a proxy, have nothing for it; it is not used by their trying.
    expect((await give(app, ticket, { origin: "https://elsewhere.example" })).status).toBe(403);
    expect((await give(app, ticket, { "x-forwarded-for": "100.64.1.2" })).status).toBe(403);
    expect((await give(app, ticket)).status).toBe(200);
  });

  test("an app from before tickets that still runs is opened with its link as it is; one that does not answer, not at all", async () => {
    const older = Bun.serve({ port: 0, fetch: () => new Response("Not found", { status: 404 }) });
    const link = `http://127.0.0.1:${older.port}/#token=${TOKEN}`;
    expect(await linkForBrowser(link)).toBe(link);
    await older.stop(true);
    expect(await linkForBrowser(link)).toBeNull();
  });
});
