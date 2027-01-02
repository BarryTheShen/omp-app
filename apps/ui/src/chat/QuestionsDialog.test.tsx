// @vitest-environment jsdom
import type { AskDialog } from "@omp-app/contracts/chat-host";
import { afterEach, expect, it, vi } from "vitest";
import { testPage } from "../testPage";
import { QuestionsDialog } from "./QuestionsDialog";

afterEach(() => vi.restoreAllMocks());

const question = (id: string) => ({
  id,
  question: `Which ${id}?`,
  options: [{ label: `first ${id}` }, { label: `second ${id}` }],
});
async function asked(...ids: string[]) {
  const onAnswer = vi.fn();
  const shown = await testPage(
    <QuestionsDialog
      dialog={{ questions: ids.map(question) } as AskDialog}
      busy={false}
      error={null}
      waiting={0}
      onAnswer={onAnswer}
    />,
  );
  return { ...shown, onAnswer };
}

it("three questions are four presses, a double click is one, and Esc keeps what was picked", async () => {
  let time = 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => time);
  const { page, now, onAnswer } = await asked("color", "size", "shape");
  const shown = () => page.querySelector("[role='tab'][aria-selected='true']")?.textContent;
  const click = (selector: string) =>
    now(() =>
      page
        .querySelector(selector)
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })),
    );
  await click("[data-row='1']");
  expect(shown()).toBe("size");
  // The second click of a double one falls on the question that came under it.
  time += 100;
  await click("[data-row='0']");
  expect(shown()).toBe("size");
  expect(page.querySelector("[data-row='0']")?.getAttribute("aria-checked")).toBe("false");
  time += 1_000;
  await click("[data-row='0']");
  expect(shown()).toBe("shape");
  await now(() =>
    page
      .querySelector("[data-row='1']")
      ?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      ),
  );
  expect(page.querySelector("[role='dialog']")).toBeNull();
  await click("[data-show]");
  time += 1_000;
  await click("[data-row='1']");
  expect(shown()).toBe("Your answers");
  expect(onAnswer).not.toHaveBeenCalled();
  time += 1_000;
  await now(() =>
    [...page.querySelectorAll("button")].find((each) => each.textContent === "Submit")?.click(),
  );
  expect(
    onAnswer.mock.calls[0]?.[0].answers.map((each: { selectedOptions: string[] }) => [
      ...each.selectedOptions,
    ]),
  ).toEqual([["second color"], ["first size"], ["second shape"]]);
});

it("Enter held down answers one question, not the ones after it", async () => {
  const { page, now, onAnswer } = await asked("color", "size");
  const enter = (repeat: boolean) =>
    now(() =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, repeat }),
      ),
    );
  const shown = () => page.querySelector("[role='tab'][aria-selected='true']")?.textContent;
  await now(() => page.querySelector<HTMLElement>("[data-row='1']")?.focus());
  await enter(false);
  expect(shown()).toBe("size");
  for (let held = 0; held < 5; held += 1) await enter(true);
  expect(shown()).toBe("size");
  expect(onAnswer).not.toHaveBeenCalled();
  await enter(false);
  expect(shown()).toBe("Your answers");
});
