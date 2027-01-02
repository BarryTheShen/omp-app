/**
 * A computer stays awake while a chat works in the browser on it. The app asks for it over the carrier's link
 * (`/browser-relay?awake=1`), and the carrier there (`omp-app relay`) says whether it does, in the same words.
 */
const WORDS = { on: '{"t":"awake","on":true}', off: '{"t":"awake","on":false}' } as const;

export const awakeWord = (on: boolean): string => (on ? WORDS.on : WORDS.off);

/** What a message on the link says of it; null for every other message. */
export const awakeOf = (data: unknown): boolean | null =>
  data === WORDS.on ? true : data === WORDS.off ? false : null;

/** What the app says on a link every 15 s, so that the far end notices a line that is gone. */
export const BEAT = '{"t":"beat"}';

const WHY = "A chat works in the browser of this computer";
/** Windows keeps awake for the thread that asked, so that one waits too. */
const ON_WINDOWS = `$power = Add-Type -Name Power -Namespace OmpApp -PassThru -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
if ($power::SetThreadExecutionState([uint32]2147483649) -eq 0) { exit 1 }
[Console]::In.ReadToEnd() | Out-Null`;

/** The system's program that keeps the computer awake until its input ends; null where there is none. */
export function awakeCommand(
  platform: NodeJS.Platform,
  desktop: string,
  has: (program: string) => boolean,
): readonly string[] | null {
  if (platform === "win32")
    return ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ON_WINDOWS];
  if (platform === "darwin") return ["caffeinate", "-i", "cat"];
  if (!has("systemd-inhibit")) return null;
  const held = ["systemd-inhibit", "--what=sleep", "--who=omp-app", `--why=${WHY}`, "cat"];
  // GNOME sends an idle computer to sleep itself, and looks at its own session's list of reasons not to.
  return desktop.includes("GNOME") && has("gnome-session-inhibit")
    ? ["gnome-session-inhibit", "--app-id=omp-app", `--reason=${WHY}`, "--inhibit=suspend", ...held]
    : held;
}

/** A program that cannot keep the computer awake says so within this time, by ending. */
const FAILS_MS = 500;

/**
 * Keeps this computer from falling asleep for as long as one link or more wants it. The screen may turn off and lock, and
 * closing a laptop's lid still sends it to sleep. It ends with this program, however that ends.
 */
export class Awake {
  readonly #command: readonly string[] | null;
  readonly #wanted = new Set<object>();
  #holder: Bun.Subprocess<"pipe", "ignore", "ignore"> | null = null;

  constructor(
    command = awakeCommand(
      process.platform,
      process.env.XDG_CURRENT_DESKTOP ?? "",
      (program) => Bun.which(program) !== null,
    ),
  ) {
    this.#command = command;
  }

  /** Takes what a link wants now; whether the computer stays awake for it. */
  async want(link: object, on: boolean): Promise<boolean> {
    if (!on) {
      this.#wanted.delete(link);
      if (this.#wanted.size > 0) return false;
      this.#holder?.stdin.end();
      this.#holder = null;
      return false;
    }
    this.#wanted.add(link);
    if (this.#command === null) return false;
    if (this.#holder === null || this.#holder.exitCode !== null)
      try {
        this.#holder = Bun.spawn([...this.#command], {
          stdin: "pipe",
          stdout: "ignore",
          stderr: "ignore",
        });
      } catch {
        return false;
      }
    const holder = this.#holder;
    await Promise.race([holder.exited, Bun.sleep(FAILS_MS)]);
    return holder.exitCode === null && holder === this.#holder;
  }
}
