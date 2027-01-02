/**
 * The transcript's rows, drawn natively: the same rows the web app draws (`apps/ui/src/chat/rows.ts`), with a reply's
 * text as native Markdown, each tool call one line (its name and what it is for, a mark when it failed), a run of calls
 * one folded group, thinking folded.
 */
import {
  chatsAsLinks,
  splitAppNotice,
  splitAttached,
  splitHostContext,
  withChatLinks,
  withoutOpenThreadId,
} from "@omp-app/contracts";
import type { AssistantMessage, SessionEntry, ToolResultMessage } from "@omp-app/contracts/chat";
import { noModelOf, signedOutOf } from "@omp-app/contracts/chat-host";
import { useRecyclingState } from "@shopify/flash-list";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { createContext, memo, useContext, useEffect, useMemo } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { EnrichedMarkdownText, type MarkdownStyle } from "react-native-enriched-markdown";
import { failureWords } from "../../ui/src/chat/failureWords";
import {
  countsByTool,
  type GroupItem,
  leadTitle,
  replyOf,
  type ShellRunView,
  type TranscriptRow,
} from "../../ui/src/chat/rows";
import type { ChatNotice } from "../../ui/src/chat/store";
import { readsSame } from "../../ui/src/chat/transcriptRows";
import { useRowDrawn } from "../../ui/src/perf/drawn";
import { linkedServices } from "../../ui/src/shares/chatServices";
import { withoutOpenFormula } from "../../ui/src/vendor/collab-web/components/transcript/openFormula";
import { picturesAsLinks } from "../../ui/src/vendor/collab-web/components/transcript/pictureText";
import {
  contentText,
  deliveredText,
  describeNotice,
  jobRows,
  type NoticeView,
  noticeFolds,
  noticeStart,
} from "../../ui/src/vendor/collab-web/lib/notices";
import {
  readNotice,
  readThinking,
  type ThinkingFrom,
  thinkingFrom,
  useWhole,
  WholeEntryContext,
  WholeStepContext,
} from "../../ui/src/vendor/collab-web/lib/whole";
import type { ToolResultLike } from "../../ui/src/vendor/collab-web/tool-render/types";
import { callSummary } from "./callSummary";
import { Icon } from "./chrome";
import { FailureStrip, NoModelStrip, SignedOutStrip } from "./FailureStrip";
import { FigureView, RowKeyContext } from "./FigureView";
import { useFollowLink, useLinkedFiles } from "./links";
import { useLookPrefs } from "./lookPrefs";
import { bracketMath } from "./mathDelimiters";
import { linkMath, TEX_LINK, texOfLink } from "./mathLinks";
import { openMessageMenu } from "./messageMenu";
import { useViewOf } from "./otherWords";
import { PictureView } from "./PictureView";
import { replyParts } from "./replyParts";
import { SentFiles } from "./SentFiles";
import { styleLook, webLookOf } from "./styleLook";
import ToolBody from "./ToolBody";
import { colors, webLook } from "./theme";
import { nameThreadIds, ThreadNamesContext, useThreadsNamed } from "./threadIds";

/**
 * A tap on a message puts the keyboard away, as one beside the messages does. A message takes the touch for its menu, so
 * the list heard of no tap on it, and nearly all of the screen over the keyboard is messages.
 */
const closeKeyboard = () => Keyboard.dismiss();

/** What Select Text does: the chat screen shows the message's text in a sheet to pick part of it. */
export const SelectTextContext = createContext<(text: string) => void>(() => {});

/**
 * Edit on your own message (the chat goes back to just before it): the chat screen's, while omp is idle and the chat
 * live; null otherwise, and the menu has no Edit.
 */
export const EditContext = createContext<((entryId: string) => void) | null>(null);

/** Stops the running `!` command (omp records it as cancelled): the chat screen's. */
export const ShellStopContext = createContext<(() => void) | null>(null);

/** What a notice row does: dismiss it (`store.dismissNotice`), and note a shared service's one-time link was followed. */
export const NoticeActionsContext = createContext<{
  readonly dismiss: (id: number) => void;
  readonly shareUsed: (shareId: string) => void;
} | null>(null);

/** The chat's subagents for a tool step's links: their ids, and opening one's view. */
export const AgentsContext = createContext<{
  readonly ids: readonly string[];
  readonly open: (id: string) => void;
} | null>(null);

/**
 * A row the reader opened or closed (a step group, thinking): it grows or shrinks the chat under their finger, so the
 * chat screen keeps the list where it is for it rather than following the end.
 */
export const ReaderToggleContext = createContext<() => void>(() => {});

/** A message's menu opens after a hold this long: iOS's own context-menu hold, so a slow drag scrolls instead. */
const LONG_PRESS_MS = 500;

/** The code block's token colours from the theme's code colours; a role the theme lacks is left to the library. */
function syntaxColors(): Record<string, string> {
  const from: Readonly<Record<string, string>> = {
    keyword: "--syn-keyword",
    tag: "--syn-keyword",
    operator: "--syn-operator",
    string: "--syn-string",
    number: "--syn-number",
    constant: "--syn-number",
    comment: "--syn-comment",
    function: "--syn-function",
    type: "--syn-type",
    variable: "--syn-variable",
    property: "--syn-property",
    attribute: "--syn-property",
  };
  const colours: Record<string, string> = { punctuation: colors.text, embedded: colors.text };
  for (const [token, name] of Object.entries(from)) {
    const value = webLook()[name];
    if (value !== undefined) colours[token] = value;
  }
  return colours;
}

const markdownStyle: MarkdownStyle = {
  paragraph: { color: colors.text, fontSize: 17, lineHeight: 25, marginBottom: 8 },
  h1: { color: colors.text, fontSize: 22, fontWeight: "700", marginTop: 6, marginBottom: 8 },
  h2: { color: colors.text, fontSize: 19, fontWeight: "700", marginTop: 6, marginBottom: 6 },
  h3: { color: colors.text, fontSize: 17, fontWeight: "600", marginTop: 4, marginBottom: 4 },
  list: {
    color: colors.text,
    fontSize: 16,
    lineHeight: 23,
    bulletColor: colors.muted,
    markerColor: colors.muted,
    gapWidth: 8,
    itemSpacing: 4,
  },
  // Inline code as the web's (`.tr-md code`, `.tr-md :not(pre) > code`): the theme's string colour on the card colour,
  // a hairline of its border colour, monospace at 0.86 of the prose.
  code: {
    color: webLook()["--syn-string"] ?? colors.accent,
    backgroundColor: colors.surface,
    borderColor: webLook()["--border"] ?? colors.border,
    fontFamily: "Menlo",
    fontSize: 14.5,
  },
  // Code in the theme's code colours, as the web's highlight.js tokens take `--syn-*` (`styles/syntax.css`): a tag as
  // a keyword, an attribute as a property; punctuation and embedded code keep the text's colour. The library colours
  // with its own grammars (`"enriched-markdown".enableCodeHighlight` in package.json).
  codeBlock: {
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    padding: 10,
    color: colors.text,
    fontSize: 13,
    marginBottom: 8,
    syntaxColors: syntaxColors(),
  },
  link: { color: colors.accent, underline: false },
  // A formula made a link (`mathLinks.ts`) looks as math does: the text's colour, no underline.
  linkVariants: { [`^${TEX_LINK}`]: { color: colors.text, underline: false } },
  // A quote as the web's (`.tr-md blockquote`): muted text on the chat itself behind the accent's bar. The library's own
  // fill is near-white, made for a light page: lists and math in a quote, in the theme's light text, vanished on it
  // (owner's phone, 2026-12-09).
  blockquote: {
    color: colors.muted,
    backgroundColor: "transparent",
    borderColor: colors.accent,
    borderWidth: 2,
    gapWidth: 12,
  },
  // `==marked==` text keeps the library's yellow, so it is dark ink on it, as a browser's `<mark>`.
  highlight: { color: "#1f2328" },
  // Tables in the theme's colours (the library's own are light: white cells on a dark chat, 2026-12-02); a wide one
  // scrolls sideways in its box.
  table: {
    color: colors.text,
    fontSize: 15,
    lineHeight: 21,
    headerTextColor: colors.text,
    headerBackgroundColor: colors.surface,
    rowEvenBackgroundColor: colors.background,
    rowOddBackgroundColor: colors.background,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: 8,
    cellPaddingHorizontal: 10,
    cellPaddingVertical: 6,
    marginTop: 4,
    marginBottom: 10,
  },
  thematicBreak: { color: colors.border, height: 1, marginTop: 8, marginBottom: 8 },
  taskList: {
    borderColor: colors.muted,
    checkedColor: colors.accent,
    checkmarkColor: colors.onAccent,
  },
  // Math in the theme's colours, as the web's KaTeX takes the text's (the library's own are black on white: dark ink on
  // a dark chat, 2026-12-04); a display formula sits on the chat itself, centred.
  math: {
    color: colors.text,
    backgroundColor: "transparent",
    padding: 4,
    marginTop: 4,
    marginBottom: 8,
    textAlign: "center",
  },
  inlineMath: { color: colors.text },
} as MarkdownStyle;

/** In a person's bubble: the same Markdown, with less room under each paragraph. */
const bubbleStyle: MarkdownStyle = {
  ...markdownStyle,
  paragraph: { ...markdownStyle.paragraph, marginBottom: 4 },
};

/** The Markdown style for a style's prose or the person's turn (`styleLook.ts`), made once per style. */
const styled = new Map<string, MarkdownStyle>();
function markdownFor(style: string, bubble: boolean): MarkdownStyle {
  const key = `${style}:${bubble ? "turn" : "prose"}`;
  const made = styled.get(key);
  if (made !== undefined) return made;
  const look = styleLook(style);
  const words = bubble ? look.userText : look.prose;
  const base = bubble ? bubbleStyle : markdownStyle;
  const face = {
    ...(words.fontFamily === undefined ? {} : { fontFamily: words.fontFamily }),
    ...(words.fontSize === undefined ? {} : { fontSize: words.fontSize }),
    ...(words.lineHeight === undefined ? {} : { lineHeight: words.lineHeight }),
    ...(words.fontWeight === undefined ? {} : { fontWeight: String(words.fontWeight) }),
    ...(typeof words.color === "string" ? { color: words.color } : {}),
  };
  const next: MarkdownStyle = {
    ...base,
    paragraph: { ...base.paragraph, ...face },
    list: { ...base.list, ...face },
    ...(typeof words.color === "string"
      ? {
          math: { ...base.math, color: words.color },
          inlineMath: { color: words.color },
          linkVariants: { [`^${TEX_LINK}`]: { color: words.color, underline: false } },
        }
      : {}),
  } as MarkdownStyle;
  styled.set(key, next);
  return next;
}

/** What the text itself still holds as a picture (`picturesAsLinks` makes links of them) is not fetched by itself. */
const neverLoaded = () => ({ uri: "" });

/** A tapped formula's LaTeX, with Copy, as the web app's formula box (`mathLinks.ts`). */
function showTex(tex: string): void {
  Alert.alert("LaTeX", tex, [
    { text: "Close", style: "cancel" },
    { text: "Copy", onPress: () => void Clipboard.setStringAsync(tex) },
  ]);
}

/**
 * Markdown as the transcript draws it (also a side question's answer, and a person's message, as the web draws theirs),
 * in the look's style; a tapped link follows `LinkPlace`'s rules, and a known thread's id is its name, a link to it
 * (`nameThreadIds`), as is the name of a chat a message names (`chatsAsLinks`).
 */
export const Md = memo(function Md({
  text: written,
  streaming = false,
  bubble = false,
  selectable = false,
}: {
  text: string;
  streaming?: boolean;
  bubble?: boolean;
  selectable?: boolean;
}) {
  const text = chatsAsLinks(written);
  const follow = useFollowLink();
  const { style } = useLookPrefs();
  const threads = useContext(ThreadNamesContext);
  const view = useViewOf(text);
  // A reply's figures and the charts under its tables are drawn by the web app's code (`FigureView`); a person's own
  // message is drawn as they wrote it.
  const parts = useMemo(
    () => (bubble ? [{ kind: "text" as const, text }] : replyParts(text, streaming, threads)),
    [text, streaming, bubble, threads],
  );
  // The files it links to; its pictures load themselves.
  useLinkedFiles(
    streaming || bubble
      ? ""
      : parts.map((part) => (part.kind === "text" ? part.text : "")).join("\n"),
  );
  /** What is being written, without what only reads once it is whole. */
  const soFar = (markdown: string) => withoutOpenThreadId(withoutOpenFormula(markdown), threads);
  const words = (markdown: string, last: boolean, part = 0) => (
    <EnrichedMarkdownText
      key={`${view}:${part}`}
      markdown={nameThreadIds(
        linkMath(bracketMath(picturesAsLinks(streaming && last ? soFar(markdown) : markdown))),
        threads,
      )}
      resolveImageSource={neverLoaded}
      flavor="github"
      markdownStyle={markdownFor(style, bubble)}
      streamingAnimation={streaming && last}
      selectable={selectable}
      onLinkPress={({ url }) => {
        const tex = texOfLink(url);
        if (tex === null) follow(url);
        else showTex(tex);
      }}
    />
  );
  const only = parts.length === 1 ? parts[0] : undefined;
  if (only?.kind === "text") return words(only.text, true);
  return (
    <View>
      {parts.map((part, index) =>
        part.kind === "text" ? (
          words(part.text, index === parts.length - 1, index)
        ) : part.kind === "picture" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the same picture may stand in a reply twice
          <PictureView key={`${index}:${part.href}`} href={part.href} alt={part.alt} />
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: a reply's parts keep their order
          <FigureView key={index} part={part} streaming={streaming} />
        ),
      )}
    </View>
  );
});

/**
 * A tool call as the web app's tool card heads it: a status dot (a spinner while it runs), its name and what it is for
 * (`callSummary`). A tap opens it as the web's card opens: the web's own view of that tool under the head (`ToolBody`),
 * sized to it.
 */
function CallLine({
  id,
  name,
  intent,
  args,
  argsCut,
  result,
  running,
  failed,
}: {
  id: string;
  name: string;
  intent?: string;
  args: unknown;
  /** The window brought its long arguments cut (`lightEntry`). */
  argsCut: boolean;
  result: ToolResultMessage | undefined;
  running: boolean;
  failed: boolean;
}) {
  const [open, setOpen] = useRecyclingState(false, [id]);
  // The opened view's height, as it reports it; none until it has drawn.
  const [height, setHeight] = useRecyclingState<number | null>(null, [id]);
  const toggled = useContext(ReaderToggleContext);
  const agents = useContext(AgentsContext);
  const threads = useContext(ThreadNamesContext);
  const { style } = useLookPrefs();
  const look = styleLook(style);
  // A window brings a step as its closed line shows it (`lightEntry`); an opened card reads the whole of it, once.
  const wholeOf = useContext(WholeStepContext);
  const call = useWhole<unknown>(
    id,
    args,
    argsCut,
    open,
    wholeOf === null ? null : () => wholeOf.args(id),
  );
  const answer = useWhole<ToolResultLike | undefined>(
    id,
    result,
    result !== undefined && ("outputCut" in result || "detailsCut" in result),
    open,
    wholeOf === null ? null : () => wholeOf.result(id),
  );
  // An older server's cut output (its start and end) shows until the whole is read; a light one has nothing to show.
  const light = (result as { outputCut?: unknown } | undefined)?.outputCut === true;
  const waits = [call, ...(light ? [answer] : [])].filter((part) => part.state !== "whole");
  const unread = waits.filter((part) => part.state === "failed");
  // Its web view starts while the step is still being read (it took its own time after the read, on a thin link), and
  // shows once there is something to draw in it.
  const room = waits.length > 0 ? null : height;
  return (
    <View style={[styles.card, look.card, failed && styles.cardFailed, failed && look.cardFailed]}>
      <Pressable
        onPress={() => {
          toggled();
          setOpen(!open);
        }}
        accessibilityRole="button"
        accessibilityState={{ expanded: open, busy: running }}
        style={({ pressed }) => [styles.cardHead, look.cardHead, pressed && styles.cardPressed]}
      >
        {running ? (
          <ActivityIndicator size="small" color={colors.muted} style={styles.cardSpin} />
        ) : (
          <View
            style={[
              styles.cardDot,
              {
                backgroundColor: failed
                  ? webColor("--err", colors.danger)
                  : webColor("--ok", "#6fbf86"),
              },
            ]}
          />
        )}
        <Text style={styles.cardName}>{name}</Text>
        <Text style={[styles.cardSum, failed && styles.failed]} numberOfLines={1}>
          {intent ?? callSummary(name, args, threads)}
        </Text>
        <Text style={styles.cardChev}>{open ? "⌄" : "›"}</Text>
      </Pressable>
      {open ? (
        <View style={styles.callView}>
          {unread.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => {
                for (const part of unread) part.retry();
              }}
            >
              <Text style={[styles.callWait, styles.muted]}>
                Could not load this step. Tap to try again.
              </Text>
            </Pressable>
          ) : room === null ? (
            <ActivityIndicator style={styles.callWait} color={colors.muted} />
          ) : null}
          {unread.length > 0 ? null : (
            <ToolBody
              name={name}
              args={call.value}
              result={answer.value}
              running={running}
              look={webLookOf(style)}
              onHeight={async (next) => setHeight(next)}
              agentIds={agents?.ids ?? []}
              onOpenAgent={async (agentId) => agents?.open(agentId)}
              dom={{ scrollEnabled: false, containerStyle: { height: room ?? 1 } }}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

/**
 * A thinking block as the web's (`ThinkingBlock`): a chevron and "thinking" in italics; a tap shows what it thought. One
 * the window brought cut (`thinkingCut`) reads its whole entry when opened. `id` tells the chat's blocks apart: the list
 * draws other rows in the same view, and a cut block has no text of its own to be told by.
 */
function Thinking({
  id,
  text,
  redacted,
  cutFrom,
}: {
  id: string;
  text: string;
  redacted: boolean;
  cutFrom?: ThinkingFrom;
}) {
  const [open, setOpen] = useRecyclingState(false, [id]);
  const toggled = useContext(ReaderToggleContext);
  const wholeOf = useContext(WholeEntryContext);
  const thought = useWhole(
    id,
    text,
    cutFrom !== undefined,
    open,
    wholeOf === null || cutFrom === undefined ? null : readThinking(wholeOf, cutFrom),
  );
  return (
    <Pressable
      onPress={() => {
        toggled();
        setOpen(!open);
      }}
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
    >
      <View style={styles.thinkHead}>
        <Icon name={open ? "chevron.down" : "chevron.right"} size={11} color={colors.muted} />
        <Text style={styles.thinkWord}>thinking{redacted ? " · redacted" : ""}</Text>
      </View>
      {open ? (
        <Text style={styles.thinking}>
          {redacted ? "(redacted by provider)" : wholeWords(thought)}
        </Text>
      ) : null}
    </Pressable>
  );
}

/** An opened text the window brought cut: its words once read; the start it came with and "Reading…" until then. */
function wholeWords({
  value,
  state,
}: {
  readonly value: string;
  readonly state: "whole" | "reading" | "failed";
}): string {
  if (state === "whole") return value;
  const wait =
    state === "failed"
      ? "Could not load the rest. Close and open this step to try again."
      : "Loading…";
  return value === "" ? wait : `${value}…\n\n${wait}`;
}

function Reply({
  message,
  results,
  streaming,
  entryId,
}: {
  message: AssistantMessage;
  results: ReadonlyMap<string, ToolResultMessage>;
  streaming: boolean;
  /** The saved entry the reply is (none while it streams), for parts the window brought cut. */
  entryId?: string;
}) {
  const last = message.content.length - 1;
  const selectText = useContext(SelectTextContext);
  const words = message.content
    .flatMap((block) => (block.type === "text" && block.text.trim() !== "" ? [block.text] : []))
    .join("\n\n");
  return (
    // Not one accessibility element: VoiceOver (and the checks) read the reply's text inside it.
    <Pressable
      accessible={false}
      style={styles.reply}
      disabled={words === ""}
      onPress={closeKeyboard}
      onLongPress={() => openMessageMenu(words, selectText)}
      delayLongPress={LONG_PRESS_MS}
    >
      {message.content.map((block, index) => {
        const key = `${index}`;
        switch (block.type) {
          case "text":
            return block.text.trim() === "" ? null : (
              <Md key={key} text={block.text} streaming={streaming && index === last} />
            );
          case "thinking":
            return (
              <Thinking
                key={key}
                id={`${message.timestamp}:${key}`}
                text={block.thinking}
                redacted={false}
                cutFrom={thinkingFrom(block, entryId, index)}
              />
            );
          case "redactedThinking":
            return <Thinking key={key} id={`${message.timestamp}:${key}`} text="" redacted />;
          case "toolCall": {
            const result = results.get(block.id);
            return (
              <CallLine
                key={key}
                id={block.id}
                name={block.name}
                {...(block.intent === undefined ? {} : { intent: block.intent })}
                args={block.arguments}
                argsCut={"argsCut" in block}
                result={result}
                running={result === undefined && streaming}
                failed={result?.isError === true}
              />
            );
          }
          default:
            return null;
        }
      })}
      {message.stopReason === "error" || message.stopReason === "aborted" ? (
        <Text style={[styles.muted, styles.failed]}>
          {message.stopReason === "aborted" ? "Stopped" : failureWords(message) || "Failed"}
        </Text>
      ) : null}
      {/* Under a reply that ended its turn, as in the ChatGPT app: Copy and Share. */}
      {!streaming && message.stopReason === "stop" && words !== "" ? (
        <ReplyActions text={words} />
      ) : null}
    </Pressable>
  );
}

function ReplyActions({ text }: { text: string }) {
  const [copied, setCopied] = useRecyclingState(false, [text]);
  useEffect(() => {
    if (!copied) return;
    const back = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(back);
  }, [copied, setCopied]);
  return (
    <View style={styles.actions}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={copied ? "Copied" : "Copy reply"}
        hitSlop={10}
        onPress={() => {
          void Clipboard.setStringAsync(text);
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setCopied(true);
        }}
      >
        <Icon name={copied ? "checkmark" : "doc.on.doc"} size={15} color={colors.muted} />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Share reply"
        hitSlop={10}
        onPress={() => void Share.share({ message: text })}
      >
        <Icon name="square.and.arrow.up" size={15} color={colors.muted} />
      </Pressable>
    </View>
  );
}

/** The pictures a message carries (its image parts), as data URIs for thumbnails under it. */
function picturesOf(content: unknown): string[] {
  if (!Array.isArray(content)) return [];
  return content.flatMap((part: { type?: string; data?: string; mimeType?: string }) =>
    part.type === "image" && typeof part.data === "string"
      ? [`data:${part.mimeType ?? "image/jpeg"};base64,${part.data}`]
      : [],
  );
}

function Pictures({ uris }: { uris: readonly string[] }) {
  if (uris.length === 0) return null;
  return (
    <View style={styles.pictures}>
      {uris.map((uri, index) => (
        // The data's last characters tell the pictures apart (one picture attached twice would share a key).
        <View key={uri.slice(-32)} style={styles.picture}>
          <Image
            source={{ uri }}
            style={styles.pictureImage}
            accessibilityLabel={`Image ${index + 1}`}
          />
          <Text style={styles.pictureCaption}>Image {index + 1}</Text>
        </View>
      ))}
    </View>
  );
}

function UserMessage({
  content,
  pictures = [],
  entryId,
}: {
  content: string;
  pictures?: readonly string[];
  /** omp's id for the message once saved; a message shown before omp saved it ("live-…") has none to edit from. */
  entryId?: string;
}) {
  const selectText = useContext(SelectTextContext);
  const edit = useContext(EditContext);
  const look = styleLook(useLookPrefs().style);
  const onEdit =
    edit === null || entryId === undefined || entryId.startsWith("live-")
      ? null
      : () => edit(entryId);
  const notice = splitAppNotice(content);
  if (notice !== null)
    return (
      <Notice
        id={entryId ?? notice.text}
        customType="app-notice"
        details={{ source: notice.source }}
        content={notice.text}
      />
    );
  const { text: withoutContext, context, mentions } = splitHostContext(content);
  const { text, files } = splitAttached(withoutContext);
  const words = text.trim() === "" ? null : <Md text={withChatLinks(text, mentions)} bubble />;
  return (
    <View style={[styles.userWrap, look.userAtStart && styles.userAtStart]}>
      {context === null ? null : (
        <Text style={styles.tag} numberOfLines={1}>
          {context.title ?? context.host}
        </Text>
      )}
      <Pressable
        accessible={false}
        style={[styles.user, look.user]}
        onPress={closeKeyboard}
        onLongPress={() => openMessageMenu(text, selectText, onEdit)}
        delayLongPress={LONG_PRESS_MS}
      >
        {look.userMark === null || words === null ? (
          words
        ) : (
          <View style={styles.userMarked}>
            <Text style={styles.userMark}>{look.userMark}</Text>
            <View style={styles.grow}>{words}</View>
          </View>
        )}
        <SentFiles files={files} />
      </Pressable>
      <Pictures uris={pictures} />
    </View>
  );
}

/**
 * One row of a notice, as the web's `tr-job-row`: a mark in its tone, omp's words and a dim tag, the id and a dim note.
 * Where they do not fit on one line, the id and its note go under the words, both of them. As one text they wrapped to
 * the row's edge, with the second line as far from the first as the next job (2026-12-29).
 */
interface NoticeRowView {
  readonly tone: "ok" | "err" | "muted";
  readonly text: string;
  readonly tag?: string;
  readonly id: string;
  readonly note?: string;
}

function NoticeRowLine({ row, lead }: { row: NoticeRowView; lead?: string }) {
  const tone =
    row.tone === "err"
      ? webColor("--err", colors.danger)
      : row.tone === "ok"
        ? webColor("--ok", "#6fbf86")
        : colors.muted;
  return (
    <View style={styles.noticeRow}>
      {lead === undefined ? null : (
        <Text style={[styles.noticeWords, styles.noticeLead]}>{lead}</Text>
      )}
      <Text style={[styles.noticeWords, styles.noticeMark, { color: tone }]}>
        {row.tone === "err" ? "✕" : row.tone === "ok" ? "✓" : "■"}
      </Text>
      <View style={styles.noticeParts}>
        <Text style={[styles.noticeWords, row.tone === "err" && { color: tone }]}>
          {row.text}
          {row.tag === undefined ? null : <Text style={styles.noticeDim}>{` ${row.tag}`}</Text>}
        </Text>
        <Text style={styles.noticeWords}>
          <Text style={styles.noticeId}>{row.id}</Text>
          {row.note === undefined ? null : <Text style={styles.noticeDim}>{` (${row.note})`}</Text>}
        </Text>
      </View>
    </View>
  );
}

/**
 * One of omp's messages, or a notice something other than the person put into the chat, as the web draws it
 * (`Transcript.tsx` `Note`, `JobNotice`, transcript.css `tr-custom`): under its heading in the text's colour, folded to
 * one line when longer (`noticeFolds`), a tap opens the rest; a finished background job as its rows (a ✓ or ✕ in the
 * theme's ok or error colour, the job's type dim, its id in the accent), what it delivered, text and pictures, folded
 * under them.
 */
function Notice({
  id,
  customType,
  cut = false,
  ...given
}: {
  /** The saved entry it is, or what else tells it apart (`Thinking`'s `id`). */
  id: string;
  customType: string;
  details: unknown;
  content: unknown;
  /** The window brought its start only (`contentCut`): opened, it reads the whole of entry `id`. */
  cut?: boolean;
}) {
  const [open, setOpen] = useRecyclingState(false, [id]);
  const wholeOf = useContext(WholeEntryContext);
  const { value, state } = useWhole(
    id,
    { details: given.details, content: given.content },
    cut,
    open,
    wholeOf === null ? null : readNotice(wholeOf, id),
  );
  const { details, content } = value;
  const job = customType === "async-result";
  const note: NoticeView = job
    ? { known: true, rows: [], body: deliveredText(content) }
    : describeNotice(customType, details, contentText(content));
  const rows: NoticeRowView[] = job
    ? jobRows(details, content).map((row) => ({
        tone: row.tone,
        text: row.text,
        tag: `[${row.type}]`,
        id: row.jobId,
        ...(row.duration === undefined ? {} : { note: row.duration }),
      }))
    : note.rows.map((row) => ({
        tone: row.tone,
        text: row.text,
        id: row.name,
        ...(row.exit === undefined && row.duration === undefined
          ? {}
          : {
              note: [row.exit === undefined ? null : `exit ${row.exit}`, row.duration ?? null]
                .filter((part) => part !== null)
                .join(", "),
            }),
      }));
  const named = useThreadsNamed();
  const heading = note.heading ?? (note.known ? undefined : customType);
  const folds = job ? note.body.trim() !== "" : noticeFolds(note);
  const words = wholeWords({ value: note.body, state });
  const toggled = useContext(ReaderToggleContext);
  const chevron = open ? "⌄ " : "› ";
  const body =
    note.body.trim() === "" || (folds && !open) ? null : job ? (
      <Text style={styles.callCode}>{words}</Text>
    ) : (
      <Md text={words} />
    );
  const rowLines =
    rows.length === 0 ? null : (
      <View style={styles.noticeRows}>
        {rows.map((row) => (
          <NoticeRowLine key={`${row.id}:${row.text}`} row={row} />
        ))}
      </View>
    );
  if (!folds)
    return (
      <View style={styles.notice}>
        {heading === undefined ? null : <Text style={styles.noticeHead}>{heading}</Text>}
        {rowLines}
        {body}
      </View>
    );
  return (
    <View style={styles.notice}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        onPress={() => {
          toggled();
          setOpen(!open);
        }}
        hitSlop={6}
        style={styles.noticeToggle}
      >
        {heading === undefined ? (
          <View style={styles.noticeRows}>
            {rows.map((row, index) => (
              <NoticeRowLine
                key={`${row.id}:${row.text}`}
                row={row}
                lead={index === 0 ? chevron.trim() : ""}
              />
            ))}
          </View>
        ) : (
          <Text style={styles.noticeHead} numberOfLines={open ? undefined : 1}>
            <Text style={styles.noticeChev}>{chevron}</Text>
            {heading}
            {open ? null : (
              <Text style={styles.noticeStart}>{`  ${named(noticeStart(note.body))}`}</Text>
            )}
          </Text>
        )}
      </Pressable>
      {heading === undefined ? null : rowLines}
      {body}
      {job && open ? (
        <View style={styles.noticePictures}>
          <Pictures uris={picturesOf(content)} />
        </View>
      ) : null}
    </View>
  );
}

function Entry({ entry }: { entry: SessionEntry }) {
  switch (entry.type) {
    case "message": {
      const { message } = entry;
      if (message.role === "user")
        return (
          <UserMessage
            content={contentText(message.content)}
            pictures={picturesOf(message.content)}
            entryId={entry.id}
          />
        );
      if (message.role === "custom")
        return (
          <Notice
            id={entry.id}
            customType={message.customType}
            details={message.details}
            content={message.content}
            cut={"contentCut" in message}
          />
        );
      return null;
    }
    case "custom_message":
      return (
        <Notice
          id={entry.id}
          customType={entry.customType}
          details={entry.details}
          content={entry.content}
          cut={"contentCut" in entry}
        />
      );
    case "compaction":
      return <Text style={styles.divider}>Context compacted</Text>;
    case "branch_summary":
      return <Text style={styles.divider}>Branch summary</Text>;
    case "model_change":
      return <Text style={styles.divider}>Model → {entry.model}</Text>;
    case "thinking_level_change":
      return <Text style={styles.divider}>Thinking → {entry.thinkingLevel ?? "off"}</Text>;
    default:
      return null;
  }
}

/** A colour of the theme's web look (`--ok`), when it came as one React Native draws; else `fallback`. */
function webColor(name: string, fallback: string): string {
  const value = webLook()[name];
  return value !== undefined && /^(#|rgb)/.test(value) ? value : fallback;
}

/**
 * A run of tool calls, folded to one card as the web app's (`ToolGroup`, `tv-card tv-group`): a status dot (a spinner
 * while one runs), how many calls, what the last lead-in or call was for, how many failed, and a chevron; open, the
 * calls inside it.
 */
/** The head of a run of calls is one line: its type grows this much with the reader's, and no more. */
const HEAD_TYPE_MOST = 1.6;

function Group({
  id,
  items,
  busy,
  results,
}: {
  /** The row's key: the same while the run grows at either end, so what was opened in it stays open. */
  id: string;
  items: readonly GroupItem[];
  busy: boolean;
  results: ReadonlyMap<string, ToolResultMessage>;
}) {
  const [open, setOpen] = useRecyclingState(false, [id]);
  const toggled = useContext(ReaderToggleContext);
  const threads = useContext(ThreadNamesContext);
  const named = useThreadsNamed();
  const look = styleLook(useLookPrefs().style);
  const calls = items.filter((item) => item.kind === "call");
  const pending = calls.filter((call) => call.pending && !results.has(call.id));
  const running = pending.length > 0 || busy;
  const failed = calls.filter((call) => results.get(call.id)?.isError === true).length;
  // As the web's group head: the last lead-in's words, else the call running now, else the calls by tool.
  const lastLead = [...items].reverse().find((item) => item.kind === "lead");
  const now = pending[pending.length - 1];
  const title =
    lastLead?.kind === "lead"
      ? named(leadTitle(lastLead.text))
      : now !== undefined
        ? (now.intent ?? `${now.name} ${callSummary(now.name, now.args, threads)}`)
        : countsByTool(calls.map((call) => call.name));
  return (
    <View
      style={[
        styles.card,
        look.card,
        failed > 0 && styles.cardFailed,
        failed > 0 && look.cardFailed,
      ]}
    >
      <Pressable
        onPress={() => {
          toggled();
          setOpen(!open);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${calls.length} tool calls${failed > 0 ? `, ${failed} failed` : ""}`}
        accessibilityState={{ expanded: open, busy: running }}
        style={({ pressed }) => [styles.cardHead, look.cardHead, pressed && styles.cardPressed]}
      >
        {running ? (
          <ActivityIndicator size="small" color={colors.muted} style={styles.cardSpin} />
        ) : (
          <View
            style={[
              styles.cardDot,
              {
                backgroundColor:
                  failed > 0 ? webColor("--err", colors.danger) : webColor("--ok", "#6fbf86"),
              },
            ]}
          />
        )}
        <Text style={styles.cardName} maxFontSizeMultiplier={HEAD_TYPE_MOST}>
          {calls.length} tool calls
        </Text>
        <Text style={styles.cardSum} numberOfLines={1} maxFontSizeMultiplier={HEAD_TYPE_MOST}>
          {title}
          {failed > 0 ? <Text style={styles.failed}>{` · ${failed} failed`}</Text> : null}
        </Text>
        <Text style={styles.cardChev}>{open ? "⌄" : "›"}</Text>
      </Pressable>
      {open ? (
        <View style={styles.cardBody}>
          {items.map((item) =>
            item.kind === "call" ? (
              <CallLine
                key={item.id}
                id={item.id}
                name={item.name}
                {...(item.intent === undefined ? {} : { intent: item.intent })}
                args={item.args}
                argsCut={item.argsCut === true}
                result={results.get(item.id)}
                running={item.pending && !results.has(item.id)}
                failed={results.get(item.id)?.isError === true}
              />
            ) : item.kind === "thinking" ? (
              <Thinking
                key={item.key}
                id={item.key}
                text={item.text}
                redacted={item.redacted}
                cutFrom={item.cutFrom}
              />
            ) : (
              <Text key={item.key} style={styles.lead}>
                {item.text}
              </Text>
            ),
          )}
        </View>
      ) : null}
    </View>
  );
}

interface RowViewProps {
  readonly row: TranscriptRow;
  readonly results: ReadonlyMap<string, ToolResultMessage>;
}

/** What a row other than a reply (`replyOf`) shows. */
function otherBody(
  row: TranscriptRow,
  results: ReadonlyMap<string, ToolResultMessage>,
): React.ReactNode {
  switch (row.kind) {
    case "stream":
      return null;
    case "entry":
      return <Entry entry={row.entry} />;
    case "tools":
      return (
        <View>
          {row.tools.map((tool) => (
            <CallLine
              key={tool.toolCallId}
              id={tool.toolCallId}
              name={tool.toolName}
              {...(tool.intent === undefined ? {} : { intent: tool.intent })}
              args={tool.args}
              argsCut={false}
              result={undefined}
              running
              failed={false}
            />
          ))}
        </View>
      );
    case "toolgroup":
      return <Group id={row.key} items={row.items} busy={row.busy === true} results={results} />;
    case "working":
      // That omp works shows in the box (Pause and Stop); here only a spinner where its next words will come.
      return (
        <View style={styles.callLine} accessibilityLabel={row.said ?? "Working"}>
          <ActivityIndicator size="small" color={colors.muted} />
          {row.said === null ? null : <Text style={styles.muted}>{row.said}</Text>}
        </View>
      );
    case "failure":
      return <FailureStrip error={row.error} latest={row.latest} tries={row.tries} />;
    case "notice":
      return <NoticeLine notice={row.notice} />;
    case "shell":
      return <ShellRow run={row.run} />;
  }
}

/** A row's view, drawn again only when the row or a result it shows is another (`TranscriptRows`). */
export const RowView = memo(function RowView({ row, results }: RowViewProps) {
  useRowDrawn();
  // The reply being written and the one saved are the same elements: as it ends, nothing of it is made again.
  const reply = replyOf(row);
  return (
    <RowKeyContext.Provider value={row.key}>
      <View style={styles.row}>
        {reply === null ? (
          otherBody(row, results)
        ) : (
          <Reply
            message={reply.message}
            results={results}
            streaming={reply.pending}
            {...(row.kind === "entry" ? { entryId: row.entry.id } : {})}
          />
        )}
      </View>
    </RowKeyContext.Provider>
  );
}, sameView);

function sameView(was: RowViewProps, now: RowViewProps): boolean {
  return was.row === now.row && readsSame(now.row, was.results, now.results);
}

/**
 * What a built-in command printed, or omp's notification, as the web's notice row: in its level's colour, kept until ×
 * dismisses it; omp's status lines stay one dim line. The services this chat shared have a link each (one-time, opened
 * in Safari).
 */
function NoticeLine({ notice }: { notice: ChatNotice }) {
  const actions = useContext(NoticeActionsContext);
  if (notice.level === "status")
    return (
      <Text style={styles.muted} numberOfLines={1}>
        {notice.text}
      </Text>
    );
  const noModel = noModelOf(notice.text);
  if (noModel !== null)
    return (
      <NoModelStrip
        what={noModel}
        onDismiss={actions === null ? undefined : () => actions.dismiss(notice.id)}
      />
    );
  const signedOut = signedOutOf(notice.text);
  if (signedOut !== null)
    return (
      <SignedOutStrip
        what={signedOut}
        onDismiss={actions === null ? undefined : () => actions.dismiss(notice.id)}
      />
    );
  const services = linkedServices(notice.services ?? []);
  return (
    <View
      style={styles.noticeBox}
      accessibilityRole={notice.level === "error" ? "alert" : "summary"}
    >
      <Text
        selectable
        style={[
          styles.noticeText,
          notice.level === "output" && styles.noticeOutput,
          notice.level === "warning" && styles.noticeWarning,
          notice.level === "error" && styles.failed,
        ]}
      >
        {notice.text}
      </Text>
      {services.length === 0 ? null : (
        <View style={styles.noticeLinks}>
          {services.map(({ id, port, url }) => (
            <Pressable
              key={id}
              accessibilityRole="link"
              accessibilityLabel={
                services.length === 1 ? "Open the shared service" : `Open port ${port}`
              }
              disabled={url === null}
              onPress={() => {
                if (url === null) return;
                void Linking.openURL(url);
                actions?.shareUsed(id);
              }}
              hitSlop={services.length === 1 ? 8 : 4}
              style={({ pressed }) => [
                styles.noticeOpen,
                (pressed || url === null) && styles.dimmed,
              ]}
            >
              <Text style={styles.noticeOpenText}>{services.length === 1 ? "Open" : port}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {actions === null ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          onPress={() => actions.dismiss(notice.id)}
          hitSlop={10}
        >
          <Icon name="xmark" size={12} color={colors.muted} />
        </Pressable>
      )}
    </View>
  );
}

// Terminal colour and cursor codes; the row shows the text without them.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching the escape character is the point
const ANSI = /\x1b\[[0-?]*[ -/]*[@-~]/g;

/** A `!` or `$` run, as the web app's run box: the command, what it printed, how it ended; a running command has Stop. */
function ShellRow({ run }: { run: ShellRunView }) {
  const stop = useContext(ShellStopContext);
  const output = run.output.replace(ANSI, "").trimEnd();
  const ending = run.running
    ? "running…"
    : run.cancelled
      ? "cancelled"
      : run.exitCode === undefined
        ? "ended"
        : `exit ${run.exitCode}`;
  const failed = !run.running && !run.cancelled && run.exitCode !== undefined && run.exitCode !== 0;
  return (
    <View
      style={styles.shell}
      accessibilityLabel={`${run.method === "bash" ? "Shell" : "Python"} run: ${run.input}`}
    >
      <View style={styles.shellHead}>
        <Text style={[styles.mono, styles.shellInput]} selectable>
          <Text style={styles.prompt}>{run.method === "bash" ? "$ " : ">>> "}</Text>
          {run.input}
        </Text>
        {/* `!!` and `$$`: omp keeps the run out of what the model sees, as the web's run box says. */}
        {run.excludeFromContext ? <Text style={styles.shellTag}>not in context</Text> : null}
      </View>
      {output === "" ? null : (
        // All of it, in a box that scrolls past about 18 lines, as the web's (288 px): cut at 12 lines, the rest was gone.
        <ScrollView
          automaticallyAdjustsScrollIndicatorInsets={false}
          style={styles.shellOut}
          nestedScrollEnabled
        >
          <Text style={styles.mono} selectable>
            {output}
          </Text>
        </ScrollView>
      )}
      <View style={styles.shellFoot}>
        <Text style={[styles.shellEnd, failed && styles.failed]}>
          {ending}
          {run.truncated ? " · output truncated" : ""}
        </Text>
        {run.running && run.method === "bash" && stop !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Stop the command"
            onPress={stop}
            hitSlop={8}
          >
            <Text style={styles.shellStop}>Stop</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 16, paddingVertical: 6 },
  reply: { gap: 4 },
  userWrap: { alignItems: "flex-end", gap: 4 },
  // Styles whose turn is a line across the column (paper, console, blocks), not a bubble at the right.
  userAtStart: { alignItems: "stretch" },
  // The mark on the first line of the words: the box's top, at the words' line height.
  userMarked: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  userMark: { color: colors.accent, fontWeight: "700", fontFamily: "Menlo", lineHeight: 20 },
  grow: { flex: 1 },
  user: {
    maxWidth: "80%",
    backgroundColor: colors.surface,
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 4,
  },
  pictures: { flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 8 },
  picture: { alignItems: "center", gap: 2 },
  pictureImage: { width: 120, height: 120, borderRadius: 12, backgroundColor: colors.surface },
  pictureCaption: { color: colors.muted, fontSize: 12 },
  actions: { flexDirection: "row", gap: 22, paddingTop: 2, paddingBottom: 4 },
  tag: { color: colors.muted, fontSize: 12, maxWidth: "86%" },
  // As the web's `tr-custom` (transcript.css): no frame or bar, the heading in the text's colour.
  notice: { gap: 4 },
  noticeHead: { color: colors.text, fontSize: 13, fontWeight: "600" },
  noticeChev: { color: colors.muted, fontWeight: "400" },
  noticeToggle: { minHeight: 32, justifyContent: "center" },
  noticeStart: { color: colors.muted, fontSize: 13, fontWeight: "400" },
  noticeRows: { gap: 8 },
  noticePictures: { alignSelf: "flex-start" },
  noticeRow: { flexDirection: "row", alignItems: "flex-start", gap: 6 },
  noticeLead: { width: 8, color: colors.muted },
  // ✕ is narrower than ✓: the words after both begin at one edge.
  noticeMark: { minWidth: 13 },
  noticeParts: { flex: 1, flexDirection: "row", flexWrap: "wrap", columnGap: 6 },
  noticeWords: { color: colors.text, fontSize: 13, lineHeight: 18 },
  noticeDim: { color: colors.muted, fontFamily: "Menlo", fontSize: 11 },
  noticeId: { color: colors.accent, fontFamily: "Menlo", fontSize: 11 },
  callLine: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 26 },
  callMark: { color: colors.muted, fontSize: 15, width: 20, textAlign: "center" },
  callText: { flex: 1, color: colors.muted, fontSize: 14 },
  callName: { color: colors.text, fontWeight: "600" },
  callView: {
    marginLeft: 28,
    marginTop: 4,
    marginBottom: 6,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: "hidden",
    backgroundColor: colors.background,
  },
  callWait: { paddingVertical: 10 },
  callCode: { color: colors.text, fontFamily: "Menlo", fontSize: 12, lineHeight: 17 },
  // A step group as the web's `tv-card tv-group` (tool-render.css): a 1 px frame in the theme's border, 6 pt corners,
  // a monospace head 5 × 10 pt with a 7 pt status dot, the count in small semibold, the title, a chevron.
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 6,
    overflow: "hidden",
  },
  cardFailed: { borderColor: colors.danger },
  cardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 30,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  cardPressed: { backgroundColor: colors.surface },
  cardSpin: { width: 9, height: 9, transform: [{ scale: 0.6 }] },
  cardDot: { width: 7, height: 7, borderRadius: 3.5 },
  cardName: {
    color: colors.muted,
    fontFamily: "Menlo",
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.2,
  },
  cardSum: { flex: 1, color: colors.muted, fontFamily: "Menlo", fontSize: 11.5 },
  cardChev: { color: colors.muted, fontSize: 14, marginLeft: 2 },
  cardBody: {
    gap: 6,
    paddingHorizontal: 10,
    paddingTop: 8,
    paddingBottom: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  lead: { color: colors.muted, fontSize: 14, paddingLeft: 28 },
  muted: { color: colors.muted, fontSize: 14 },
  thinking: { color: colors.muted, fontSize: 14, lineHeight: 20, marginTop: 4 },
  thinkHead: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 24 },
  thinkWord: { color: colors.muted, fontSize: 14, fontStyle: "italic" },
  failed: { color: colors.danger },
  divider: { color: colors.muted, fontSize: 13, textAlign: "center", paddingVertical: 4 },
  noticeBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  noticeText: { flex: 1, color: colors.text, fontSize: 14, lineHeight: 19 },
  noticeOutput: { fontFamily: "Menlo", fontSize: 12, lineHeight: 17, color: colors.muted },
  noticeWarning: { color: colors.warning },
  noticeLinks: { alignSelf: "center", gap: 6 },
  noticeOpen: {
    alignSelf: "center",
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 6,
    backgroundColor: colors.background,
  },
  noticeOpenText: { color: colors.accent, fontSize: 13, fontWeight: "600" },
  dimmed: { opacity: 0.5 },
  shell: { backgroundColor: colors.surface, borderRadius: 8, padding: 10, gap: 6 },
  mono: { color: colors.text, fontFamily: "Menlo", fontSize: 13 },
  prompt: { color: colors.muted },
  shellHead: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  shellInput: { flex: 1 },
  shellOut: { maxHeight: 288 },
  shellTag: { color: colors.muted, fontSize: 12, paddingTop: 1 },
  shellFoot: { flexDirection: "row", alignItems: "center", gap: 10 },
  shellEnd: { flex: 1, color: colors.muted, fontSize: 12 },
  shellStop: { color: colors.accent, fontSize: 13, fontWeight: "600" },
});
