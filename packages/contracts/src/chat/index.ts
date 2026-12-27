/**
 * A chat as the app has it, whichever program runs it: its messages, the entries of its file, what the program tells as it
 * works and answers of the chat. The app's own types, with the fields it reads; `unknown` is what it only hands on.
 *
 * They have the form omp gives these things, so nothing of omp's is converted; the server's `chat-host/same-as-omp.ts`
 * holds omp to them. A program that runs another harness puts what that one says into this form.
 */
export * from "./entries";
export * from "./events";
export * from "./intent";
export * from "./messages";
export * from "./said";
export * from "./state";
export * from "./subagents";
