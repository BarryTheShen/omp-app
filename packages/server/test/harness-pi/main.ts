/** One pi chat with the tests' model, as `src/harness/pi/main.ts` is one with the person's. */
import "./clock";
import "../../src/harness/pi/environment";
import { runProgram } from "../../src/chat-program/program";
import { PI, piChat } from "../../src/harness/pi/chat";
import { options } from "./pi";

void runProgram(PI, piChat(options()));
