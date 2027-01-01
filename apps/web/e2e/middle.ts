import type { Locator, Page } from "@playwright/test";

/** The chat list. */
export const chatList = (page: Page): Locator => page.getByRole("navigation", { name: "Chats" });

/** A chat's row in the list by its title, whatever the row's name says after it of what the chat is doing. */
export const chatRow = (page: Page, title: string): Locator =>
  chatList(page).getByRole("button", { name: new RegExp(`^${title}(,|$)`) });

/** The chat in the middle. Others the page keeps lie under it, out of sight, and no role finds them either. */
export const shownChat = (page: Page): Locator =>
  page.locator("[data-chat-pane]").filter({ visible: true });

/** The transcript of the chat in the middle. */
export const transcript = (page: Page): Locator =>
  page.getByRole("region", { name: "Transcript", exact: true });

/** The message box of the chat in the middle. */
export const messageBox = (page: Page): Locator => page.getByRole("textbox", { name: "Message" });

/** What New chat says while nothing was written in it. */
export const welcome = (page: Page): Locator => page.getByText("What do you want to work on?");
