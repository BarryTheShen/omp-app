/** One pi chat, as the server starts it from source; compiled, `compiled.ts` comes first. */
import "./environment";
import { runPi } from "./run";

runPi({ plugins: ["web", "background", "todo", "helpers"] });
