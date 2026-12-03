/** What the update banner shows (`UpdateBanner.tsx`), from expo-updates' state (`useUpdates`). */
export type UpdateBannerState =
  | { readonly kind: "none" }
  /** `share` from 0 to 1, or null before the download says how far it is. */
  | { readonly kind: "downloading"; readonly share: number | null }
  | { readonly kind: "ready" };

/**
 * An update coming in shows its download's share; one downloaded shows Restart until Later (then it runs at the next
 * start, as before); nothing otherwise, or when updates over the air are off.
 */
export function updateBannerState(
  updates: {
    readonly enabled: boolean;
    readonly isDownloading: boolean;
    readonly downloadProgress: number | undefined;
    readonly isUpdatePending: boolean;
  },
  later: boolean,
): UpdateBannerState {
  if (!updates.enabled) return { kind: "none" };
  if (updates.isUpdatePending) return later ? { kind: "none" } : { kind: "ready" };
  if (updates.isDownloading) {
    const share = updates.downloadProgress;
    return {
      kind: "downloading",
      share:
        share === undefined || !Number.isFinite(share) ? null : Math.min(1, Math.max(0, share)),
    };
  }
  return { kind: "none" };
}
