// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { expect, it, vi } from "vitest";
import { testPage, typeInto } from "../testPage";
import { VoiceSection } from "./VoiceSection";

const read = (context: string, revision: string) => ({
  settings: { enabled: false, language: "auto", context, keepDays: 7, servers: [] },
  revision,
});

it("words to recognise changed on another device are not saved over by the field left here", async () => {
  let elsewhere: (changed: unknown) => void = () => undefined;
  const setSettings = vi.fn(async () => ({}));
  const client = {
    onOutage: () => () => undefined,
    port: () => ({ settings: async () => read("omp", "r1"), setSettings }),
    subscribe: async () => ({
      onEvent: (listener: typeof elsewhere) => {
        elsewhere = listener;
        return () => undefined;
      },
    }),
  } as unknown as AppClient;
  const { page, now } = await testPage(<VoiceSection client={client} />);
  const field = page.querySelector("textarea");
  if (field === null) throw new Error("no field");
  await now(() => field.focus());
  await now(() => elsewhere(read("omp, Kubernetes", "r2")));
  expect(field.value).toBe("omp, Kubernetes");
  await now(() => field.blur());
  expect(setSettings).not.toHaveBeenCalled();
  // What is typed here stands while it is written, and is saved.
  await now(() => field.focus());
  await now(() => typeInto(field, "omp, Claude"));
  await now(() => elsewhere(read("Kubernetes", "r3")));
  await now(() => field.blur());
  expect(setSettings).toHaveBeenCalledWith(
    expect.objectContaining({ settings: expect.objectContaining({ context: "omp, Claude" }) }),
  );
});
