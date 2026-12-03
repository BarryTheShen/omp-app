import type { DeviceKind } from "@omp-app/contracts";

/** A device kind in words, as the device lists and the request prompt show it beside a device's name. */
export const DEVICE_KIND_WORDS: Record<DeviceKind, string> = {
  "home-screen-app": "Home Screen app",
  "desktop-window": "desktop window",
  browser: "browser",
  "browser-relay": "browser relay",
  "iphone-app": "iPhone app",
};
