/** One pi chat, as the server starts it (`harness.ts`). */
import "./environment";
import { runProgram } from "../../chat-program/program";
import { PI } from "./about";
import { piChat } from "./chat";

void runProgram(PI, piChat());
