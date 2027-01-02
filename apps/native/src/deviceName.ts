import { Platform } from "react-native";

/** What this device is, to its person and to the others it is paired with. */
export const DEVICE_NAME = Platform.OS === "ios" && Platform.isPad ? "iPad" : "iPhone";
/** What unlocks it. */
export const UNLOCK_NAME = DEVICE_NAME === "iPad" ? "Face ID or Touch ID" : "Face ID";
