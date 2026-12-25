/**
 * Takes one part of the address's `#…` out of it once it was read (a launch link's token, a QR code's pairing code, a
 * chat or a folder a link names), so that a reload does not follow it again. The rest of the address stays, and so does
 * what this entry of the browser's history holds (the place the page shows, `place/placeStore.ts`).
 */
export function dropFromAddress(name: string): void {
  const { history, location } = window;
  const params = new URLSearchParams(location.hash.slice(1));
  params.delete(name);
  const rest = params.toString();
  history.replaceState(
    history.state,
    "",
    `${location.pathname}${location.search}${rest.length > 0 ? `#${rest}` : ""}`,
  );
}
