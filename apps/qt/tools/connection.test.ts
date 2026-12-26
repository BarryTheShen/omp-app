import { expect, test } from "bun:test";
import * as connection from "../qml/connection.mjs";

const reconnecting = { state: "reconnecting" };

test("reconnecting waits for both the link delay and the window-return delay", () => {
  expect(connection.connectionBanner(reconnecting, 1999, null)).toBeNull();
  expect(connection.connectionBanner(reconnecting, 2000, null)).toEqual({
    kind: "reconnecting",
    words: "Reconnecting to the app…",
    buttons: ["Reconnect now", "Change server"],
  });
  expect(connection.connectionBanner(reconnecting, 7000, 5999)).toBeNull();
  expect(connection.connectionBanner(reconnecting, 7000, 6000)?.kind).toBe("reconnecting");
  expect(connection.connectionBanner(reconnecting, 6000, 3000)).toBeNull();
});

test("connected, connecting, and missing states have no connection banner", () => {
  expect(connection.connectionBanner(null, 0, null)).toBeNull();
  expect(connection.connectionBanner({ state: "open" }, 9000, null)).toBeNull();
  expect(connection.connectionBanner({ state: "connected" }, 9000, null)).toBeNull();
  expect(connection.connectionBanner({ state: "connecting" }, 9000, null)).toBeNull();
});

test("every desktop refusal uses the web's words and has no actions", () => {
  expect(connection.REFUSED_WORDS).toEqual({
    expired:
      "This link has expired. Open the app with the link omp-app printed when it last started.",
    invalid: "This link is not valid. Open the app with the link omp-app printed.",
    unpaired: "This device is not paired with the app. Reload the page to pair it.",
    origin: "The app does not accept connections from this page's address.",
  });
  for (const [refusal, words] of Object.entries(connection.REFUSED_WORDS)) {
    expect(connection.connectionBanner({ state: "closed", refusal }, 0, null)).toEqual({
      kind: "refused",
      words,
      buttons: [],
    });
  }
});

test("closed without a refusal uses the web's generic words and actions", () => {
  const expected = {
    kind: "closed",
    words: "The connection to the app has closed.",
    buttons: ["Reload", "Change server"],
  };
  expect(connection.connectionBanner({ state: "closed" }, 0, null)).toEqual(expected);
  expect(connection.connectionBanner({ state: "closed", refusal: "other" }, 0, null)).toEqual(
    expected,
  );
  expect(connection.connectionBanner({ state: "closed", refusal: "toString" }, 0, null)).toEqual(
    expected,
  );
});

test("Qt's pairing and initial states do not masquerade as a closed link", () => {
  for (const phase of ["starting", "unpaired", "pairing", "offline"])
    expect(connection.connectionBanner({ state: phase }, 0, null)).toBeNull();
});
