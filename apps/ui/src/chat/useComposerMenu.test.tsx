// @vitest-environment jsdom

import { setTimeout as sleep } from "node:timers/promises";
import type { AppClient } from "@omp-app/client";
import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import { act } from "react";
import { expect, it } from "vitest";
import { testPage } from "../testPage";
import type { ChatController } from "./controller";
import { ChatStore } from "./store";
import { useComposerMenu } from "./useComposerMenu";

const LINKS = new Map<string, string>();
const command = (name: string) => ({ name, description: name }) as unknown as ChatHostCommand;

function Menu({
  controller,
  text,
  namesChats = false,
}: {
  controller: ChatController;
  text: string;
  namesChats?: boolean;
}) {
  const { menu } = useComposerMenu(controller, text, text.length, LINKS, {
    client: controller.client,
    mentionsOnly: false,
    to: null,
    namesChats,
  });
  if (menu === null) return "closed";
  return menu.items.map(({ label }) => label).join(" ") || menu.empty;
}

it("lists the commands omp has now each time it opens, also after they could not be read", async () => {
  let commands = (): Promise<readonly ChatHostCommand[]> => Promise.reject(new Error("no line"));
  const controller = {
    client: { hasCapability: () => false } as unknown as AppClient,
    folder: "/tmp/of-this-test",
    store: new ChatStore(),
    commands: () => commands(),
  } as unknown as ChatController;
  const { page, draw } = await testPage(<Menu controller={controller} text="/" />);
  expect(page.textContent).toBe("No matching commands.");
  const opensAgain = async () => {
    await draw(<Menu controller={controller} text="" />);
    expect(page.textContent).toBe("closed");
    await draw(<Menu controller={controller} text="/" />);
  };
  commands = () => Promise.resolve([command("model")]);
  await opensAgain();
  expect(page.textContent).toBe("/model");
  commands = () => Promise.resolve([command("model"), command("deploy")]);
  await opensAgain();
  expect(page.textContent).toContain("/deploy");
  await draw(null);
});

it("does not say that nothing matches while the chats are still searched", async () => {
  const named = Promise.withResolvers<{ chats: readonly { id: string; name: string }[] }>();
  const client = {
    hasCapability: (name: string) => name === "host.sessions-by-name",
    port: () => ({ named: () => named.promise }),
  } as unknown as AppClient;
  const controller = {
    client,
    folder: "/tmp/of-this-test",
    store: new ChatStore(),
    searchFiles: async () => [],
    extensionCompletions: async () => [],
  } as unknown as ChatController;
  const { page, draw } = await testPage(<Menu controller={controller} text="@thesis" namesChats />);
  // The searches go once typing pauses.
  await act(() => sleep(200));
  expect(page.textContent).toBe("Searching the chats…");
  await act(async () => named.resolve({ chats: [{ id: "chat-1", name: "The thesis" }] }));
  expect(page.textContent).toBe("The thesis");
  await draw(null);
});
