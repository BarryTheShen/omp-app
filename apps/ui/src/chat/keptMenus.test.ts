import type { ChatHostCommand } from "@omp-app/contracts/chat-host";
import { expect, it } from "vitest";
import { keptCommands, readCommands } from "./keptMenus";

const command = (name: string) => ({ name }) as ChatHostCommand;

it("the commands of a chat that turns out to be another program's are not kept as omp's", async () => {
  const chat = (said: string | undefined, name: string) => ({
    folder: "/garden",
    harness: undefined as string | undefined,
    async commands() {
      this.harness = said;
      return [command(name)];
    },
  });
  await readCommands(chat(undefined, "omps"));
  await readCommands(chat("pi", "pis"));
  expect(keptCommands("/garden").get()).toEqual([command("omps")]);
  expect(keptCommands("/garden", "pi").get()).toEqual([command("pis")]);
});
