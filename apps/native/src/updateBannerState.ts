/** What the update banner shows (`UpdateBanner.tsx`), from expo-updates' state (`useUpdates`). */
export type UpdateBannerState =
  | { readonly kind: "none" }
  /** An update was found and not downloaded: Download or Later (updates do not download by themselves). */
  | { readonly kind: "available" }
  /** `share` from 0 to 1, or null before the download says how far it is. */
  | { readonly kind: "downloading"; readonly share: number | null }
  | { readonly kind: "ready" };

/** Which card the person put off with Later: an offer, or a downloaded update waiting for Restart. */
export type PutOff = "available" | "ready" | null;

/**
 * An update downloaded shows Restart until Later (then it runs at the next start); one coming in shows its download's
 * share; one found and not downloaded is offered until Later. Later on the offer leaves a download asked for elsewhere
 * (Settings) to show Restart. Nothing otherwise, or when updates over the air are off.
 */
export function updateBannerState(
  updates: {
    readonly enabled: boolean;
    readonly isUpdateAvailable: boolean;
    readonly isDownloading: boolean;
    readonly downloadProgress: number | undefined;
    readonly isUpdatePending: boolean;
  },
  putOff: PutOff,
): UpdateBannerState {
  if (!updates.enabled) return { kind: "none" };
  if (updates.isUpdatePending) return putOff === "ready" ? { kind: "none" } : { kind: "ready" };
  if (updates.isDownloading) {
    const share = updates.downloadProgress;
    return {
      kind: "downloading",
      share:
        share === undefined || !Number.isFinite(share) ? null : Math.min(1, Math.max(0, share)),
    };
  }
  if (updates.isUpdateAvailable && putOff === null) return { kind: "available" };
  return { kind: "none" };
}
