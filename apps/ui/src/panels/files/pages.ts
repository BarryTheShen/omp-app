import type { WorkspacePagesResult } from "@omp-app/contracts";

const WHY_NOT = {
  office: "Files of this type are shown with LibreOffice, which is not installed on the server.",
  wall: "Files of this type are shown only when the server runs Linux and has bubblewrap installed.",
  unreadable:
    "LibreOffice could not open this file. The file may be damaged or protected by a password.",
  too_long: "LibreOffice was stopped because it took longer than one minute.",
  too_large: "This file is too large to convert to pages. The limit is 50 MB.",
} as const;

/** Why the server made no pages of a file. */
export const whyNoPages = (made: Exclude<WorkspacePagesResult, { state: "ready" }>): string =>
  WHY_NOT[made.state === "missing" ? made.program : made.reason];
