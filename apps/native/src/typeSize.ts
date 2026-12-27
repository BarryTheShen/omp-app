/** What follows the person's own size of type (iOS's Settings). */
import { useWindowDimensions } from "react-native";

/** From this much on, one line of a list holds a few letters. */
const LARGE = 1.5;

/** How many lines a name in a list may take. */
export const useNameLines = (): number => (useWindowDimensions().fontScale > LARGE ? 2 : 1);
