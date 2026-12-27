// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import { expect, it } from "vitest";
import { testPage } from "../testPage";
import type { ChatController } from "./controller";
import { ChatStore } from "./store";
import { useComposerMenu } from "./useComposerMenu";

const LINKS = new Map<string, string>();
const command = (name: string) => ({ name, description: name }) as unknown as ChatHostCommand;

function Menu({ controller, text }: { controller: ChatController; text: string }) {
  const { menu } = useComposerMenu(controller, text, text.length, LINKS, {
    client: controller.client,
    mentionsOnly: false,
    to: null,
    namesChats: false,
  });
  return menu === null ? "closed" : menu.items.map(({ label }) => label).join(" ");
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
  expect(page.textContent).toBe("");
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
