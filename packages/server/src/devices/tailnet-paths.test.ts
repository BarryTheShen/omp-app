import { expect, test } from "bun:test";
import { pathsOf } from "./tailnet-paths";

test("a device's path is direct with an address in use, else the relay that carries it, by each of its addresses", () => {
  const paths = pathsOf({
    BackendState: "Running",
    Peer: {
      "nodekey:a": {
        TailscaleIPs: ["100.64.0.1", "fd7a:115c:a1e0::1"],
        CurAddr: "192.0.2.4:41641",
        // Its home relay is named although nothing goes through it.
        Relay: "tok",
      },
      "nodekey:b": { TailscaleIPs: ["100.64.0.2"], CurAddr: "", Relay: "sea", PeerRelay: "" },
      "nodekey:c": {
        TailscaleIPs: ["100.64.0.3"],
        CurAddr: "",
        Relay: "sea",
        PeerRelay: "192.0.2.9:3478:vni:7",
      },
      "nodekey:d": { TailscaleIPs: null },
    },
  });
  expect([...paths]).toEqual([
    ["100.64.0.1", "direct"],
    ["fd7a:115c:a1e0::1", "direct"],
    ["100.64.0.2", "relay sea"],
    ["100.64.0.3", "peer relay"],
  ]);
});

test("a computer whose Tailscale has no peers, or that answers something else, has no paths", () => {
  expect(pathsOf({ Peer: null }).size).toBe(0);
  expect(pathsOf("not running").size).toBe(0);
});
