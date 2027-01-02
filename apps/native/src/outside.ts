import { Alert, Linking } from "react-native";

const OPENS = /^(?:https?:\/\/|mailto:|siyuan:\/\/blocks\/)/i;

/** Says why a tapped link does nothing. */
export const cannotOpen = (words: string): void => Alert.alert("Could not open the link", words);

/**
 * Opens an address that a chat, a thread or a document names outside the app: a web page, a mail, a SiYuan block. Another
 * program's (`shortcuts:`, `tel:`) would start that program, with words of whoever wrote the link.
 */
export function openOutside(href: string): void {
  const address = href.trim();
  if (OPENS.test(address)) void Linking.openURL(address).catch(() => undefined);
  else cannotOpen(`${address} is not a web page or an email address.`);
}
