/**
 * Which page of Settings is open. On a phone each page is a screen over the one before it; a wide window has one screen,
 * the sections at its left and the page at its right (`SettingsColumns`), and carries the pages that lead to it on its
 * route. So the app's pages (React Navigation's) are the one place that knows, and are put the other way as the window
 * gets wide or narrow. Pure, but for the section that was open last.
 */

export type SettingsPage =
  /** The app's own, at one of its sections when a search found it. */
  | { readonly name: "SettingsApp"; readonly params: { readonly section?: string } }
  /** One of omp's tabs. */
  | {
      readonly name: "SettingsTab";
      readonly params: { readonly tabId: string; readonly title: string };
    }
  | { readonly name: "SettingsRoles"; readonly params: undefined }
  | {
      readonly name: "SettingsRole";
      readonly params: { readonly roleId: string; readonly title: string };
    };

export interface OpenSettings {
  /** Another number each time a section is chosen: its page starts anew, also when it was open already. */
  readonly at: number;
  /** The section's own page, then each one opened from the one before it; the last one shows. */
  readonly pages: readonly SettingsPage[];
}

export const APP: SettingsPage = { name: "SettingsApp", params: {} };
/** Where omp's roles are, one page further. */
const MODEL: SettingsPage = { name: "SettingsTab", params: { tabId: "model", title: "Model" } };
export const ROLES: SettingsPage = { name: "SettingsRoles", params: undefined };

let last: OpenSettings = { at: 0, pages: [APP] };

/** The section that was open last while the app runs, App before any. */
export const lastSection = (): OpenSettings => last;

/** Settings opened at the last of `pages`, under the section it belongs to. */
export function openAt(pages: readonly SettingsPage[]): OpenSettings {
  const [first = APP, ...rest] = pages;
  const all =
    first.name === "SettingsRoles" || first.name === "SettingsRole"
      ? [MODEL, first, ...rest]
      : [first, ...rest];
  const [section = APP] = all;
  const at = last.at + 1;
  last = { at, pages: [section.name === "SettingsApp" ? APP : section] };
  return { at, pages: all };
}

/** The section a page belongs to, as the list at the left names it: "app", or one of omp's tabs. */
export function sectionOf({ pages }: OpenSettings): string {
  const [section] = pages;
  return section?.name === "SettingsTab" ? section.params.tabId : "app";
}

/** What a page is called on the line that goes back to it. */
export function nameOf(page: SettingsPage): string {
  switch (page.name) {
    case "SettingsApp":
      return "App";
    case "SettingsRoles":
      return "Roles and models";
    default:
      return page.params.title;
  }
}

/** One of the app's pages, as React Navigation keeps it; without a key it is a new one. */
export interface Route {
  readonly key?: string;
  readonly name: string;
  readonly params?: object | undefined;
}

export const isSettings = ({ name }: Route): boolean => name.startsWith("Settings");

/** A page of Settings without what is only about how its screen came in; null for the list of sections. */
function pageOf({ name, params }: Route): SettingsPage | null {
  const given = (params ?? {}) as Readonly<Record<string, string>>;
  const { section, title = "", tabId, roleId } = given;
  if (name === "SettingsApp") return section === undefined ? APP : { name, params: { section } };
  if (name === "SettingsRoles") return ROLES;
  if (name === "SettingsTab" && tabId !== undefined) return { name, params: { tabId, title } };
  if (name === "SettingsRole" && roleId !== undefined) return { name, params: { roleId, title } };
  return null;
}

/** The window got wide: the pages of Settings that lay over each other are one screen, at the page that showed. */
export function asColumns(routes: readonly Route[]): readonly Route[] {
  const mine = routes.filter(isSettings);
  const pages = mine.flatMap((route) => pageOf(route) ?? []);
  if (pages.length === 0) return routes;
  const open = openAt(pages);
  const list = mine.find(({ name }) => name === "Settings");
  const one: Route =
    list === undefined
      ? { name: "Settings", params: { open, fromDrawer: true } }
      : { ...list, params: { ...list.params, open } };
  const first = routes.findIndex(isSettings);
  return routes.flatMap((route, at) => (at === first ? [one] : isSettings(route) ? [] : [route]));
}

/** The window got narrow: the phone's Settings, with the page that was at the right over them. */
export function asScreens(routes: readonly Route[]): readonly Route[] {
  return routes.flatMap((route): readonly Route[] => {
    if (route.name !== "Settings") return [route];
    const { open = last, ...params } = (route.params ?? {}) as { readonly open?: OpenSettings };
    return [
      { ...route, params },
      ...open.pages.map(({ name, params }, at) => ({
        name,
        // The one on show is there at once: nothing slides in as the window changes.
        params: at === open.pages.length - 1 ? { ...params, fromDrawer: true } : params,
      })),
    ];
  });
}
