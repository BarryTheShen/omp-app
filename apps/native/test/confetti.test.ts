import { expect, test } from "bun:test";
import { CONFETTI_S, confetti, PIECES, pieceAt } from "../../ui/src/panels/workbench/confetti";

const SCREENS = [
  { width: 375, height: 667 },
  { width: 430, height: 932 },
  { width: 1194, height: 834 },
];

test("the burst fills the screen without leaving it at the top, and is gone at the end", () => {
  for (const screen of SCREENS) {
    const pieces = confetti(screen, ["#fff"]);
    expect(pieces).toHaveLength(PIECES);
    const tops = pieces.map((piece) => {
      const path = Array.from({ length: 68 }, (_, at) => pieceAt(piece, at / 20));
      const top = Math.min(...path.map(({ y }) => y));
      expect(top).toBeGreaterThan(0);
      expect(top).toBeLessThan(screen.height * 0.65);
      for (const { x } of path) {
        expect(x).toBeGreaterThan(-20);
        expect(x).toBeLessThan(screen.width + 20);
      }
      expect(pieceAt(piece, CONFETTI_S).opacity).toBe(0);
      return top;
    });
    expect(Math.min(...tops)).toBeLessThan(screen.height * 0.3);
  }
});
