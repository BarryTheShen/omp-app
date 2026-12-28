import { expect, test } from "bun:test";
import {
  byteLength,
  canFinish,
  clock,
  microphoneError,
  recordedAt,
  recordingLength,
  status,
  takenUp,
} from "../qml/voice.mjs";

test("voice chunks count decoded WAV bytes and recording lengths match the web", () => {
  expect(byteLength("AAAA")).toBe(3);
  expect(byteLength("AAA=")).toBe(2);
  expect(byteLength("AA==")).toBe(1);
  expect(recordingLength(59_500)).toBe("1 min 0 s");
  expect(recordingLength(61_499)).toBe("1 min 1 s");
});

test("voice elapsed clock is the recording bar's minutes and seconds", () => {
  expect(clock(0)).toBe("0:00");
  expect(clock(61_999)).toBe("1:01");
  expect(clock(3_600_000)).toBe("60:00");
});

test("voice state wording distinguishes starting, listening, and sending", () => {
  expect(status("starting", 0)).toBe("Starting the microphone…");
  expect(status("recording", 0)).toBe("Listening… the text comes in as you pause.");
  expect(status("sending", 1)).toBe("Sending the last part… they are saved on this device");
  expect(status("sending", 2)).toBe("Sending the last 2 parts… they are saved on this device");
  expect(status("sending", 0)).toBe("Writing out the last part…");
});

test("voice text can finish only from a recording or a review", () => {
  for (const phase of ["starting", "sending", "paused", "idle", "error"])
    expect(canFinish(phase)).toBe(false);
  for (const phase of ["recording", "review"]) expect(canFinish(phase)).toBe(true);
});

test("microphone failures use the web's permission, device, busy, and fallback wording", () => {
  expect(microphoneError("Permission denied")).toBe(
    "The microphone is blocked for this app. Allow it in the browser's settings for this site.",
  );
  expect(microphoneError("No audio input device")).toBe("No microphone was found.");
  expect(microphoneError("Device busy")).toBe("Another app is using the microphone.");
  expect(microphoneError("Backend stopped")).toBe(
    "The microphone could not start: Backend stopped",
  );
});

test("a recording's start reads as the web's list shows it, in local time", () => {
  expect(recordedAt(new Date(2026, 11, 6, 1, 14).getTime())).toBe("Dec 6, 1:14 AM");
  expect(recordedAt(new Date(2026, 0, 31, 12, 5).getTime())).toBe("Jan 31, 12:05 PM");
  expect(recordedAt(new Date(2026, 6, 4, 0, 0).getTime())).toBe("Jul 4, 12:00 AM");
});

test("a start sends the parts it still has, the one being recorded among them, and the text finds its box again", () => {
  const now = {
    recording: "r",
    startedAt: 5,
    place: "chat-1",
    index: 1,
    url: "second",
    over: false,
    cancelled: false,
    send: true,
  };
  const first = { recording: "r", startedAt: 5, index: 0, url: "first" };
  const long = "A".repeat(20_000);
  const all = (url: string): string => (url === "" ? "" : long);
  expect(takenUp({ jobs: [first], now }, all)).toEqual({
    jobs: [
      first,
      { recording: "r", startedAt: 5, index: 1, url: "second" },
      { recording: "r", count: 2 },
    ],
    recording: { ...now, index: 2 },
  });
  // A click's length of the second part, and the first one's file is gone.
  const click = (url: string): string => (url === "second" ? "A".repeat(200) : "");
  expect(takenUp({ jobs: [first], now }, click).jobs).toEqual([{ recording: "r", count: 1 }]);
  // Nothing was said, it was put away, its chat was never begun, or it was over: its box gets nothing (again).
  expect(takenUp({ jobs: [], now: { ...now, index: 0 } }, click)).toEqual({
    jobs: [],
    recording: null,
  });
  expect(takenUp({ jobs: [], now: { ...now, cancelled: true } }, all).recording).toBe(null);
  expect(takenUp({ jobs: [], now: { ...now, place: "" } }, all).recording).toBe(null);
  const over = { recording: "r", count: 1 };
  expect(takenUp({ jobs: [over], now: { ...now, url: "", over: true } }, all).jobs).toEqual([over]);
  expect(takenUp({ jobs: [over], now: null }, all)).toEqual({ jobs: [over], recording: null });
});
