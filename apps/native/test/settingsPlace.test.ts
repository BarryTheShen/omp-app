/** The page of Settings that is open, as the window goes from a phone's width to columns and back. */
import { expect, test } from "bun:test";
import { APP_PARTS, partOf } from "../src/settings/appParts";
import { SECTIONS } from "../src/settings/phoneSections";
import {
  APP,
  asColumns,
  asScreens,
  lastSection,
  openAt,
  partPage,
  ROLES,
  type Route,
  type SettingsPage,
  sectionOf,
  signInPage,
} from "../src/settings/place";

const tab = (tabId: string, title: string): SettingsPage => ({
  name: "SettingsTab",
  params: { tabId, title },
});
const VOICE = partPage(partOf("voice"));
const CHAT: Route = { key: "chat", name: "Chat" };
const names = (routes: readonly Route[]) => routes.map(({ name }) => name);
/** What the one screen of a wide window has open. */
const openIn = (routes: readonly Route[]) => {
  const params = routes.find(({ name }) => name === "Settings")?.params as
    | { readonly open?: ReturnType<typeof openAt> }
    | undefined;
  if (params?.open === undefined) throw new Error("no page is open");
  return params.open;
};

test("App is open first, and after that the section that was open last", () => {
  expect(sectionOf(lastSection())).toBe("app");
  openAt([tab("tools", "Tools")]);
  expect(lastSection().pages).toEqual([tab("tools", "Tools")]);
  // The section's own page, not one further in.
  openAt([ROLES]);
  expect(lastSection().pages).toEqual([tab("model", "Model")]);
  openAt([VOICE]);
  expect(lastSection().pages).toEqual([APP]);
});

test("a role's page stays open from the phone's screens to the columns and back", () => {
  const role: SettingsPage = { name: "SettingsRole", params: { roleId: "slow", title: "Slow" } };
  const screens: readonly Route[] = [
    CHAT,
    { key: "list", name: "Settings" },
    { key: "model", ...tab("model", "Model") },
    { key: "roles", ...ROLES },
    { key: "role", ...role },
  ];
  const columns = asColumns(screens);
  expect(names(columns)).toEqual(["Chat", "Settings"]);
  // The same two screens: nothing of them is made anew.
  expect(columns.map(({ key }) => key)).toEqual(["chat", "list"]);
  expect(openIn(columns).pages).toEqual([tab("model", "Model"), ROLES, role]);
  expect(sectionOf(openIn(columns))).toBe("model");

  const back = asScreens(columns);
  expect(names(back)).toEqual(names(screens));
  expect(back.at(-1)?.params).toEqual({ roleId: "slow", title: "Slow", fromDrawer: true });
  // And wide again, without what was only about how the screen came in.
  expect(openIn(asColumns(back)).pages).toEqual([tab("model", "Model"), ROLES, role]);
});

test("a program's sign-in stays the place Providers is open at from the phone's screen to the columns and back, and not once it is opened again", () => {
  const page = signInPage("other");
  const columns = asColumns([CHAT, { key: "tab", ...page }]);
  expect(openIn(columns).pages).toEqual([page]);
  expect(asScreens(columns).at(-1)?.params).toMatchObject(page.params);
  expect(lastSection().pages).toEqual([tab("providers", "Providers")]);
});

test("a part of the app's the search opened over a chat stays, with App and the sections under it", () => {
  const found: Route = {
    key: "app",
    name: VOICE.name,
    params: { ...VOICE.params, back: "Chat", fromDrawer: true },
  };
  const columns = asColumns([CHAT, found]);
  expect(names(columns)).toEqual(["Chat", "Settings"]);
  expect(openIn(columns).pages).toEqual([APP, VOICE]);
  expect(asScreens(columns).slice(1)).toMatchObject([
    { name: "Settings" },
    { name: "SettingsApp" },
    { name: VOICE.name, params: VOICE.params },
  ]);
});

test("the roles opened from a chat are Model's, one page in", () => {
  const { pages } = openAt([ROLES]);
  expect(pages).toEqual([tab("model", "Model"), ROLES]);
  expect(openIn(asColumns([CHAT, { key: "roles", ...ROLES }])).pages).toEqual(pages);
});

test("a section chosen once more starts anew", () => {
  expect(openAt([APP]).at).not.toBe(openAt([APP]).at);
});

test("pages that are not Settings', and the phone's list of sections alone, stay the same", () => {
  const thread: Route = { key: "thread", name: "Thread", params: { id: "t" } };
  const file: Route = { key: "file", name: "File" };
  const chats = [CHAT, thread];
  expect(asColumns(chats)).toBe(chats);
  expect(asScreens(chats)).toEqual(chats);
  const list = [CHAT, { key: "list", name: "Settings" }];
  expect(asColumns(list)).toBe(list);
  // Narrow again, the section that showed at the right is over the list.
  openAt([tab("tasks", "Tasks")]);
  expect(asScreens(list)[2]).toMatchObject(tab("tasks", "Tasks"));
  const under = asColumns([CHAT, { key: "tab", ...tab("tasks", "Tasks") }, file]);
  expect(names(under)).toEqual(["Chat", "Settings", "File"]);
});

test("every section a search finds is on the page of a part that App lists", () => {
  const listed = APP_PARTS.flat();
  for (const { id } of SECTIONS) expect(listed).toContain(partOf(id));
  expect(partOf("stay").title).toBe("Connection");
  expect(partOf("group-tools").title).toBe("Appearance");
});
