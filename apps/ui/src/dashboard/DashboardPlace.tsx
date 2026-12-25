import { loadable } from "../loadable";

/**
 * The dashboard as a place in the middle of the window, loaded a little after the app is ready (`preloadPages` in
 * `App.tsx`), or when it first shows.
 */
export const dashboardPlace = loadable("dashboard", () =>
  import("./DashboardPage").then((module) => module.DashboardBody),
);
export const DashboardPlace = dashboardPlace.Component;
