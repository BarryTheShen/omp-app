import { describe, expect, test } from "bun:test";
import { chatOfLink, threadOfLink } from "../src/chatLink";

const chat = (url: string): string | null => chatOfLink(url);

describe("the app's links to a chat", () => {
  test("a chat link names its chat, as the server writes it", () => {
    expect(chat("ompapp-native://chat/abc-123")).toBe("abc-123");
    expect(chat(`ompapp-native://chat/${encodeURIComponent("id with/slash")}`)).toBe(
      "id with/slash",
    );
    expect(chat("ompapp-native://chat/abc-123/?from=bark")).toBe("abc-123");
  });

  test("anything else is no chat", () => {
    expect(chatOfLink("ompapp-native://chat/")).toBeNull();
    expect(chatOfLink("ompapp-native://settings")).toBeNull();
    expect(chatOfLink("ompapp://chat/abc")).toBeNull();
    expect(chatOfLink("https://example.com/chat/abc")).toBeNull();
    expect(chatOfLink("ompapp-native://chat/%E0%A4%A")).toBeNull();
  });
});

describe("the widget's links to a Workbench thread", () => {
  test("a thread link names the thread and its chat, as GlanceKit writes it", () => {
    expect(threadOfLink("ompapp-native://thread/mx7y5amsdbdvu2?chat=01a1") as unknown).toEqual({
      thread: "mx7y5amsdbdvu2",
      chat: "01a1",
    });
    expect(threadOfLink("ompapp-native://thread/mx7y5amsdbdvu2") as unknown).toEqual({
      thread: "mx7y5amsdbdvu2",
      chat: null,
    });
  });

  test("anything else is no thread", () => {
    expect(threadOfLink("ompapp-native://thread/")).toBeNull();
    expect(threadOfLink("ompapp-native://chat/abc")).toBeNull();
    expect(threadOfLink("ompapp://thread/mx1?chat=01a1")).toBeNull();
    expect(threadOfLink("ompapp-native://open")).toBeNull();
  });
});
