import { expect, test } from "bun:test";
import { DeviceConnections } from "./connections";

test("a connection that closed before its message was taken is still its device's, and a removed device's is not", () => {
  const connections = new DeviceConnections();
  connections.add("sends", "phone", () => {});
  connections.remove("sends");
  expect(connections.deviceOf("sends")).toBe("phone");
  // Taken off the list of devices later on, it does not count any more either.
  expect(connections.closeDevice("phone")).toBe(0);
  expect(connections.deviceOf("sends")).toBeNull();

  connections.add("thrown out", "old phone", () => {});
  expect(connections.closeDevice("old phone")).toBe(1);
  connections.remove("thrown out");
  expect(connections.deviceOf("thrown out")).toBeNull();
  // One opened with the app's own link has no device, closed or not.
  connections.remove("own page");
  expect(connections.deviceOf("own page")).toBeNull();
});
