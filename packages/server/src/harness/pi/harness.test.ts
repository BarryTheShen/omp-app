import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CHAT_HOST_PI_ARG } from "@omp-app/contracts/chat-host/args";
import { piCommand } from "./harness";

test("a compiled chat host has pi where pi's folder lies beside it: one from before that has none", async () => {
  const data = join(import.meta.dir, "../../../../../.data");
  await mkdir(data, { recursive: true });
  const folder = await mkdtemp(join(data, "pi-command-"));
  try {
    const chatHost = join(folder, "chat-host");
    expect(piCommand(chatHost)).toBeNull();
    await mkdir(join(folder, "pi"));
    await writeFile(join(folder, "pi/package.json"), "{}");
    expect(piCommand(chatHost)).toEqual([chatHost, CHAT_HOST_PI_ARG]);
  } finally {
    await rm(folder, { recursive: true });
  }
});
