/**
 * The web app's styles (`ui/src/styles/looks.css`, `theme/style.ts`) for the phone's transcript: what each changes in
 * a step card, the person's turn and the agent's prose, in the theme's colours. Tern is the app's own look (no
 * overrides); a style the phone does not know is drawn as Tern.
 */
import type { TextStyle, ViewStyle } from "react-native";
import { colors, webLook } from "./theme";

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
  },
};

export function styleLook(style: string): StyleLook {
  return LOOKS[style] ?? (LOOKS.tern as StyleLook);
}

/** How round a style's corners are: a chip's, a control's and a card's (`--r-chip`, `--r-ctl`, `--r-card` on the web). */
export const CORNERS = {
  tern: [6, 8, 12],
  paper: [8, 10, 14],
  console: [4, 5, 6],
  blocks: [2, 3, 3],
  glass: [999, 14, 18],
  roomy: [10, 12, 14],
} as const satisfies Readonly<Record<string, readonly [number, number, number]>>;

const webLooks = new Map<string, Readonly<Record<string, string>>>();

/**
 * What a web view in a chat (a figure, an opened step) draws with: the theme's colours, the phone's faces and the
 * style's corners. Without the faces its code stood in the words' own; without the corners its frames had none.
 */
export function webLookOf(style: string): Readonly<Record<string, string>> {
  const kept = webLooks.get(style);
  if (kept !== undefined) return kept;
  const [chip, control, card] = CORNERS[style as keyof typeof CORNERS] ?? CORNERS.tern;
  const look = {
    ...webLook(),
    "--sans": "-apple-system, system-ui, sans-serif",
    "--font-ui": "-apple-system, system-ui, sans-serif",
    "--mono": "ui-monospace, Menlo, monospace",
    "--font-mono": "ui-monospace, Menlo, monospace",
    "--r-chip": `${chip}px`,
    "--r-ctl": `${control}px`,
    "--r-card": `${card}px`,
    "--radius-sm": `${chip}px`,
    "--radius": `${control}px`,
    "--radius-lg": `${card}px`,
  };
  webLooks.set(style, look);
  return look;
}
