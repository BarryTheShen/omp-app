import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { barKey } from "./barKeys";
import { RecordingBar } from "./RecordingBar";
import type { VoiceSession, VoiceSnapshot } from "./session";

const press = (key: string, on: { own?: boolean; ctrlKey?: boolean } = {}) =>
  barKey({
    key,
    shiftKey: false,
    ctrlKey: on.ctrlKey ?? false,
    metaKey: false,
    altKey: false,
    target: { closest: () => (on.own === true ? {} : null) } as unknown as EventTarget,
  });

it("leaves Enter on Send, Cancel, Retry and Recent to them", () => {
  expect(press("Enter")).toBe("done");
  expect(press("Enter", { own: true })).toBeNull();
  expect(press("Enter", { own: true, ctrlKey: true })).toBe("send");
  expect(press("Escape", { own: true })).toBe("cancel");
  expect(press("p")).toBe("pause");
});

it("keeps the keys on Done while the last parts are written out, so that Esc still gives the box back", () => {
  const snapshot: VoiceSnapshot = {
    phase: "finishing",
    recordingId: "r1",
    place: { kind: "chat", threadId: null, pane: "new" },
    recordedMs: 1_000,
    since: null,
    pieces: 1,
    unsent: 1,
    recording: null,
    error: null,
    recovered: [],
  };
  const bar = renderToStaticMarkup(
    <RecordingBar
      session={{} as VoiceSession}
      snapshot={snapshot}
      phone={false}
      onText={() => undefined}
      onCancel={() => undefined}
      onRecent={() => undefined}
    />,
  );
  const done = /<button[^>]*aria-label="Done[^>]*>/.exec(bar)?.[0];
  expect(done).toContain('aria-disabled="true"');
  // The browser takes the keys from a button that is `disabled`.
  expect(done).not.toMatch(/ disabled=/);
});
