// What the update card shows (`UpdatePopup.qml`): the web's `updatePopupState` and `serverUpdate`
// (`apps/ui/src/settings/appUpdates.ts`), held to them by `tools/update.test.ts`. `updates` is `A0.app.appUpdates`'
// answer, `progress` `A0.app.appUpdateProgress`' (null when none), `dismissed` the releases Later hid (an array).

/** Whether release `a` is newer than `b` (`isNewerRelease`: up to three numbers, missing ones 0). */
export function isNewer(a, b) {
  const x = String(a).split(".").map(Number);
  const y = String(b).split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return false;
}

/** The newer omp-app release the server could update to, or null. */
export function serverUpdate(updates) {
  const latest = updates?.latest?.version;
  if (updates === null || updates === undefined || latest === undefined) return null;
  return /^\d+\.\d+\.\d+$/.test(updates.installed) &&
    updates.installed !== "0.0.0" &&
    isNewer(latest, updates.installed)
    ? latest
    : null;
}

/**
 * `{kind: "none"}`, `{kind: "offer", version, reason}` (reason null when the server can install it itself),
 * `{kind: "downloading", version, fraction}` (0 to 1, or null before the size is known), `{kind: "installing",
 * version}` or `{kind: "failed", version, detail}`.
 */
export function popupState(updates, progress, dismissed) {
  const job = progress ?? updates?.job ?? null;
  if (job !== null) {
    if (job.step === "downloading") {
      const fraction =
        progress !== null && progress !== undefined && progress.total !== null
          ? Math.min(1, progress.received / progress.total)
          : null;
      return { kind: "downloading", version: job.version, fraction };
    }
    if (job.step === "installing") return { kind: "installing", version: job.version };
    if (!dismissed.includes(job.version)) {
      const detail = updates?.job?.version === job.version ? (updates.job.detail ?? null) : null;
      return { kind: "failed", version: job.version, detail };
    }
  }
  const newer = serverUpdate(updates);
  if (updates === null || updates === undefined || newer === null || dismissed.includes(newer)) {
    return { kind: "none" };
  }
  return {
    kind: "offer",
    version: newer,
    reason: updates.install.possible ? null : updates.install.reason,
  };
}

/** A property's JSON, or null when it is empty or not JSON. */
export function parsed(text) {
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

/** The desktop app's download as a fraction (0 to 1), or null before its size is known. */
export function fractionOf(progress) {
  return progress === null || progress.total === null || progress.total <= 0
    ? null
    : Math.min(1, progress.received / progress.total);
}
