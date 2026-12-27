/** A browser that hides its canvas from fingerprinting (Firefox's `resistFingerprinting`) gives back noise for a picture. */
export function givesBackWhatIsDrawn(
  pen: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
): boolean {
  const drawn = [12, 120, 228];
  pen.fillStyle = `rgb(${drawn.join(",")})`;
  pen.fillRect(0, 0, 1, 1);
  const read = pen.getImageData(0, 0, 1, 1).data;
  pen.clearRect(0, 0, 1, 1);
  return drawn.every((colour, index) => Math.abs(colour - (read[index] ?? 0)) <= 4);
}
