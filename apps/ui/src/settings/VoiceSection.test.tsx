// @vitest-environment jsdom
import type { AppClient } from "@omp-app/client";
import { AppFailure } from "@omp-app/contracts";
import { expect, it, vi } from "vitest";
import { testPage, typeInto } from "../testPage";
import { useVoiceSave } from "../voice/useVoiceSave";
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

it("a language and the days kept, changed quickly, both show at once and are both saved", async () => {
  let server = read("omp", "1");
  const wait = () => new Promise((resolve) => setTimeout(resolve, 5));
  const setSettings = vi.fn(async (args: { settings: object; expectedRevision: string }) => {
    await wait();
    if (args.expectedRevision !== server.revision)
      throw new AppFailure({ code: "conflict", message: "changed" } as never);
    server = {
      settings: args.settings as typeof server.settings,
      revision: String(Number(server.revision) + 1),
    };
    return server;
  });
  const client = {
    onOutage: () => () => undefined,
    port: () => ({ settings: async () => server, setSettings }),
    subscribe: async () => ({ onEvent: () => () => undefined }),
  } as unknown as AppClient;
  let now = {} as ReturnType<typeof useVoiceSave>;
  const shown = server;
  function Page() {
    now = useVoiceSave(client, shown as never);
    return null;
  }
  const page = await testPage(<Page />);
  const saves: Promise<void>[] = [];
  await page.now(() => {
    saves.push(now.save({ language: "en" }), now.save({ keepDays: 30 }));
  });
  expect(now.settings).toMatchObject({ language: "en", keepDays: 30 });
  await page.now(() => Promise.all(saves));
  expect(server.settings).toMatchObject({ language: "en", keepDays: 30 });
  expect(setSettings).toHaveBeenCalledTimes(2);
});
