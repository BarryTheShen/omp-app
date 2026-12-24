import type { LoginProvider, SignedOut } from "@omp-app/contracts/chat-host";
import { expect, test } from "vitest";
import { stillSignedOut } from "./signBackIn";

const claude: SignedOut = { name: "Claude", title: "Claude is signed out", text: "" };

/** A chat on a model of `on`, with omp's sign-in providers and the emails of Claude's accounts as given. */
const chat = (authenticated: boolean, on: string | null, emails: readonly string[] = []) =>
  ({
    store: {
      getSnapshot: () => ({ model: on === null ? null : { provider: on } }),
    },
    loginProviders: async (): Promise<readonly LoginProvider[]> => [
      { id: "openai-codex", name: "ChatGPT Plus/Pro", available: true, authenticated: true },
      { id: "anthropic", name: "Anthropic (Claude Pro/Max)", available: true, authenticated },
    ],
    providerAccounts: async (providerId: string) => ({
      providerId,
      accounts: emails.map((email, index) => ({
        credentialId: index,
        label: email,
        detail: `${email} (#${index})`,
        kind: "oauth" as const,
        active: index === 0,
      })),
    }),
  }) as unknown as Parameters<typeof stillSignedOut>[0];

test("a missing sign-in is over once anyone signed in, or the chat is on another provider's model", async () => {
  expect(await stillSignedOut(chat(false, "anthropic"), claude)).toBe(true);
  expect(await stillSignedOut(chat(false, null), claude)).toBe(true);
  expect(await stillSignedOut(chat(true, "anthropic"), claude)).toBe(false);
  expect(await stillSignedOut(chat(false, "openai-codex"), claude)).toBe(false);
  // A provider omp has no sign-in for: nothing says it is there again.
  expect(await stillSignedOut(chat(true, "mine"), { ...claude, name: "mine" })).toBe(true);
});

test("an account that was signed out is back once it is listed again, whatever others there are", async () => {
  const mine = { ...claude, account: "me@example.com" };
  expect(await stillSignedOut(chat(true, "anthropic", ["other@example.com"]), mine)).toBe(true);
  expect(
    await stillSignedOut(chat(true, "anthropic", ["other@example.com", "me@example.com"]), mine),
  ).toBe(false);
});
