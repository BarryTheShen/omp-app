/** How long the check may take: a computer that starts a program slower than this has other troubles. */
const CHECK_MS = 10_000;

/**
 * Why no wall can be built on this computer, in words for an agent's page; null when it can. It is tried, not guessed: a
 * system may have `bwrap` and still not let a user's program make namespaces.
 */
export async function whyNoWall(bwrap = "bwrap"): Promise<string | null> {
  if (process.platform !== "linux") return "Only on Linux can the app keep an agent in.";
  if (Bun.which(bwrap) === null)
    return "The program that keeps an agent in, bubblewrap (bwrap), is not installed on the server's computer.";
  const tried = Bun.spawn(
    [bwrap, "--unshare-all", "--die-with-parent", "--ro-bind", "/", "/", "--proc", "/proc", "true"],
    { stdin: "ignore", stdout: "ignore", stderr: "pipe", timeout: CHECK_MS },
  );
  const [code, said] = await Promise.all([tried.exited, tried.stderr.text()]);
  if (code === 0) return null;
  const why = said.trim().split("\n")[0]?.slice(0, 200) ?? "";
  return `The program that keeps an agent in, bubblewrap, does not work on the server's computer${why === "" ? "." : `: ${why}`}`;
}
