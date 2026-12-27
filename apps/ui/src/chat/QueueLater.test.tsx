import type { KeyboardEvent, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { QueueLater } from "./QueueLater";

type OnKey = (event: KeyboardEvent<HTMLElement>) => void;
const shown = vi.hoisted(() => ({ onKey: undefined as unknown }));

// The sheet as it stands open; its keys are the test's to press.
vi.mock("@/components/ui/popover", () => ({
  Popover: ({ children }: { children: ReactNode }) => children,
  PopoverTrigger: () => null,
  PopoverContent: ({ onKeyDown, children }: { onKeyDown: OnKey; children: ReactNode }) => {
    shown.onKey = onKeyDown;
    return children;
  },
}));

const enter = (on: { button?: boolean; taken?: boolean } = {}) =>
  ({
    key: "Enter",
    shiftKey: false,
    defaultPrevented: on.taken ?? false,
    preventDefault: () => undefined,
    nativeEvent: { isComposing: false, keyCode: 13 },
    target: { matches: () => on.button ?? false },
  }) as unknown as KeyboardEvent<HTMLElement>;

function open(onQueue: () => Promise<void>): OnKey {
  renderToStaticMarkup(<QueueLater phone={false} disabled={false} resets onQueue={onQueue} />);
  return shown.onKey as OnKey;
}

it("queues a message once, however often Enter comes while it is on its way", () => {
  const onQueue = vi.fn(() => new Promise<void>(() => undefined));
  const press = open(onQueue);
  press(enter());
  press(enter());
  expect(onQueue).toHaveBeenCalledTimes(1);
});

it("does not queue at an Enter that picks an hour or presses another button", () => {
  const onQueue = vi.fn(async () => undefined);
  const press = open(onQueue);
  press(enter({ taken: true }));
  press(enter({ button: true }));
  expect(onQueue).not.toHaveBeenCalled();
});
