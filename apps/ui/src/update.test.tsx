// @vitest-environment jsdom
import type { AppClient, ConnectionStateEvent } from "@omp-app/client";
import { afterEach, expect, it, vi } from "vitest";
import { testPage } from "./testPage";
import { useAppUpdated } from "./update";

afterEach(() => {
  vi.unstubAllGlobals();
  document.head.replaceChildren();
});

it("a server that came back with another build is found, though a look was asked over the lost line", async () => {
  const script = document.createElement("script");
  script.setAttribute("src", "/assets/index-old.js");
  document.head.append(script);
  const answers: ((page: string) => void)[] = [];
  vi.stubGlobal(
    "fetch",
    () => new Promise((answer) => answers.push((page) => answer(new Response(page)))),
  );
  let tell = (_: Pick<ConnectionStateEvent, "state">): void => undefined;
  const client = {
    connectionState: "open",
    onConnectionState: (listener: typeof tell) => {
      tell = listener;
      return () => undefined;
    },
  } as unknown as AppClient;
  const Shows = () => <p>{useAppUpdated(client).kind}</p>;
  const { page, now } = await testPage(<Shows />);
  // Back at the page: it looks, over a line that says nothing any more.
  await now(() => window.dispatchEvent(new Event("focus")));
  expect(answers).toHaveLength(1);
  await now(() => {
    tell({ state: "open" });
    answers[1]?.('<script src="/assets/index-new.js"></script>');
  });
  await vi.waitFor(() => expect(page.textContent).toBe("served"));
});
