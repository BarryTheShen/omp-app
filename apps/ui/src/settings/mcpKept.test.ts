import type { FolderPath, McpConfigServer } from "@omp-app/contracts";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const folder = "/work" as FolderPath;
const items = new Map<string, string>();
beforeEach(() => {
  items.clear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  });
});
afterEach(() => vi.unstubAllGlobals());

/** The module as a page loads it: a fresh import is a reload. */
const load = async () => {
  vi.resetModules();
  return import("./mcpKept");
};

test("after a reload the servers' rows are there, without what may hold a key, and not to be changed", async () => {
  const servers: McpConfigServer[] = [
    {
      name: "notes",
      scope: "user",
      path: "/home/me/mcp.json",
      auth: "none",
      config: {
        type: "stdio",
        command: "npx",
        args: ["notes-mcp", "--api-key", "KEY-1"],
        env: { NOTES_TOKEN: "KEY-2" },
      },
    },
    {
      name: "tracker",
      scope: "project",
      path: "/work/.omp/mcp.json",
      auth: "apikey",
      config: {
        type: "http",
        url: "https://tracker.example/mcp/KEY-3?key=KEY-4",
        headers: { Authorization: "KEY-5" },
        enabled: false,
      },
    },
  ];
  const page = await load();
  page.keepMcpServers(folder, servers);
  // This page goes on with the servers as they are.
  expect(page.lastMcpServers(folder)).toEqual({ servers, whole: true });

  const kept = (await load()).lastMcpServers(folder);
  expect(kept.whole).toBe(false);
  expect(kept.servers?.map(({ name, config }) => [name, config.type, config.enabled])).toEqual([
    ["notes", "stdio", undefined],
    ["tracker", "http", false],
  ]);
  expect([...items.values()].join()).not.toMatch(/KEY-/);
});
