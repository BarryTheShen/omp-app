/**
 * How each device of the tailnet reaches this computer now: `direct`, through one of Tailscale's own relays (`relay
 * tok`), or through a relay of the tailnet itself (`peer relay`). A slow wait over a relay is another problem than one on
 * a straight path, and only this computer's Tailscale knows which it was (the owner, Dec 22: "basically see if its server
 * design issue or just pure network issue").
 *
 * Asked of the local daemon over its socket (about 1 ms, no process started), which Linux has; anywhere else, and without
 * Tailscale, nothing is known and nothing is said. Addresses are only looked up by, never written anywhere.
 */
import { z } from "zod";

const DAEMON_SOCKET = "/var/run/tailscale/tailscaled.sock";
/** The daemon answers in a millisecond or two: one that does not is not waited for. */
const ANSWER_WITHIN_MS = 2_000;

/** The part of the daemon's status this reads. `Relay` is the peer's home relay, named whether or not it is used. */
const Status = z.object({
  Peer: z
    .record(
      z.string(),
      z.object({
        TailscaleIPs: z.array(z.string()).nullish(),
        CurAddr: z.string().optional(),
        Relay: z.string().optional(),
        PeerRelay: z.string().optional(),
      }),
    )
    .nullish(),
});

/** Each peer's path by its tailnet addresses. */
export type TailnetPaths = ReadonlyMap<string, string>;

/** The paths a status tells of; a peer with neither a path nor a relay has none. */
export function pathsOf(status: unknown): TailnetPaths {
  const parsed = Status.safeParse(status);
  const paths = new Map<string, string>();
  if (!parsed.success) return paths;
  for (const peer of Object.values(parsed.data.Peer ?? {})) {
    const path =
      (peer.CurAddr ?? "") !== ""
        ? "direct"
        : (peer.PeerRelay ?? "") !== ""
          ? "peer relay"
          : (peer.Relay ?? "") !== ""
            ? `relay ${peer.Relay}`
            : undefined;
    if (path === undefined) continue;
    for (const address of peer.TailscaleIPs ?? []) paths.set(address, path);
  }
  return paths;
}

/** Asks this computer's Tailscale; no paths where it does not run or does not answer. */
export async function readTailnetPaths(): Promise<TailnetPaths> {
  try {
    const answer = await fetch("http://local-tailscaled.sock/localapi/v0/status", {
      unix: DAEMON_SOCKET,
      signal: AbortSignal.timeout(ANSWER_WITHIN_MS),
    });
    return answer.ok ? pathsOf(await answer.json()) : new Map();
  } catch {
    return new Map();
  }
}
