/** omp's browser relay, which the app runs itself for a browser that no native host of omp's serves. */
export {
  RelayBridge,
  type RelaySocket,
} from "@oh-my-pi/pi-coding-agent/tools/browser/relay/bridge";
export {
  extensionIdForPath,
  installedRelayExtensionStamp,
} from "@oh-my-pi/pi-coding-agent/tools/browser/relay/extension-files";
export {
  readRelayInstalls,
  registeredRelayExtensionIds,
  syncRelayInstalls,
} from "@oh-my-pi/pi-coding-agent/tools/browser/relay/installs";
