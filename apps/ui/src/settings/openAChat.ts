import type { AppClient } from "@omp-app/client";
import { OMP_ID } from "../chat/newChatsOn";
import { OMP } from "../ompName";

/**
 * What a part of Settings says that works through a chat of omp's and has none. Where chats run on other programs too,
 * the one on screen may be such a chat, so it says whose is meant.
 */
export const openAChat = (client: Pick<AppClient, "harnesses">, to: string): string =>
  `Open a chat${client.harnesses.some(({ id }) => id !== OMP_ID) ? ` on ${OMP}` : ""} to ${to}`;
