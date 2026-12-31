import { z } from "zod";
import { ThreadId } from "../../core/ids";

/**
 * The chats whose person has read what their last turn ended with, on whichever device: a section of the status hub's
 * scope `app` (`host.read-chats`). "Done" goes from the inbox of every other device. A chat leaves it as it works again.
 */
export const READ_CHATS_SECTION = "read-chats";
export const ReadChatsList = z.array(ThreadId);
