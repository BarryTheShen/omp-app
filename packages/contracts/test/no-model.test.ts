import { expect, test } from "bun:test";
import { noModelOf, noModelWords } from "../src/chat-host/protocol";

test("a chat without a model is known by what any program says of it, and by nothing else", () => {
  for (const said of [
    noModelWords("Sign-in"),
    noModelWords("Sign-in for another"),
    // As chats' files have it from before.
    "No model is set up yet. Nobody is signed in to a provider for another on the app's computer.",
  ])
    expect(noModelOf(said)?.title).toBe("No model is set up yet");
  for (const other of ["", "Claude is signed out on the app's computer.", "Model not found: a/b"])
    expect(noModelOf(other)).toBeNull();
});
