// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import { beforeEach, expect, it } from "vitest";
import type { ChatController } from "../chat/controller";
import { forgetLastSeen } from "../lastSeen";
import { testPage } from "../testPage";
import { McpServers } from "./McpServers";

const notes = {
  name: "notes",
  scope: "user",
  path: "/home/me/mcp.json",
  auth: "none",
  config: { type: "stdio", command: "notes-mcp" },
};
const clientOf = (servers: () => Promise<unknown>) =>
  ({ port: () => ({ servers }), noteEvent: () => undefined }) as unknown as AppClient;
const show = (client: AppClient, chat: () => Promise<unknown>, folder: string) =>
  testPage(
    <McpServers
      client={client}
      folder={folder as FolderPath}
      controller={{ mcpServers: chat } as unknown as ChatController}
    />,
  );

beforeEach(() => forgetLastSeen());

it("says nothing of the chat until the chat has said which servers it has", async () => {
  let says: (servers: unknown[]) => void = () => undefined;
  const { page, now } = await show(
    clientOf(async () => ({ servers: [notes] })),
    () => new Promise((resolve) => (says = resolve)),
    "/a",
  );
  expect(page.textContent).toContain("notes");
  expect(page.textContent).not.toContain("not in this chat yet");
  await now(() => says([]));
  expect(page.textContent).toContain("not in this chat yet");
});

it("a list that could not be read is not said to be empty", async () => {
  const { page } = await show(
    clientOf(() => Promise.reject(new Error("The file is not JSON."))),
    async () => [],
    "/b",
  );
  expect(page.textContent).toContain("Could not load omp's MCP files. The file is not JSON.");
  expect(page.textContent).not.toContain("No servers yet");
});

it("says that none was added also while the chat says nothing", async () => {
  const { page } = await show(
    clientOf(async () => ({ servers: [] })),
    () => new Promise(() => undefined),
    "/c",
  );
  expect(page.textContent).toContain("No servers yet");
  expect(page.textContent).not.toContain("Loading");
});
