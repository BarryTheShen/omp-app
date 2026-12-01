import { describe, expect, test } from "vitest";
import { pageOf, passageOf } from "./passage";

describe("a reference to a passage of a web page", () => {
  test("names its page and the words it starts and ends with", () => {
    expect(passageOf("https://example.com/a?b=1#:~:text=The%20rule,applies%20here")).toEqual({
      page: "https://example.com/a?b=1",
      start: "The rule",
      end: "applies here",
    });
    expect(passageOf("https://example.com/#intro:~:text=only%20this")).toEqual({
      page: "https://example.com/",
      start: "only this",
    });
  });

  test("leaves out the directive's prefix and suffix, which are context only", () => {
    expect(passageOf("https://example.com/#:~:text=see-,the%20rule,-below")).toEqual({
      page: "https://example.com/",
      start: "the rule",
    });
  });

  test("is no passage without a text fragment, or on a page that is not http(s)", () => {
    expect(passageOf("https://example.com/#top")).toBeNull();
    expect(passageOf("siyuan://blocks/20261105162647-ghq0f0w")).toBeNull();
    expect(passageOf("javascript:alert(1)#:~:text=x")).toBeNull();
    expect(passageOf("not a url")).toBeNull();
  });

  test("is compared with a tab's page without the tab's own #", () => {
    expect(pageOf("https://example.com/a#section")).toBe("https://example.com/a");
  });
});
