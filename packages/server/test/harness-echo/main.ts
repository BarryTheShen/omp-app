/** One echo chat, as the server starts it (`harness.ts`). */
import { runProgram } from "../../src/chat-program/program";
import { ECHO, echoChat } from "./echo";

void runProgram(ECHO, echoChat);
