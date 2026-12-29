import { createContext } from "react";

/**
 * Opens Settings at the sign-in of a program (`HarnessInfo.id`), from a chat that has no model. Null where no Settings
 * are: a chat beside another app's page.
 */
export const OpenSignIn = createContext<((program: string) => void) | null>(null);
