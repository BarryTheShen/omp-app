import { ThreadId } from "@omp-app/contracts";
import { dropFromAddress } from "../address";

/**
 * The chat the address names (`#chat=<id>`: the lite view's "Open in the full app", #2843), taken out of the address so
 * a reload shows what the page shows by then; null when it names none, or not a chat's id.
 */
export function takeLinkChat(): ThreadId | null {
  const linked = new URLSearchParams(window.location.hash.slice(1)).get("chat");
  if (linked === null) return null;
  dropFromAddress("chat");
  const parsed = ThreadId.safeParse(linked);
  return parsed.success ? parsed.data : null;
}
