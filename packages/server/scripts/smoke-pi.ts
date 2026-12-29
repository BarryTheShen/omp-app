/**
 * Asks a running server of a computer where nobody is signed in to anything for a chat on pi, the other program for chats
 * the packages hold beside omp, and says something in it: the chat has to open, and to answer in the app's words that no
 * model is set up. The checks of the packages call it (`packaging/smoke-test.sh`, `packaging/smoke-desktop.ts`,
 * `smoke-compiled.ts`), each with a server of its own in a throwaway home.
 *
 *   bun packages/server/scripts/smoke-pi.ts <the link it prints, with its token> <a folder>
 */
import { createAppClient } from "@omp-app/client";
import { ChatSessionPort, FolderPath } from "@omp-app/contracts";

const SAYS =
  "No model is set up yet. Sign in to a provider under Settings → Providers → Sign-in for pi";

export async function checkPi(link: string, folder: string): Promise<void> {
  const [address = "", token = ""] = link.split("#token=");
  const { origin, host } = new URL(address);
  const client = createAppClient({
    url: `ws://${host}/ws`,
    token,
    webSocketFactory: (url) => new WebSocket(url, { headers: { Origin: origin } }) as never,
  });
  const chats = client.port(ChatSessionPort);
  let tooLong: ReturnType<typeof setTimeout> | undefined;
  try {
    const { threadId, harness } = await chats.open({
      folderPath: FolderPath.parse(folder),
      start: "new",
      harness: "pi",
      harnesses: true,
    });
    if (harness !== "pi") throw new Error(`a chat on pi was opened on ${harness ?? "omp"}`);
    const events = await client.subscribe(ChatSessionPort, "event", { scope: threadId });
    const said = new Promise<string>((resolve, reject) => {
      tooLong = setTimeout(() => reject(new Error("a chat on pi said nothing in 60 s")), 60_000);
      events.onEvent((payload) => {
        if (payload.kind !== "event" || payload.event.type !== "message_end") return;
        const { message } = payload.event;
        if (message.role === "assistant") resolve(message.errorMessage ?? "an answer");
      });
    });
    await chats.request({ threadId, method: "prompt", params: { text: "hello" } });
    const answer = await said;
    if (!answer.startsWith(SAYS)) throw new Error(`a chat on pi answers: ${answer}`);
    console.log("a chat on pi opens and says that nobody is signed in");
  } finally {
    clearTimeout(tooLong);
    client.dispose();
  }
}

if (import.meta.main) {
  const [link, folder] = process.argv.slice(2);
  if (link === undefined || folder === undefined) {
    console.error("usage: bun packages/server/scripts/smoke-pi.ts <link with its token> <folder>");
    process.exit(2);
  }
  await checkPi(link, folder);
}
