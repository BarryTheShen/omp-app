import { AppFailure } from "@omp-app/contracts";

/** What a save that failed says: the app's own words (the log is off in this run of the app), or to try again. */
export function debugLogFailureText(failure: unknown): string {
  return failure instanceof AppFailure
    ? failure.appError.message
    : "The debug log could not be saved. Try again.";
}
