/**
 * What a reload would cut off: an upload on its way, a recording. A reload the app makes by itself
 * (`reloadKeepsChat.ts`) does not happen meanwhile; one its person asks for does.
 */
const works = new Set<() => boolean>();

/** `atWork` says whether there is something of its kind to cut off now. */
export function cutOffByReload(atWork: () => boolean): void {
  works.add(atWork);
}

/** Whether a reload now would cut something off. */
export function reloadCutsOff(): boolean {
  return [...works].some((atWork) => atWork());
}
