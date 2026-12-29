/**
 * Which page of Settings is open. On a phone each page is a screen over the one before it; a wide window has one screen,
 * the sections at its left and the page at its right (`SettingsColumns`), and carries the pages that lead to it on its
 * route. So the app's pages (React Navigation's) are the one place that knows, and are put the other way as the window
 * gets wide or narrow. Pure, but for the section that was open last.
 */
import type { AppPart } from "./appParts";

export type SettingsPage =
  /** The app's own: the list of its parts. */
  | { readonly name: "SettingsApp"; readonly params: undefined }
  /** One of the app's parts (`appParts.ts`). */
  | {
      readonly name: "SettingsPart";
      readonly params: { readonly part: string; readonly title: string };
    }
  /** One of omp's tabs. */
  | {
      readonly name: "SettingsTab";
      /** `signIn`: at the sign-in of this program (`HarnessInfo.id`), in Providers. */
      readonly params: {
        readonly tabId: string;
        readonly title: string;
        readonly signIn?: string;
      };
    }
  | { readonly name: "SettingsRoles"; readonly params: undefined }
  | {
      readonly name: "SettingsRole";
      readonly params: { readonly roleId: string; readonly title: string };
    };

/** The page of one of the app's parts. */
export const partPage = ({
  id,
  title,
}: AppPart): Extract<SettingsPage, { readonly name: "SettingsPart" }> => ({
  name: "SettingsPart",
  params: { part: id, title },
});

export interface OpenSettings {
  /** Another number each time a section is chosen: its page starts anew, also when it was open already. */
  readonly at: number;
  /** The section's own page, then each one opened from the one before it; the last one shows. */
  readonly pages: readonly SettingsPage[];
}

export const APP: SettingsPage = { name: "SettingsApp", params: undefined };
const tabPage = (tabId: string, title: string): SettingsPage => ({
  name: "SettingsTab",
  params: { tabId, title },
});
/** Where omp's roles are, one page further. */
const MODEL = tabPage("model", "Model");
/** Where a program's providers are signed in to. */
export const signInPage = (
  program: string,
): Extract<SettingsPage, { readonly name: "SettingsTab" }> => ({
  name: "SettingsTab",
  params: { tabId: "providers", title: "Providers", signIn: program },
});
export const ROLES: SettingsPage = { name: "SettingsRoles", params: undefined };

let last: OpenSettings = { at: 0, pages: [APP] };

/** The section that was open last while the app runs, App before any. */
export const lastSection = (): OpenSettings => last;

/** The section a page further in belongs to; undefined for a section's own page. */
const over = ({ name }: SettingsPage): readonly SettingsPage[] | undefined =>
  name === "SettingsPart"
    ? [APP]
    : name === "SettingsRoles" || name === "SettingsRole"
      ? [MODEL]
      : undefined;

/** Settings opened at the last of `pages`, under the section it belongs to. */
export function openAt(pages: readonly SettingsPage[]): OpenSettings {
  const [first = APP, ...rest] = pages;
  const all = [...(over(first) ?? []), first, ...rest];
  const [section = APP] = all;
  const at = last.at + 1;
  // Opened again it is at its start.
  last = {
    at,
    pages: [
      section.name === "SettingsTab"
        ? tabPage(section.params.tabId, section.params.title)
        : section,
    ],
  };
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
  const { part, title = "", tabId, signIn, roleId } = given;
  if (name === "SettingsApp") return APP;
  if (name === "SettingsPart" && part !== undefined) return { name, params: { part, title } };
  if (name === "SettingsRoles") return ROLES;
  if (name === "SettingsTab" && tabId !== undefined)
    return signIn === undefined ? tabPage(tabId, title) : signInPage(signIn);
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
