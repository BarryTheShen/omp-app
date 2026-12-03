/**
 * The web app's styles (`ui/src/styles/looks.css`, `theme/style.ts`) for the phone's transcript: what each changes in
 * a step card, the person's turn and the agent's prose, in the theme's colours. Tern is the app's own look (no
 * overrides); a style the phone does not know is drawn as Tern.
 */
import type { TextStyle, ViewStyle } from "react-native";
import { colors } from "./theme";

export interface StyleLook {
  /** A step card (`.tv-card`) and its head (`.tv-head`). */
  readonly card: ViewStyle;
  readonly cardFailed: ViewStyle;
  readonly cardHead: ViewStyle;
  /** The person's turn (`.tr-row--user .tr-body`): its box, its words, and a mark before them. */
  readonly user: ViewStyle;
  readonly userText: TextStyle;
  /** Where the turn sits: at the right (a bubble) or across the column. */
  readonly userAtStart: boolean;
  readonly userMark: string | null;
  /** The agent's prose (`.tr-row--assistant .tr-md`). */
  readonly prose: TextStyle;
  /** The message box (`.composer-box`): its corners and shadow, and its words. */
  readonly box: ViewStyle;
  readonly boxText: TextStyle;
}

const SERIF = "Georgia";
const MONO = "Menlo";
/** The theme's accent with white words on it, as the web's `--accent-fill` turns. */
const accentTurn = (radius: number): ViewStyle => ({
  backgroundColor: colors.accent,
  borderRadius: radius,
  borderBottomRightRadius: 6,
  paddingHorizontal: 16,
  paddingVertical: 10,
});

const LOOKS: Readonly<Record<string, StyleLook>> = {
  tern: {
    card: {},
    cardFailed: {},
    cardHead: {},
    user: {},
    userText: {},
    userAtStart: false,
    userMark: null,
    prose: {},
    box: {},
    boxText: {},
  },
  // A serif reading column; your turn a quotation in the margin; tool calls quiet notes.
  paper: {
    card: { borderColor: "transparent", backgroundColor: colors.surface, borderRadius: 10 },
    cardFailed: { borderColor: colors.danger },
    cardHead: {},
    user: {
      backgroundColor: "transparent",
      borderLeftWidth: 3,
      borderLeftColor: colors.accent,
      borderRadius: 0,
      paddingVertical: 2,
      paddingLeft: 16,
      paddingRight: 0,
      maxWidth: "100%",
    },
    userText: { fontFamily: SERIF, fontStyle: "italic", fontSize: 17, color: colors.muted },
    userAtStart: true,
    userMark: null,
    prose: { fontFamily: SERIF, fontSize: 17.5, lineHeight: 29 },
    box: { borderRadius: 24, shadowOpacity: 0.08, shadowRadius: 18 },
    boxText: {},
  },
  // Dense and neutral: hairlines instead of cards; your turn a ruled line at the left.
  console: {
    card: {
      borderLeftWidth: 0,
      borderRightWidth: 0,
      borderRadius: 0,
      backgroundColor: "transparent",
    },
    cardFailed: { borderTopColor: colors.danger, borderBottomColor: colors.danger },
    cardHead: { paddingHorizontal: 0 },
    user: {
      backgroundColor: "transparent",
      borderLeftWidth: 2,
      borderLeftColor: colors.accent,
      borderRadius: 0,
      paddingVertical: 1,
      paddingLeft: 12,
      paddingRight: 0,
      maxWidth: "100%",
    },
    userText: { fontWeight: "600", color: colors.text },
    userAtStart: true,
    userMark: null,
    prose: { fontSize: 15, lineHeight: 22 },
    box: { borderRadius: 6, shadowOpacity: 0 },
    boxText: {},
  },
  // A terminal log: your prompt a prompt line, every tool call a typed block.
  blocks: {
    card: {
      borderRadius: 3,
      borderLeftWidth: 3,
      borderLeftColor: "#6fbf86",
      backgroundColor: colors.surface,
    },
    cardFailed: { borderLeftColor: colors.danger },
    cardHead: { paddingVertical: 7 },
    user: {
      // A well below the page, as the web's prompt line.
      backgroundColor: "rgba(0,0,0,0.3)",
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 3,
      paddingHorizontal: 14,
      paddingVertical: 10,
      maxWidth: "100%",
    },
    userText: { fontFamily: MONO, fontSize: 13 },
    userAtStart: true,
    userMark: "❯",
    prose: {},
    box: { borderRadius: 3 },
    boxText: { fontFamily: MONO, fontSize: 14 },
  },
  // Large radii, floating translucent panes; your turn a filled pill in the accent.
  glass: {
    card: { borderRadius: 16, backgroundColor: colors.surface },
    cardFailed: {},
    cardHead: {},
    user: accentTurn(22),
    userText: { color: "#fff" },
    userAtStart: false,
    userMark: null,
    prose: {},
    box: {
      borderRadius: 26,
      shadowOpacity: 0.3,
      shadowRadius: 24,
      shadowOffset: { width: 0, height: 16 },
    },
    boxText: {},
  },
  // iPhone text sizes; your turn a Messages bubble in the accent.
  roomy: {
    card: { borderRadius: 14 },
    cardFailed: {},
    cardHead: { minHeight: 44 },
    user: accentTurn(20),
    userText: { color: "#fff", fontSize: 17 },
    userAtStart: false,
    userMark: null,
    prose: { fontSize: 17, lineHeight: 25 },
    box: { borderRadius: 24 },
    boxText: {},
  },
};

export function styleLook(style: string): StyleLook {
  return LOOKS[style] ?? (LOOKS.tern as StyleLook);
}
