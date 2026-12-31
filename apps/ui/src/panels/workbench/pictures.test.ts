import type { AppClient } from "@omp-app/client";
import type { WorkThreadId } from "@omp-app/contracts";
import { expect, it, vi } from "vitest";
import { type PictureEntry, readPicture } from "./pictures";

vi.mock("./threads", () => ({ outboxOf: () => ({ picturesOf: () => undefined }) }));

it("a picture shown lately is not read again, and one from long ago is not kept", async () => {
  const asked: string[] = [];
  const client = {
    port: () => ({
      image: async ({ name }: { readonly name: string }) => {
        asked.push(name);
        return { data: name, mimeType: "image/png" };
      },
    }),
  } as unknown as AppClient;
  const show = (name: string) =>
    readPicture(client, "t1" as WorkThreadId, { images: [{ name }] } as PictureEntry, 0);
  await show("first");
  await show("second");
  for (let more = 0; more < 39; more += 1) {
    await show(`more-${more}`);
    await show("first");
  }
  expect(asked.filter((name) => name === "first")).toHaveLength(1);
  await show("second");
  expect(asked.filter((name) => name === "second")).toHaveLength(2);
});
