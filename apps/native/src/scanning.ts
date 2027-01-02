/**
 * The camera and the hashing are in app files made since December 27, 2026; an older one takes this code over the air
 * too. What needs them is loaded only where they are.
 */
import { requireOptionalNativeModule } from "expo";

export const canScan = requireOptionalNativeModule("ExpoCamera") !== null;

export const scanning = () => require("./ScanScreen") as typeof import("./ScanScreen");
export const accessKeys = () => require("./accessKeys") as typeof import("./accessKeys");
