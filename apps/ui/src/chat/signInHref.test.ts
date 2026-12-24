import { describe, expect, test } from "vitest";
import { endsOnServer, signInHref } from "./signInHref";

describe("signInHref", () => {
  test("opens a web page's address", () => {
    expect(signInHref("https://auth.example.com/authorize?state=1")).toBe(
      "https://auth.example.com/authorize?state=1",
    );
    expect(signInHref("http://127.0.0.1:8123/callback")).toBe("http://127.0.0.1:8123/callback");
  });

  test("opens nothing else: script, data, file, credentials in the address, or no address", () => {
    for (const url of [
      "javascript:alert(document.cookie)",
      " JavaScript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "https://user:secret@auth.example.com/",
      "not an address",
    ]) {
      expect(signInHref(url)).toBeNull();
    }
  });
});

test("a sign-in that ends on the server's own computer is told from one that ends on a page any browser opens", () => {
  const page = (next: string) =>
    `https://claude.ai/oauth/authorize?code=true&redirect_uri=${encodeURIComponent(next)}&state=1`;
  expect(endsOnServer(page("http://localhost:54545/callback"))).toBe(true);
  expect(endsOnServer(page("http://127.0.0.1:1455/auth/callback"))).toBe(true);
  expect(endsOnServer(page("https://platform.claude.com/oauth/code/callback"))).toBe(false);
  expect(endsOnServer("https://auth.example.com/device?user_code=ABCD")).toBe(false);
  expect(endsOnServer("not an address")).toBe(false);
});
