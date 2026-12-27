import type { WorkspacePagesResult } from "@omp-app/contracts";

const WHY_NOT = {
  office:
    "Files of this kind are shown with LibreOffice, which is not installed on the app's computer.",
  wall: "Files of this kind are shown only when the app's computer runs Linux and has bubblewrap installed.",
  unreadable: "LibreOffice could not read this file: it may be damaged, or have a password.",
  too_long: "LibreOffice took longer than a minute over this file, so it was stopped.",
  too_large: "This file is larger than 50 MB, too large to make pages of.",
} as const;

/** Why the server made no pages of a file. */
export const whyNoPages = (made: Exclude<WorkspacePagesResult, { state: "ready" }>): string =>
  WHY_NOT[made.state === "missing" ? made.program : made.reason];
