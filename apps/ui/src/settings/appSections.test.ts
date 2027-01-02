import { describe, expect, test } from "vitest";
import { appSectionsMatching, findsSharing } from "./appSections";

describe("Settings search finds the App page's own sections", () => {
  test("by title and by the words someone would search them with", () => {
    expect(appSectionsMatching("voice input", false).map((section) => section.id)).toEqual([
      "voice",
    ]);
    expect(appSectionsMatching("microphone", false).map((section) => section.id)).toEqual([
      "voice",
    ]);
    expect(appSectionsMatching("pair", false).map((section) => section.id)).toContain("devices");
    expect(appSectionsMatching("shortcuts", false).map((section) => section.id)).toEqual(["keys"]);
    expect(appSectionsMatching("shortcuts", true)).toEqual([]);
  });

  test("the section named so comes first: Enter opens it", () => {
    expect(appSectionsMatching("devices", false).map((section) => section.id)).toEqual([
      "devices",
      "look",
    ]);
  });

  test("a phone-only section only on a phone, and nothing for an empty search or no match", () => {
    expect(appSectionsMatching("quick prompts", false)).toEqual([]);
    expect(appSectionsMatching("quick prompts", true).map((section) => section.id)).toEqual([
      "quick-prompts",
    ]);
    expect(appSectionsMatching("", false)).toEqual([]);
    expect(appSectionsMatching("zzqx", false)).toEqual([]);
  });

  test("the Ports panel's switch is found by what it does, and not by an empty search", () => {
    expect(["sharing", "share", "ports", "services", "", "theme"].filter(findsSharing)).toEqual([
      "sharing",
      "share",
      "ports",
      "services",
    ]);
  });
});
