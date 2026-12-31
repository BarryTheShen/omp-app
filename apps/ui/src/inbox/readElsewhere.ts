/**
 * What was read on another device goes from this one's inbox: a browser at home said "Done" of every chat that had been
 * read on the phone meanwhile. Shared by the web and the phone.
 */
import type { AppClient } from "@omp-app/client";
import { READ_CHATS_SECTION, ReadChatsList } from "@omp-app/contracts";
import { useEffect } from "react";
import { useStatusSection } from "../status/useStatus";
import { inbox, useInbox } from "./inbox";

export function useReadElsewhere(client: AppClient): void {
  const { value, live } = useStatusSection<unknown>(client, "app", READ_CHATS_SECTION);
  const entries = useInbox();
  // At each new row too: a page that slept hears that a chat was read, and that its reply had ended, in any order.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `entries` is when to look
  useEffect(() => {
    const read = live ? ReadChatsList.safeParse(value) : undefined;
    if (read?.success) for (const threadId of read.data) inbox.seen(threadId);
  }, [value, live, entries]);
}
