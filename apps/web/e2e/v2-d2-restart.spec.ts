import { readFileSync } from "node:fs";
import { expect, realTest, startNewChat } from "./real-omp";

/**
 * D2 in the browser (`OMP_APP_DETACHED_HOSTS=1`): a reply under way when the server restarts keeps going in its chat's
 * host, and the chat, open again after the restart, shows the whole reply, once.
 */
realTest.use({ serverEnv: { OMP_APP_DETACHED_HOSTS: "1" } });

realTest.describe("chats through a server restart", () => {
  realTest.setTimeout(300_000);

  realTest(
    "a reply under way when the server restarts is shown whole, once",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      await startNewChat(page);
      const box = page.getByRole("textbox", { name: "Message" });
      await expect(box).toHaveAttribute("data-live", "true", { timeout: 120_000 });
      await box.fill("stream_steady");
      await box.press("Enter");
      const transcript = page.getByRole("region", { name: "Transcript" });
      await expect(transcript).toContainText("Steady line 10:", { timeout: 60_000 });

      // The server restarts while the reply streams; a new page comes back to the chat shown.
      const context = page.context();
      await page.close();
      await realApp.restartServer();
      const again = await realApp.open({ path: "/", context });
      const reopened = again.getByRole("region", { name: "Transcript" });

      // The reply goes on to its end, and shows once.
      await expect(reopened).toContainText("Steady line 239:", { timeout: 180_000 });
      await expect(reopened.getByText("Steady line 239:")).toHaveCount(1);
      await expect(reopened.getByText("Steady line 0:")).toHaveCount(1);
      expect(realApp.problems).toEqual([]);
    },
  );
});

/** Whether a process runs: one that has exited, or only waits to be reaped, does not. */
function running(pid: number): boolean {
  try {
    return !/^\d+ \(.*\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch {
    return false;
  }
}

realTest.describe("a new chat kept ready, through a server restart", () => {
  realTest.use({ serverEnv: { OMP_APP_DETACHED_HOSTS: "1", OMP_APP_NEW_CHATS_READY: "1" } });
  realTest.setTimeout(240_000);

  realTest(
    "stops with the server that kept it: no later server keeps its omp running",
    async ({ realApp }) => {
      const page = await realApp.open({ path: "/" });
      // The folder shown keeps a new chat ready, with an omp of its own: New chat in the page has the first, or its own
      // where it was quicker, and the next one is ready beside it.
      let spare = 0;
      await expect
        .poll(
          () => {
            const started = [
              ...realApp
                .log()
                .matchAll(/omp\.process thread=provisional-\S+ status=running pid=(\d+)/g),
            ];
            spare = Number(started.at(-1)?.[1] ?? 0);
            return started.length;
          },
          { timeout: 120_000 },
        )
        .toBeGreaterThan(1);
      expect(running(spare)).toBe(true);

      await page.close();
      await realApp.restartServer();
      await expect.poll(() => running(spare), { timeout: 15_000 }).toBe(false);
    },
  );
});
