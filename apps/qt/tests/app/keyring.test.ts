import { spawnSync } from "node:child_process";
import { until } from "./server";
import { world } from "./world";

const check = world({ size: [1600, 900] });
const run = (line: string): void => {
  const { status, stderr } = spawnSync("bash", ["-c", line], { encoding: "utf8", timeout: 20_000 });
  if (status !== 0) throw new Error(`${line}: ${stderr}`);
};
const WAITS = { text: /keyring, which has not answered yet/ };
const OPEN = { text: /^Start a new chat, or open one/ };

check(
  "a keyring that does not answer: the start says what it waits for, and asks it again",
  async ({ app }) => {
    await app.one(OPEN, 20_000);
    // It hangs, and answers later by itself.
    await app.quit();
    run("pkill -STOP gnome-keyring");
    await app.start({ settled: false });
    await app.one(WAITS, 8_000);
    run("pkill -CONT gnome-keyring");
    await app.one(OPEN, 20_000);
    // It is gone, and the one that comes for it is locked: its question for the password is lost, as nobody is asked here.
    await app.quit();
    run("pkill -KILL gnome-keyring; sleep 0.5");
    await app.start({ settled: false });
    await app.one(WAITS, 20_000);
    await until("it is unlocked", () => {
      run(
        'printf "test\\n" | gnome-keyring-daemon --replace --unlock --components=secrets >/dev/null 2>&1; sleep 1',
      );
      return true;
    });
    await app.press({ says: "Ask it again" });
    await app.one(OPEN, 20_000);
  },
  120_000,
);
