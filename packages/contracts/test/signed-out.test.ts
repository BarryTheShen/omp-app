import { expect, test } from "bun:test";
import {
  mcpSignedOutWords,
  providerWord,
  signedOutOf,
  signedOutWords,
} from "../src/chat-host/protocol";

test("a missing sign-in is known by each way it is said, and named as its person knows it", () => {
  const claude = {
    name: "Claude",
    title: "Claude is signed out",
    text: "Sign in to go on with this chat, or choose another model.",
  };
  for (const text of [
    signedOutWords("Claude"),
    "No API key for provider: anthropic",
    "No API key for provider: anthropic (session 01a2 is restricted to its OAuth account pool and none of those accounts is available)",
    "No API key found for anthropic.\n\nUse /login, set an API key environment variable, or create /home/me/.omp/agent/agent.db",
    "No API key for anthropic/claude-opus-5-6",
  ])
    expect(signedOutOf(text)).toEqual(claude);
  // One of several accounts: the provider itself may still work.
  const ended = (whose: string) =>
    signedOutOf(`${whose} was signed out automatically. Run /login to sign in again.`)?.title;
  expect(ended("Anthropic (Claude Pro/Max) account me@example.com")).toBe(
    "Your Claude account me@example.com was signed out",
  );
  expect(
    signedOutOf("Anthropic (Claude Pro/Max) account me@example.com was signed out automatically.")
      ?.account,
  ).toBe("me@example.com");
  expect(ended("A Cursor (Claude, GPT, etc.) account")).toBe("Your Cursor account was signed out");
  expect(signedOutOf(mcpSignedOutWords("claude"))).toMatchObject({ name: "claude", mcp: true });
  for (const other of ["", "The request failed.", "429 No API key quota left", "omp ended"])
    expect(signedOutOf(other)).toBeNull();
  expect(providerWord("github-copilot", "GitHub Copilot")).toBe("GitHub Copilot");
  expect(providerWord("mine")).toBe("mine");
});
