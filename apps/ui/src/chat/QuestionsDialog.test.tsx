// @vitest-environment jsdom
import type { AskDialog } from "@omp-app/contracts/chat-host";
import { expect, it, vi } from "vitest";
import { testPage } from "../testPage";
import { QuestionsDialog } from "./QuestionsDialog";

it("Enter held down answers one question, not the ones after it", async () => {
  const question = (id: string) => ({
    id,
    question: `Which ${id}?`,
    options: [{ label: `first ${id}` }, { label: `second ${id}` }],
  });
  const onAnswer = vi.fn();
  const { page, now } = await testPage(
    <QuestionsDialog
      dialog={{ questions: [question("colour"), question("size")] } as AskDialog}
      busy={false}
      error={null}
      waiting={0}
      onAnswer={onAnswer}
    />,
  );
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
  expect(shown()).toBe("Review");
});
