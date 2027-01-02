import { BrowserExtension } from "@omp-app/contracts";
import { CHAT_HOST_EXTENSION_ARG } from "@omp-app/contracts/chat-host/args";

/** omp's extension for the person's own browser, of the omp whose chats use it: asked of their program. */
export async function readExtension(program: readonly string[]): Promise<BrowserExtension> {
  const asked = Bun.spawn([...program, CHAT_HOST_EXTENSION_ARG], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [said, problem] = await Promise.all([
    new Response(asked.stdout).text(),
    new Response(asked.stderr).text(),
  ]);
  if ((await asked.exited) !== 0)
    throw new Error(`omp's extension could not be read: ${problem.trim().slice(-500)}`);
  return BrowserExtension.parse(JSON.parse(said));
}
