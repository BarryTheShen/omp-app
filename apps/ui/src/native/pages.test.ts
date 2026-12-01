import { describe, expect, test } from "vitest";
import { pagesRefusal } from "./pages";

describe("the iPhone app's refusals of the server's pages", () => {
  test("only an app too old or a build that would not start asks for a new .ipa; a download problem is retried quietly", () => {
    // The native side's words (`OmpPages.swift`), old apps' and new.
    expect(pagesRefusal("the server's pages need a newer iPhone app")).toBe("newer-app");
    expect(pagesRefusal("the server's pages did not start in this app")).toBe("did-not-start");
    for (const reason of [
      "assets/index-AbC.js: the server answered 502",
      "assets/index-AbC.js did not arrive whole",
      "The network connection was lost.",
      "the server's pages have no index.html",
    ])
      expect(pagesRefusal(reason)).toBe("download");
  });
});
