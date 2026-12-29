/**
 * The browser a chat works with, for a program whose harness has none of its own (`app.browser`): the one the person chose
 * for their chats in the Browser panel, or the app's where they chose none.
 */
import { z } from "zod";

export const BrowserForChat = z.object({
  /** Its DevTools address on the server's computer, where the chat's program runs too (`http://127.0.0.1:<port>`). */
  address: z.string(),
  /** Whose it is: the person's own, signed in as them, or the app's. */
  whose: z.enum(["person", "app"]),
  /** The folder where what its pages save goes; absent for the person's own, which may run on another computer. */
  downloads: z.string().optional(),
});
export type BrowserForChat = z.infer<typeof BrowserForChat>;
