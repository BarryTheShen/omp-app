import { firstPromptTextOf, SessionFileStore } from "@omp-app/contracts";
import { useEffect } from "react";
import { titleOf } from "../sidebar/title";
import type { ChatController } from "./controller";
import { userText } from "./MessageActions";
import { noteSavedTitles, useSavedTitle } from "./savedTitles";
import type { ChatSnapshot } from "./store";

/** How much of a chat's name a window's tab and the lite view's header show. */
const TITLE_CHARACTERS = 60;

/**
 * A chat's name, as the chat list names it: the name it was saved with once it is saved (omp's name for it, #2829),
 * else its first message (or the files' names, #2830), else "New chat". A saved chat the list has not read (older than
 * its first page, reopened in a window) is named from its own file.
 */
export function useChatTitle(controller: ChatController, entries: ChatSnapshot["entries"]): string {
  const first = entries
    .map(userText)
    .map((text) => (text === null ? null : firstPromptTextOf(text)))
    .find((text): text is string => text !== null && text !== "");
  const savedTitle = useSavedTitle(controller.threadId);
  const sessionFile = controller.sessionFile;
  useEffect(() => {
    if (savedTitle !== undefined || sessionFile === null) return;
    let live = true;
    void controller.client
      .port(SessionFileStore)
      .readSessionRow({ sessionFile })
      .then((row) => {
        if (live) noteSavedTitles([[row.id, titleOf(row)]]);
      })
      // A file that cannot be read leaves the name the chat's first message gives.
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [controller, savedTitle, sessionFile]);
  return (savedTitle ?? first ?? "New chat").slice(0, TITLE_CHARACTERS);
}
