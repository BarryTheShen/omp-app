/** When a chat that could not open is opened again by itself (`openAgain`), over a link that says its state at once. */
import { expect, test } from "bun:test";
import { type ConnectionStateEvent, LinkLost } from "@omp-app/client";
import { AppFailure } from "@omp-app/contracts";
import { openAgain } from "../src/openAgain";

function link(state: ConnectionStateEvent["state"]) {
  let listener: ((event: ConnectionStateEvent) => void) | undefined;
  const turns = (next: ConnectionStateEvent["state"]) => listener?.({ state: next, attempt: 0 });
  return {
    client: {
      onConnectionState: (hears: (event: ConnectionStateEvent) => void) => {
        listener = hears;
        turns(state);
        return () => {
          listener = undefined;
        };
      },
    },
    turns,
  };
}
const refused = new AppFailure({ code: "not_found", message: "no such chat", retryable: false });

test("a chat the server refuses is not asked for again until the link was away and is back", () => {
  let tries = 0;
  const { client, turns } = link("open");
  const stop = openAgain(client, refused, () => tries++);
  expect(tries).toBe(0);
  turns("reconnecting");
  turns("open");
  turns("open");
  expect(tries).toBe(1);
  stop();
});

test("a chat the link was lost under opens again once a link is open, now or later", () => {
  let tries = 0;
  const lost = new LinkLost("The connection to the server was closed");
  openAgain(link("open").client, lost, () => tries++);
  expect(tries).toBe(1);
  const later = link("reconnecting");
  openAgain(later.client, lost, () => tries++);
  expect(tries).toBe(1);
  later.turns("open");
  expect(tries).toBe(2);
});
