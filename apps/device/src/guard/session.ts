/**
 * Whether the person sits at this computer's own screen and it is unlocked, as logind says: their graphical session is
 * the one in front of its screen (its seat; a remote desktop has none), and no lock screen covers it (`LockedHint`, which
 * the desktops' lock screens set). Whatever cannot be read counts as locked.
 */

/** What `loginctl` prints for these arguments; null when it fails. */
export type Loginctl = (args: readonly string[]) => Promise<string | null>;

const loginctl: Loginctl = async (args) => {
  const path = Bun.which("loginctl");
  if (path === null) return null;
  const asked = Bun.spawn([path, ...args], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  const printed = await new Response(asked.stdout).text();
  return (await asked.exited) === 0 ? printed : null;
};

/** `Name=value` lines. */
const fields = (printed: string): ReadonlyMap<string, string> =>
  new Map(
    printed.split("\n").flatMap((line): [string, string][] => {
      const at = line.indexOf("=");
      return at === -1 ? [] : [[line.slice(0, at), line.slice(at + 1).trim()]];
    }),
  );

export async function isUnlocked(uid: number, ask: Loginctl = loginctl): Promise<boolean> {
  const user = await ask(["show-user", String(uid), "--property=Display"]);
  const session = user === null ? undefined : fields(user).get("Display");
  if (session === undefined || session === "") return false;
  const printed = await ask([
    "show-session",
    session,
    ...["User", "Type", "Remote", "Seat", "State", "LockedHint"].map(
      (name) => `--property=${name}`,
    ),
  ]);
  if (printed === null) return false;
  const said = fields(printed);
  return (
    said.get("User") === String(uid) &&
    ["x11", "wayland"].includes(said.get("Type") ?? "") &&
    said.get("Remote") === "no" &&
    (said.get("Seat") ?? "") !== "" &&
    said.get("State") === "active" &&
    said.get("LockedHint") === "no"
  );
}
