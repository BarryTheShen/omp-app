import { describe, expect, test } from "vitest";
import { pairingCodeOf, serverOriginOf } from "./app";

describe("the server's address typed in the iPhone app", () => {
  test("a bare host is HTTPS; an address with a path or a pairing link gives its origin", () => {
    expect(serverOriginOf("box.tail1234.ts.net")).toBe("https://box.tail1234.ts.net");
    expect(serverOriginOf(" https://box.tail1234.ts.net/chats ")).toBe(
      "https://box.tail1234.ts.net",
    );
    expect(serverOriginOf("https://box.tail1234.ts.net/#pair=ABCD2345")).toBe(
      "https://box.tail1234.ts.net",
    );
    expect(serverOriginOf("http://192.168.1.20:4317")).toBe("http://192.168.1.20:4317");
  });
  test("nothing, or another kind of address, is no server", () => {
    expect(serverOriginOf("  ")).toBeNull();
    expect(serverOriginOf("ftp://box.example")).toBeNull();
    expect(serverOriginOf("https://")).toBeNull();
  });
  test("a pasted pairing link carries its one-time code; an address alone carries none", () => {
    expect(pairingCodeOf("https://box.tail1234.ts.net/#pair=ABCD2345")).toBe("ABCD2345");
    expect(pairingCodeOf("https://box.tail1234.ts.net/")).toBeNull();
  });
});
