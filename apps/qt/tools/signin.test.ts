import { describe, expect, test } from "bun:test";
import {
  providerWord as webProviderWord,
  signInWord as webSignInWord,
} from "../../../packages/contracts/src/chat-host/signed-out";
import {
  signInEndsIn as webEndsIn,
  signInWarning as webWarning,
} from "../../../packages/contracts/src/ports/A0/sign-ins";
import { SIGN_IN_HERE as WEB_HERE, siteOf as webSiteOf } from "../../ui/src/chat/signInHere";
import {
  COPY_BACK_STEPS as WEB_STEPS,
  endsOnServer as webEnds,
  signInHref as webHref,
} from "../../ui/src/chat/signInHref";
import * as here from "../qml/signin.mjs";

/** The sign-in's own functions against the web's, on the same addresses and names. */
const PAGES = [
  "https://claude.ai/oauth/authorize?code=true&redirect_uri=http%3A%2F%2Flocalhost%3A54545%2Fcallback&state=1",
  "https://auth.example.com/authorize?redirect_uri=http://127.0.0.1:1455/auth/callback",
  "https://auth.example.com/authorize?a=1&redirect_uri=http%3A%2F%2F%5B%3A%3A1%5D%3A80%2F",
  "https://auth.example.com/authorize?redirect_uri=https%3A%2F%2Fexample.com%2Flocalhost",
  "https://auth.example.com/authorize?other_redirect_uri=http%3A%2F%2Flocalhost",
  "https://auth.example.com/device",
  "http://localhost:3000/",
  "https://name:word@example.com/",
  "javascript:alert(1)",
  "file:///etc/hosts",
  "not an address",
  "",
];

describe("a sign-in's page", () => {
  test("opens, ends and is named as on the web", () => {
    for (const page of PAGES) {
      expect(here.signInHref(page)).toBe(webHref(page));
      expect(here.endsOnServer(page)).toBe(webEnds(page));
      expect(here.siteOf(page)).toBe(webSiteOf(page) ?? "");
    }
  });

  test("has the web's words", () => {
    expect(here.SIGN_IN_HERE).toEqual({ ...WEB_HERE });
    expect(here.COPY_BACK_STEPS).toEqual([...WEB_STEPS]);
    for (const [id, name] of [
      ["anthropic", "Anthropic (Claude Pro/Max)"],
      ["openai-codex", "ChatGPT Plus/Pro"],
      ["github-copilot", "GitHub Copilot"],
      ["cursor", "Cursor (Claude, GPT, etc.)"],
      ["mine", undefined],
    ] as const) {
      expect(here.providerWord(id, name)).toBe(webProviderWord(id, name));
      if (name !== undefined) expect(here.signInWord(name)).toBe(webSignInWord(name));
    }
  });

  test("shows a pop-up while it is in front, and its own page after", () => {
    const tab = (id: string) => ({ id, url: "", title: "" });
    const tabs = [tab("old"), tab("mine"), tab("up")];
    expect(here.shownPage({ tabs, front: "up" }, "mine", ["old"])?.id).toBe("up");
    expect(here.shownPage({ tabs, front: "old" }, "mine", ["old"])?.id).toBe("mine");
    expect(here.shownPage({ tabs, front: null }, "mine", ["old"])?.id).toBe("mine");
    expect(here.shownPage({ tabs: [tab("old")], front: "old" }, "mine", ["old"])).toBeNull();
  });
});

describe("whether a sign-in still is missing", () => {
  const claude = { id: "anthropic", name: "Anthropic (Claude Pro/Max)", authenticated: false };

  test("is asked of the provider the row names, for the chat's own model", () => {
    expect(here.providerOf([claude], "Claude")).toBe(claude);
    expect(here.providerOf([claude], "anthropic")).toBe(claude);
    expect(here.providerOf([claude], "ChatGPT")).toBeUndefined();
    expect(here.stillNobody(claude, "anthropic")).toBe(true);
    expect(here.stillNobody(claude, "")).toBe(true);
    expect(here.stillNobody(claude, "fake")).toBe(false);
    expect(here.stillNobody({ ...claude, authenticated: true }, "anthropic")).toBe(false);
  });

  test("goes by the account's own name when the row has one", () => {
    const accounts = [{ detail: "a@example.com · Max" }, {}];
    expect(here.stillWithout(accounts, "a@example.com")).toBe(false);
    expect(here.stillWithout(accounts, "b@example.com")).toBe(true);
  });

  test("beside the server, its own name for itself needs nothing copied back", () => {
    for (const address of ["http://127.0.0.1:4317", "localhost:4317", "http://[::1]:4317/"])
      expect(here.besideServer(address)).toBe(true);
    for (const address of [
      "https://app.example.com",
      "https://localhost.example.com",
      "10.0.0.2:4317",
      "",
    ])
      expect(here.besideServer(address)).toBe(false);
  });
});

test("a sign-in's end is said three days before and once more the day before, in the web's words", () => {
  const [now, hour] = [1_798_000_000_000, 3_600_000];
  const warned: object[] = [];
  for (const left of [-1, 0, 0.4, 1, 1.4, 2, 23, 24, 25, 35, 36, 60, 71, 72, 73, 700]) {
    const end = now + left * hour;
    expect(here.signInEndsIn(end, now)).toBe(webEndsIn(end, now));
    const given = [
      undefined,
      { endsAt: end, before: 72 * hour },
      { endsAt: end + 5 * hour, before: 24 * hour },
      { endsAt: end, before: 0 },
      { endsAt: end - 30 * 24 * hour, before: 0 },
    ];
    for (const before of given) {
      expect(here.signInWarning(end, now, before)).toEqual(webWarning(end, now, before));
      const said = webWarning(end, now, before);
      if (said !== null) warned.push(said);
    }
  }
  expect(warned.length).toBeGreaterThan(20);
});
