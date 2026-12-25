/**
 * Sharing by link from where the thing is: an HTML file of a chat's folder as a page, from the file itself, and omp's
 * statistics, from the dashboard; the web app's `PageShare.tsx` and `StatsSection`. What is shared shows as its row
 * (`SharedRow.tsx`), and in the details panel's Ports, which has the whole list.
 */
import { type AppClient, LinkLost } from "@omp-app/client";
import {
  type FolderPath,
  type Share,
  type SharesList,
  SharesPort,
  type WorkspaceRelativePath,
} from "@omp-app/contracts";
import { useCallback, useEffect, useState } from "react";
import { problemWords } from "../../ui/src/dashboard/problems";
import { keepReading } from "../../ui/src/follow";
import type { ViewerChoice } from "../../ui/src/panels/files/viewer";
import { isUnknownPort } from "./panelReads";

/** A server that shares: one from before shares lists none, one without an address for them cannot. */
export const canShare = (list: SharesList | null): list is SharesList =>
  list !== null && list.address !== null;

const pageOf = (list: SharesList, folder: FolderPath, path: WorkspaceRelativePath) =>
  list.shares.find(
    (share) => share.kind === "page" && share.folder === folder && share.path === path,
  );

/** What an open file offers: nothing, Share as a page, or the share it has. */
export function pageOffer(
  list: SharesList | null,
  kind: ViewerChoice["kind"],
  folder: FolderPath,
  path: WorkspaceRelativePath,
): "none" | "share" | Share {
  if (kind !== "html" || !canShare(list)) return "none";
  return pageOf(list, folder, path) ?? "share";
}

/** Shares the page. An answer lost with the line is looked up in the list, which the server gives once it is back. */
export async function sharePage(
  client: AppClient,
  folder: FolderPath,
  path: WorkspaceRelativePath,
): Promise<Share> {
  const port = client.port(SharesPort);
  try {
    return await port.sharePage({ folder, path });
  } catch (failure) {
    if (!(failure instanceof LinkLost)) throw failure;
    const made = pageOf(await port.list({}), folder, path);
    if (made === undefined) throw failure;
    return made;
  }
}

/** Starts omp's statistics page and shares it, or says why not in words. The first start reads every chat. */
export async function shareStats(client: AppClient): Promise<Share | string> {
  try {
    return await client.port(SharesPort).shareStats({});
  } catch (failure) {
    return problemWords(
      failure,
      "omp's statistics come with the next server update.",
      "start omp's statistics",
    );
  }
}

/** Stops a share; one that ended meanwhile is stopped. */
export async function stopShare(client: AppClient, share: Share): Promise<void> {
  try {
    await client.port(SharesPort).stop({ id: share.id });
  } catch (failure) {
    if (!isUnknownPort(failure)) throw failure;
  }
}

/** What is shared, kept current while `wanted`; null before it is read, and from a server that shares nothing. */
export function useShares(client: AppClient, wanted: boolean): [SharesList | null, () => void] {
  const [list, setList] = useState<SharesList | null>(null);
  const read = useCallback(() => {
    client
      .port(SharesPort)
      .list({})
      .then(setList, () => undefined);
  }, [client]);
  useEffect(
    () => (wanted ? keepReading(client, SharesPort, read) : undefined),
    [client, read, wanted],
  );
  return [list, read];
}
