import { describe, expect, test } from "vitest";
import { APP_SECTIONS, appSectionsMatching } from "./appSections";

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

  test("New chats only where there is a program to choose for them", () => {
    expect(appSectionsMatching("new chats", false, APP_SECTIONS, false)).toEqual([]);
    expect(appSectionsMatching("new chats", false, APP_SECTIONS, true)).toHaveLength(1);
  });

  test("a phone-only section only on a phone, and nothing for an empty search or no match", () => {
    expect(appSectionsMatching("quick prompts", false)).toEqual([]);
    expect(appSectionsMatching("quick prompts", true).map((section) => section.id)).toEqual([
      "quick-prompts",
    ]);
    expect(appSectionsMatching("", false)).toEqual([]);
    expect(appSectionsMatching("zzqx", false)).toEqual([]);
  });
});
