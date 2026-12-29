/** One pi chat with the tests' model, as `src/harness/pi/main.ts` is one with the person's. */
import "./within";
import "../../src/harness/pi/environment";
import { runProgram } from "../../src/chat-program/program";
import { PI } from "../../src/harness/pi/about";
import { piChat } from "../../src/harness/pi/chat";
import { counting } from "../../src/harness/pi/entries";
import { options } from "./pi";

void runProgram(PI, piChat(options()), { counting });
