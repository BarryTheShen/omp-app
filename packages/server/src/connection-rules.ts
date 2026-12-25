/** How long an HTTP connection may carry nothing before the server closes it (Bun allows at most 255 s). */
export const HTTP_IDLE_SECONDS = 240;

/**
 * A WebSocket's close code as it may be sent on to the other side: a close without one, a line that broke and a failed
 * handshake are reported with codes (1005, 1006, 1015) that nobody may send. Bun 1.3 let them pass, Bun 1.5 throws, and
 * an error nobody catches there ends the server.
 */
export function closeCode(code: number): number {
  if (code === 1005) return 1000;
  return code === 1006 || code === 1015 ? 1011 : code;
}
