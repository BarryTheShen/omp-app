/** What the server's browser's address field shows: what was typed, until the page has moved, else the page's address. */
import { useState } from "react";

export function useAddress(url: string) {
  const [typed, setTyped] = useState<{ readonly text: string; readonly at: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [sent, setSent] = useState(false);
  const page = url === "about:blank" ? "" : url;
  // Sent and not there yet, or refused: it stays, to be mended rather than typed again.
  const mine = typed !== null && (editing || (sent && typed.at === url));
  return {
    text: mine ? typed.text : page,
    type: (text: string): void => {
      setSent(false);
      setTyped({ text, at: url });
    },
    focus: (): void => {
      setEditing(true);
      if (!mine) setTyped(null);
    },
    blur: (): void => setEditing(false),
    /** It is on its way to the browser. */
    send: (): void => {
      setSent(true);
      setTyped((now) => now && { ...now, at: url });
    },
  };
}
