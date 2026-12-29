/** What the server starts of pi (`harness.ts`). */
import "./environment";
import { run } from "./run";

run({ plugins: ["web", "background", "todo", "helpers"] });
