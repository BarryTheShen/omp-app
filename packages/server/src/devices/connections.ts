/**
 * Which device each open connection belongs to: the devices port says which device is asking, and a removed device's
 * open pages are disconnected at once.
 */
export type CloseConnection = (code: number, reason: string) => void;

/** How many closed connections are remembered: what one asked for as it closed is still done, in its device's name. */
const CLOSED_KEPT = 200;

export class DeviceConnections {
  readonly #connections = new Map<
    string,
    { readonly deviceId: string; readonly close: CloseConnection }
  >();
  /** The devices of the connections that closed last, by connection. */
  readonly #closed = new Map<string, string>();

  add(connectionId: string, deviceId: string, close: CloseConnection): void {
    this.#connections.set(connectionId, { deviceId, close });
  }

  remove(connectionId: string): void {
    const deviceId = this.#connections.get(connectionId)?.deviceId;
    if (deviceId === undefined) return;
    this.#connections.delete(connectionId);
    this.#closed.set(connectionId, deviceId);
    for (const oldest of this.#closed.keys()) {
      if (this.#closed.size <= CLOSED_KEPT) break;
      this.#closed.delete(oldest);
    }
  }

  /** The device of a connection, also of one that closed a moment ago; null for one opened with the launch link. */
  deviceOf(connectionId: string): string | null {
    return this.#connections.get(connectionId)?.deviceId ?? this.#closed.get(connectionId) ?? null;
  }

  /** Closes every connection of a device, as a refused sign-in closes one; returns how many. */
  closeDevice(deviceId: string): number {
    for (const [connectionId, device] of [...this.#closed])
      if (device === deviceId) this.#closed.delete(connectionId);
    let closed = 0;
    for (const [connectionId, connection] of [...this.#connections]) {
      if (connection.deviceId !== deviceId) continue;
      this.#connections.delete(connectionId);
      connection.close(4401, "not paired");
      closed += 1;
    }
    return closed;
  }
}
