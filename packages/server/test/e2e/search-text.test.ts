import { expect, spyOn } from "bun:test";
import { Settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { AuthStorage } from "@oh-my-pi/pi-coding-agent/session/auth-storage";
import { runSearchQuery } from "@oh-my-pi/pi-coding-agent/web/search";
import { realTest } from "./sdk-chat-host-harness";

// As `patches/@oh-my-pi%2Fpi-coding-agent` has it: omp's own limit is 240 characters.
realTest("the model reads up to 1,000 characters of each page a search found", async () => {
  const pages = [
    { title: "Short", url: "https://example.com/short", snippet: "s".repeat(600) },
    { title: "Long", url: "https://example.com/long", snippet: "l".repeat(7_000) },
  ];
  using asked = spyOn(globalThis, "fetch");
  asked.mockResolvedValue(Response.json({ results: pages }));
  const authStorage = await AuthStorage.create(":memory:");
  const { content } = await runSearchQuery(
    { query: "a router", model: "web/keenable" },
    { authStorage, settings: Settings.isolated() },
  );
  authStorage.close();
  const texts = content[0]?.text.split("\n").map((line) => line.trim());
  expect(texts).toContain("s".repeat(600));
  expect(texts).toContain(`${"l".repeat(999)}…`);
});
