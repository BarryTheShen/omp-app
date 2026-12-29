/** One pi chat, as the server starts it (`harness.ts`). */
import "./environment";
import { runProgram } from "../../chat-program/program";
import { PI } from "./about";
import { PI_WAYS, piChat } from "./chat";

void runProgram(PI, piChat({ plugins: ["web", "background", "todo", "helpers"] }), PI_WAYS);
