import { oncePerPage } from "../oncePerPage";

/**
 * The libraries a ` ```widget ` can ask for with `libs="…"` (WIDGETS-PLAN.md, module 3), shipped with the app (the
 * frame has no network) and loaded only when a widget asks: three.js is 758 KB. Each is a classic script that sets a
 * global (`THREE`, with `THREE.OrbitControls`); `scripts/widget-libs.ts` builds them.
 */
const LIBS = new Map<string, () => Promise<{ default: string }>>([
  ["three", oncePerPage("three", () => import("./libs/three.gen"))],
]);

/** What goes into the frame before the widget's document: each known library's script, and a line for the rest. */
export async function libScripts(names: readonly string[] | undefined): Promise<string> {
  if (names === undefined || names.length === 0) return "";
  const loads = names.flatMap((name) => LIBS.get(name) ?? []);
  const missing = names.filter((name) => !LIBS.has(name));
  const scripts = await Promise.all(loads.map(async (load) => (await load()).default));
  const note =
    missing.length === 0
      ? ""
      : `<p style="color:var(--omp-muted);font-size:12px">This app has no ${missing.join(", ")} for widgets (it has ${[...LIBS.keys()].join(", ")}).</p>`;
  return scripts.map((text) => `<script>${text}</script>`).join("") + note;
}
