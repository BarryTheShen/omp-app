import {
  type LoginProvider,
  mcpSignedOutWords,
  type SignedOut,
  signedOutWords,
} from "@omp-app/contracts/chat-host";
import { expect, test } from "vitest";
import { signBackIn, stillSignedOut } from "./signBackIn";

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

test("a provider without a sign-in page is said to have its key in Settings, in words for a chat on any program", async () => {
  await expect(signBackIn(chat(true, "mine") as never, "mine")).rejects.toThrow(
    /^There is no sign-in page for mine: its key is set in Settings, under Providers\.$/,
  );
});

test("an MCP server is signed in to as one, though a provider has its name, and only its own notice goes", async () => {
  const closed: string[] = [];
  let status: "connected" | "disconnected" | null = null;
  const signing = {
    store: {
      getSnapshot: () => ({
        notices: [
          { id: "server", text: mcpSignedOutWords("Claude") },
          { id: "provider", text: signedOutWords("Claude") },
        ],
      }),
      toast: () => undefined,
    },
    mcpReauth: async (name: string) => ({ name, status, cancelled: status === null }),
    closeNotice: (id: string) => closed.push(id),
  } as unknown as Parameters<typeof signBackIn>[0];
  expect(await signBackIn(signing, "Claude", true)).toBe(false);
  status = "disconnected";
  await expect(signBackIn(signing, "Claude", true)).rejects.toThrow("did not connect");
  expect(closed).toEqual([]);
  status = "connected";
  expect(await signBackIn(signing, "Claude", true)).toBe(true);
  expect(closed).toEqual(["server"]);
});
