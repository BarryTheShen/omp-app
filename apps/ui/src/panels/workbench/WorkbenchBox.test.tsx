// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import type { ThreadId } from "@omp-app/contracts";
import { expect, it, vi } from "vitest";
import { noteHarnesses } from "../../chat/harness";
import { testPage } from "../../testPage";
import { WorkbenchBox } from "./WorkbenchBox";

const drawn = vi.hoisted(() => ({ secrets: [] as boolean[] }));
vi.mock("../../chat/MessageBox", () => ({
  MessageBox: ({ secret }: { secret: unknown }) => {
    drawn.secrets.push(secret !== null);
    return null;
  },
  SendKey: () => null,
}));
vi.mock("../../chat/useMessageBox", () => ({ useMessageBox: () => ({ typed: false }) }));
vi.mock("./kept", async (original) => ({
  ...(await original<typeof import("./kept")>()),
  useKeptText: () => ["", () => undefined, () => undefined, null],
}));

it("offers a secret in the thread of a chat whose program keeps them, omp's or another", async () => {
  const client = {
    hasCapability: () => false,
    harnesses: [
      { id: "omp", name: "omp", version: null },
      { id: "pi", name: "pi", version: null, features: ["secrets"] },
      { id: "echo", name: "Echo", version: null },
    ],
  } as unknown as AppClient;
  noteHarnesses([
    { id: "on-pi", harness: "pi" },
    { id: "on-echo", harness: "echo" },
  ]);
  for (const chat of ["on-omp", "on-pi", "on-echo"])
    await testPage(
      <WorkbenchBox
        client={client}
        kept={"reply:roof" as never}
        to={chat as ThreadId}
        place={{} as never}
        label=""
        placeholder=""
        hint={() => null}
        menuOf={null}
        sent={null}
        onSend={async () => undefined}
      />,
    );
  expect(drawn.secrets).toEqual([true, true, false]);
});
