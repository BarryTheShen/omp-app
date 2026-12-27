/**
 * The end of a round of questions (`RoundEnd.tsx`, here and on the phone): two bursts of paper from the lower corners,
 * that rise, slow down in the air, and come down turning. Where each piece is at a time; on the phone Reanimated's UI
 * thread asks.
 */
export const PIECES = 90;
/** From the burst until the last piece is gone. */
export const CONFETTI_S = 3.4;
const FADES_FROM_S = 2.6;
/** How fast the air takes a piece's own speed, per second. */
const DRAG = 2.2;

/** Lengths are in points, times in seconds. */
export interface Piece {
  readonly x: number;
  readonly y: number;
  /** Where it lies with Reduce Motion: along the foot of the screen. */
  readonly lies: { readonly x: number; readonly y: number };
  readonly speedX: number;
  readonly speedY: number;
  /** How fast it falls in the end. */
  readonly falls: number;
  readonly delay: number;
  readonly turned: number;
  readonly turns: number;
  readonly flips: number;
  readonly width: number;
  readonly height: number;
  readonly color: string;
}

export function confetti(
  screen: { readonly width: number; readonly height: number },
  colors: readonly string[],
  random: () => number = Math.random,
): readonly Piece[] {
  const between = (least: number, most: number) => least + (most - least) * random();
  return Array.from({ length: PIECES }, (_, at) => {
    const right = at % 2 === 1;
    const reach = between(0.04, 0.96) * screen.width;
    const size = between(7, 11);
    return {
      x: right ? screen.width : 0,
      y: screen.height,
      lies: {
        x: right ? screen.width - reach : reach,
        y: screen.height * (1 - 0.3 * random() ** 2) - 2 * size,
      },
      speedX: (right ? -reach : reach) * DRAG,
      speedY: -between(1.4, 2.6) * screen.height,
      falls: between(0.22, 0.38) * screen.height,
      delay: between(0, 0.18),
      turned: between(0, 360),
      turns: between(-300, 300),
      flips: between(3, 9),
      width: size,
      height: size * between(0.5, 1.7),
      color: colors[at % colors.length] as string,
    };
  });
}

/** Where a piece is `time` seconds after the burst. */
export function pieceAt(
  piece: Piece,
  time: number,
): {
  readonly x: number;
  readonly y: number;
  readonly turn: number;
  /** Its height as it turns over, of its own. */
  readonly flip: number;
  readonly opacity: number;
} {
  "worklet";
  const t = Math.max(time - piece.delay, 0);
  const spent = (1 - Math.exp(-DRAG * t)) / DRAG;
  return {
    x: piece.x + piece.speedX * spent + Math.sin(t * 2 + piece.turned) * 10 * Math.min(t, 1),
    y: piece.y + piece.falls * t + (piece.speedY - piece.falls) * spent,
    turn: piece.turned + piece.turns * t,
    flip: Math.cos(piece.flips * t),
    opacity:
      t === 0
        ? 0
        : 1 - Math.min(Math.max((time - FADES_FROM_S) / (CONFETTI_S - FADES_FROM_S), 0), 1),
  };
}
