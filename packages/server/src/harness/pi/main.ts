/** One pi chat, as the server starts it (`harness.ts`). */
import "./environment";
import { runProgram } from "../../chat-program/program";
import { PI } from "./about";
import { piChat } from "./chat";
import { counting } from "./entries";

void runProgram(PI, piChat(), { counting });
