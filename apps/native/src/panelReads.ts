/**
 * What the details panel's server tabs (Ports, Browser, Agent access) share: a failure in words, whether a server is too
 * old for a port, and reading again each time the server says its list changed.
 */
import type { AppClient } from "@omp-app/client";
import { AppFailure, type Port } from "@omp-app/contracts";
import { useEffect } from "react";
import { keepReading } from "../../ui/src/follow";

export const sayFailure = (failure: unknown): string =>
  failure instanceof AppFailure
    ? failure.appError.message
    : failure instanceof Error
      ? failure.message
      : String(failure);

/** A server from before a port (or one where it is off) refuses it as unknown. */
export const isUnknownPort = (failure: unknown): boolean =>
  failure instanceof AppFailure &&
  (failure.appError.code === "not_found" || failure.appError.code === "invalid_args");

/** Reads now, at each `changed` event of `port`, and after an outage, while the tab is shown. */
export function useReadOnChange<P extends Port>(
  client: AppClient,
  port: P,
  read: () => void,
): void {
  useEffect(() => keepReading(client, port, read), [client, port, read]);
}
