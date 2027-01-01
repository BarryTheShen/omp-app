import { afterEach, beforeEach, expect, test } from "bun:test";
import type { ThreadId } from "@omp-app/contracts";
import { createElement, type ReactNode } from "react";
import { alerts, opened as outside } from "./fakeReactNative";

const { LinkPlace, ThreadLinks, useFollowLink } = await import("../src/links");
// (Its types are not among the phone app's.)
const server = "react-dom/server";
const { renderToStaticMarkup } = (await import(server)) as {
  readonly renderToStaticMarkup: (what: ReactNode) => string;
};

/** What follows a tapped link in a text that stands where `around` puts it. */
function followed(around: (text: ReactNode) => ReactNode): (href: string) => void {
  let follow: (href: string) => void = () => undefined;
  const Text = () => {
    follow = useFollowLink();
    return null;
  };
  renderToStaticMarkup(around(createElement(Text)));
  return follow;
}

const opened: string[] = [];
const clears = (): void => {
  for (const each of [opened, outside, alerts]) each.length = 0;
};
// (What was opened and told is the same list for every file of tests.)
beforeEach(clears);
afterEach(clears);

/** Around the whole app, as `NamedThreads` is. */
const app = (children: ReactNode) =>
  createElement(ThreadLinks, {
    onOpenThread: (id) => opened.push(`app: thread ${id}`),
    onOpenChat: (chat: ThreadId) => opened.push(`app: chat ${chat}`),
    children,
  });
const place = (children: ReactNode) =>
  createElement(LinkPlace, {
    client: {} as never,
    folder: "/work" as never,
    onOpenFile: (folder, path) => opened.push(`file ${folder} ${path}`),
    children,
  });

test("a text in a folder of its own opens the threads, chats, files and pages it names", () => {
  const follow = followed((text) => app(place(text)));
  for (const href of [
    "omp-thread:mx7y5amsdbdvu2",
    "omp-chat:01a1-b2",
    "notes/plan.md",
    "https://example.com/a",
  ])
    follow(href);
  expect(opened).toEqual([
    "app: thread mx7y5amsdbdvu2",
    "app: chat 01a1-b2",
    "file /work notes/plan.md",
  ]);
  expect(outside).toEqual(["https://example.com/a"]);
});

/** Around a chat's screen, which opens a thread in its own way. */
const screen = (children: ReactNode) =>
  createElement(ThreadLinks, {
    onOpenThread: (id) => opened.push(`screen: thread ${id}`),
    children,
  });

test("a screen with its own way to a thread takes it, and leaves a chat to the app", () => {
  const follow = followed((text) => app(place(screen(text))));
  follow("omp-thread:mx7y5amsdbdvu2");
  follow("omp-chat:01a1-b2");
  expect(opened).toEqual(["screen: thread mx7y5amsdbdvu2", "app: chat 01a1-b2"]);
});

test("with nothing around it, an address of the app's own opens nothing outside it", () => {
  const follow = followed((text) => text);
  follow("omp-thread:mx7y5amsdbdvu2");
  expect([opened, outside]).toEqual([[], []]);
  expect(alerts).toEqual(["omp-thread:mx7y5amsdbdvu2 is not a web page or an email address."]);
});
