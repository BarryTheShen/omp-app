// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { testPage } from "../testPage";
import type { ChatController } from "./controller";
import { SignInSoonStrip } from "./SignInSoonStrip";
import { ChatStore } from "./store";

const ends = vi.hoisted(() => [
  { provider: "anthropic", name: "Claude", endsAt: Date.now() + 5 * 3_600_000 },
]);
vi.mock("../status/useStatus", () => ({ useStatusSection: () => ({ hub: true, value: ends }) }));

it("the end of omp's sign-in is said in omp's chats, and in none of another program's", async () => {
  const chatOn = (harness: string | undefined) =>
    ({ client: {}, store: new ChatStore(), harness }) as unknown as ChatController;
  const said = async (harness: string | undefined): Promise<string | null> => {
    const { page } = await testPage(
      <SignInSoonStrip controller={chatOn(harness)} provider="anthropic" hidden={false} />,
    );
    return page.textContent;
  };
  expect(await said(undefined)).toContain("Claude's sign-in expires");
  expect(await said("pi")).toBe("");
});
