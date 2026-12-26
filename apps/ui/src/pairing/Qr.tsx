import type { ReactNode } from "react";
import { qrPath } from "./qr-path";

/** A QR code of `text`: black on white in both themes, as scanners read best. */
export function Qr({ text, label }: { readonly text: string; readonly label: string }): ReactNode {
  const { path, size } = qrPath(text);
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className="size-48 rounded-md bg-white p-1"
    >
      <path d={path} fill="#000" />
    </svg>
  );
}
