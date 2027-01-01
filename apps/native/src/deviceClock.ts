import { Settings } from "react-native";
import { setHours24 } from "../../ui/src/clock";

/**
 * Whether this iPhone writes 13:04 or 1:04 PM. Its own switch (Settings → General → Date & Time → 24-Hour Time) stands
 * in these two of iOS's settings where it was moved from what the region has; Intl knows the region alone.
 */
if (Settings.get("AppleICUForce24HourTime")) setHours24(true);
else if (Settings.get("AppleICUForce12HourTime")) setHours24(false);
