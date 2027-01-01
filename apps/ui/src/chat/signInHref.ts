/**
 * The address a sign-in page's link may open: http or https with no user name or password in it. An MCP server's own
 * settings name its sign-in page, so any other address (`javascript:`, `data:`, `file:`) is only shown, never opened.
 */
export function signInHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.username !== "" || parsed.password !== "") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/** The names a computer has for itself: an address there is another one on every device. */
export const OWN_COMPUTER: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether the page sends the browser on to the server's own computer once it is approved (its `redirect_uri`, as
 * Claude's does). A browser on any other device can't open that page, and its address is what the sign-in waits for.
 */
export function endsOnServer(url: string): boolean {
  try {
    const next = new URL(url).searchParams.get("redirect_uri");
    return next !== null && OWN_COMPUTER.has(new URL(next).hostname);
  } catch {
    return false;
  }
}

/** What to do then, in place of omp's words for it, which name a machine and a redirect. */
export const COPY_BACK_STEPS: readonly string[] = [
  "Open the sign-in page and approve it.",
  "Your browser then shows that it cannot open the next page. This is expected. Copy that page's address.",
  "Paste the address below.",
];
