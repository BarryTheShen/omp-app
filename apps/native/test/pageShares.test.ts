/** What can be shared by link from a file and from the dashboard, for which file and server (`pageShares.ts`). */
import { expect, test } from "bun:test";
import { type AppClient, LinkLost } from "@omp-app/client";
import {
  AppFailure,
  type FolderPath,
  type Share,
  type SharesList,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { chooseViewer } from "../../ui/src/panels/files/viewer";
import "./fakeReactNative";

const { canShare, pageOffer, sharePage, shareStats, stopShare } = await import("../src/pageShares");

const FOLDER = "/work" as FolderPath;
const PAGE = "notes/page.html" as WorkspaceRelativePath;
const shareOf = (path: string, folder = "/work"): Share => ({
  id: `of-${folder}-${path}`,
  kind: "page",
  port: null,
  folder: folder as FolderPath,
  path: path as WorkspaceRelativePath,
  url: "https://page.example.test/",
  threadId: null,
  automatic: false,
  createdAt: 1,
  lastUsedAt: 1,
  openedBy: [],
});
const listOf = (shares: Share[], address: string | null = "127.0.0.1"): SharesList => ({
  address,
  services: [],
  shares,
});
const html = chooseViewer("text/html", 100).kind;
const refused = (code: "not_found" | "conflict", message: string) =>
  new AppFailure({ code, message, retryable: false });
const clientOf = (port: object) => ({ port: () => port }) as unknown as AppClient;

test("an HTML file is offered as a page, on a server that shares", () => {
  expect(pageOffer(listOf([]), html, FOLDER, PAGE)).toBe("share");
  for (const type of ["text/markdown", "text/plain", "image/png", "application/pdf"])
    expect(pageOffer(listOf([]), chooseViewer(type, 100).kind, FOLDER, PAGE)).toBe("none");
  // From before shares (its list was refused), or with no address for them.
  expect(pageOffer(null, html, FOLDER, PAGE)).toBe("none");
  expect(pageOffer(listOf([], null), html, FOLDER, PAGE)).toBe("none");
  expect([canShare(null), canShare(listOf([], null)), canShare(listOf([]))]).toEqual([
    false,
    false,
    true,
  ]);
});

test("a page shared already shows its own share, not one of another file or folder", () => {
  const own = shareOf(PAGE);
  const others = [shareOf("notes/other.html"), shareOf(PAGE, "/elsewhere")];
  expect(pageOffer(listOf([...others, own]), html, FOLDER, PAGE)).toBe(own);
  expect(pageOffer(listOf(others), html, FOLDER, PAGE)).toBe("share");
});

test("a share whose answer the line lost is found in the list; one that was not made is told", async () => {
  const lost = async () => {
    throw new LinkLost("The connection to the server was closed");
  };
  const made = clientOf({ sharePage: lost, list: async () => listOf([shareOf(PAGE)]) });
  expect(await sharePage(made, FOLDER, PAGE)).toEqual(shareOf(PAGE));
  const not = clientOf({ sharePage: lost, list: async () => listOf([]) });
  expect(sharePage(not, FOLDER, PAGE)).rejects.toThrow("The connection to the server was closed");
  let listed = false;
  const refusing = clientOf({
    sharePage: async () => {
      throw refused("conflict", "That file is outside the folder.");
    },
    list: async () => {
      listed = true;
      return listOf([]);
    },
  });
  expect(sharePage(refusing, FOLDER, PAGE)).rejects.toThrow("outside the folder");
  expect(listed).toBe(false);
});

test("stopping one that ended meanwhile is no failure; any other refusal is", async () => {
  const stopping = (failure: unknown) =>
    stopShare(
      clientOf({
        stop: async () => {
          throw failure;
        },
      }),
      shareOf(PAGE),
    );
  await stopping(refused("not_found", "This share has ended."));
  expect(stopping(refused("conflict", "Not now."))).rejects.toThrow("Not now.");
});

test("omp's statistics: a server from before them is told apart from one where they do not start", async () => {
  const starting = (failure: unknown) =>
    shareStats(
      clientOf({
        shareStats: async () => {
          throw failure;
        },
      }),
    );
  expect(await starting(refused("not_found", "Unknown method SharesPort.shareStats"))).toBe(
    "This server cannot show omp's statistics yet. Update the server.",
  );
  expect(await starting(refused("conflict", "omp stats ended."))).toBe(
    "Could not start omp's statistics. omp stats ended.",
  );
});
