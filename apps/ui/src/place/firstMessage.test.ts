import { expect, test, vi } from "vitest";
import type { ChatController } from "../chat/controller";
import { ChatStore } from "../chat/store";
import { watchFirst } from "./firstMessage";

const MODEL_LINE = {
  type: "model_change",
  id: "e-1",
  parentId: null,
  timestamp: "2026-11-18T00:00:00.000Z",
  model: "fake/one",
} as const;

test.each([
  { when: "before it came back", isFirst: true },
  { when: "after that", isFirst: false },
])(
  "a refused first message makes its chat New chat again, with a line of its model read $when",
  ({ isFirst }) => {
    vi.useFakeTimers();
    const store = new ChatStore();
    const controller = { store } as unknown as ChatController;
    const onBack = vi.fn();
    watchFirst(controller, onBack);
    store.sendStarted("hello", [], { at: Date.now() });
    vi.runAllTimers();
    if (isFirst) store.setWindow([MODEL_LINE], false, true);
    store.takeBackSent();
    if (!isFirst) store.setWindow([MODEL_LINE], false, true);
    vi.runAllTimers();
    expect(onBack).toHaveBeenCalledExactlyOnceWith(controller);
    vi.useRealTimers();
  },
);
