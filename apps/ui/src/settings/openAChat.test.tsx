// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { expect, it } from "vitest";
import { testPage } from "../testPage";
import { ModelRoles } from "./ModelRoles";
import { SearchKeys } from "./SearchKeys";
import { SignIn } from "./SignIn";

const said = async (programs: readonly string[]): Promise<string> => {
  const client = { harnesses: programs.map((id) => ({ id })) } as unknown as AppClient;
  const of = { client, controller: null, onClose: () => undefined };
  const { page } = await testPage([
    <SignIn key="sign-in" {...of} />,
    <SearchKeys key="keys" {...of} />,
    <ModelRoles key="roles" {...of} />,
  ]);
  return page.textContent ?? "";
};

it("what Settings does in a chat of omp's asks for one of those where chats run on other programs too", async () => {
  const alone = await said(["omp"]);
  expect(alone).toContain("Open a chat to sign in. The sign-in runs in a chat.");
  expect(alone).toContain("Open a chat to set search engine keys");
  expect(alone).toContain("Open a chat to set the roles");
  const both = await said(["omp", "pi"]);
  expect(both).toContain("Open a chat on omp to sign in. The sign-in runs in a chat.");
  expect(both).toContain("Open a chat on omp to set search engine keys");
  expect(both).toContain("Open a chat on omp to set the roles");
});
