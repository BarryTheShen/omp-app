/**
 * Workbench's boxes, a thread's reply and the list's "Message the Workbench" (which opens a thread), and the box on an
 * agent's page that gives it a job: the app's one box (`MessageBox`) for a chat that need not be open here. What is typed
 * is kept as the web's box keeps it (`useKeptText`, under the same key), so it survives leaving the screen or the app and
 * shows on the web too; its pictures and files are kept on the phone. `@` offers the other chats, and with `chat` (the
 * chat the box's thread goes to, while its screen is open) its files and omp's extensions' rows.
 */
import type { AppClient } from "@omp-app/client";
import {
  asSentence,
  type FolderPath,
  type ThreadId,
  type WorkDraftKey,
  type WorkThreadImageUpload,
} from "@omp-app/contracts";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Alert } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { chatHas } from "../../ui/src/chat/harness";
import { changeKept, homeOf, useKeptText } from "../../ui/src/panels/workbench/kept";
import { type Attached, boxAttachments } from "./boxAttachments";
import type { NativeChat } from "./chat";
import { type BoxMessage, type BoxPlace, MessageBox, type MessageBoxHandle } from "./MessageBox";
import { spokenAt } from "./spoken";
import { threadPictures } from "./threadMessage";

export const ThreadBox = memo(function ThreadBox({
  client,
  box: kind,
  below,
  title,
  label,
  placeholder,
  sendLabel,
  kept,
  sent,
  localFolder,
  to,
  onSend,
  chat = null,
  testID,
}: {
  client: AppClient;
  /** Which box it is, in its jump reports. */
  box: "workbench" | "thread" | "agent";
  /** The room between the bottom of its view and the window's (`useRoomBelow`). */
  below?: SharedValue<number>;
  /** What it writes to, for other boxes while this one records: the thread's title, or Workbench. */
  title: string;
  label: string;
  placeholder: string;
  sendLabel: string;
  /** Where its text is kept: `compose:<chat>` for the Workbench's box, `reply:<thread>` for a thread's, `new:agent:<agent>`. */
  kept: WorkDraftKey;
  /** What the person wrote here before, oldest first (⚡'s Sent); null where each of those is a thread of its own. */
  sent: readonly string[] | null;
  /** The folder its files go up into (`chatFolder`); undefined: it takes none. */
  localFolder: (() => Promise<FolderPath>) | undefined;
  /** The chat it writes to, which is told which chats the words name; null while there is none: `@` offers no chats. */
  to: ThreadId | null;
  /**
   * Sends the words and pictures; the box is empty meanwhile, and gets them back when it fails. What it answers with is
   * done only if nothing else was typed, sent or opened since.
   */
  onSend: (text: string, images: WorkThreadImageUpload[]) => Promise<(() => void) | undefined>;
  /** The chat whose files and extensions `@` offers; none: only the other chats, by `to`. */
  chat?: NativeChat | null;
  /** The box's test id, for the simulator checks. */
  testID: string;
}) {
  // `links`: what each mention's label in the box stands for (`mentionLabels.ts`), the link the text goes out with.
  const [text, setText, giveBack, links] = useKeptText(client, kept);
  const box = useRef<MessageBoxHandle>(null);
  // Under the name it has by then: a photo picked while its thread got its own id goes with it.
  const place = useMemo(
    (): BoxPlace => ({
      get box() {
        return homeOf(kept);
      },
      ...(localFolder === undefined ? {} : { localFolder }),
    }),
    [kept, localFolder],
  );
  /** The sends under way: the box is yours again meanwhile, for the next message too. */
  const underWay = useRef(0);
  const [sending, setSending] = useState(0);
  const countSends = (by: 1 | -1) => {
    underWay.current += by;
    setSending(underWay.current);
  };
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  /** Puts them in front of what the box holds by now, on the screen or not. */
  const back = (typed: string, items: readonly Attached[] = []) => {
    giveBack(typed, items.filter((each) => each.kind === "image").length);
    boxAttachments.change(place.box, (now) => [...items, ...now]);
  };

  /** `message`: what left the box for it, which comes back in front of what was typed since when it does not go. */
  const send = (words: string, images: WorkThreadImageUpload[], message?: BoxMessage) => {
    countSends(1);
    onSend(words, images)
      .then(
        (then) => {
          // Seconds after the send, on a slow link, the thread it opened took the box away from under the next message
          // being typed (Dec 22): only when nothing else was done since.
          const free =
            box.current?.text().trim() === "" && boxAttachments.of(place.box).length === 0;
          if (here.current && underWay.current === 1 && free) then?.();
        },
        (failure: unknown) => {
          if (message !== undefined) back(message.typed, message.items);
          box.current?.say(
            `Could not send the message. ${asSentence(failure instanceof Error ? failure.message : String(failure))}`,
          );
        },
      )
      .finally(() => countSends(-1));
  };

  // The recording keeps the handler it started with, which may be called once this box is gone, or another thread's.
  const now = useRef({ kept, title });
  now.current = { kept, title };
  const spoken = (words: string, andSend: boolean) => {
    if (here.current) {
      box.current?.hear(words, andSend);
      return;
    }
    // Written out once this box is gone: after what is kept of it.
    void changeKept(client, now.current.kept, (held) => spokenAt(held, held.length, words).text);
    if (andSend)
      Alert.alert(
        "Could not send",
        `You left ${now.current.title} before the recording was transcribed. The text is in the message box there.`,
      );
  };

  return (
    <MessageBox
      ref={box}
      client={client}
      kind={kind}
      voiceKey={() => now.current.kept}
      title={title}
      text={text}
      onText={setText}
      links={links}
      menuOf={chat}
      mentionsOnly
      to={to}
      namesChats={to !== null}
      place={place}
      onLate={({ text, attached }) => back(text, attached)}
      secrets={chatHas(client, to, "secrets")}
      admit={threadPictures}
      quick={{ sent }}
      {...(below === undefined ? {} : { below })}
      label={label}
      placeholder={sending === 0 ? placeholder : "Sending… You can type the next message"}
      sendLabel={sendLabel}
      testID={testID}
      // One in a thread leaves you writing in it, as a chat's does. Workbench's opens the thread it starts, and a job
      // stands in the list the keyboard is over.
      downOnSend={kind !== "thread"}
      onSend={(message) =>
        send(
          message.text,
          message.images.map(({ data, mimeType }) => ({
            data,
            // Only these got into the box (`threadPictures`).
            mimeType: mimeType as WorkThreadImageUpload["mimeType"],
          })),
          message,
        )
      }
      onQuick={(prompt) => send(prompt, [])}
      onSpoken={spoken}
    />
  );
});
