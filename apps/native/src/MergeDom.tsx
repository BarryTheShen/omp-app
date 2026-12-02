"use dom";

/**
 * Compare after a save met a changed file, by the web app's own merge view (`MergeCompare`, CodeMirror's): the disk's
 * version on the left, read-only, and yours on the right, where you merge; the right side is what Save merged writes.
 * An Expo DOM component in a web view of its own, in the theme's colours (`webLook`).
 */
import type { DOMProps } from "expo/dom";
import { useEffect, useRef } from "react";
import MergeCompare from "../../ui/src/panels/files/MergeCompare";
import "./mergeDom.css";

export default function MergeDom({
  disk,
  mine,
  path,
  look,
  onChange,
}: {
  disk: string;
  mine: string;
  path: string;
  /** CSS custom properties (`webLook`). */
  look: Readonly<Record<string, string>>;
  /** The right side's text as it is edited. A function can only be a top-level prop here. */
  onChange: (merged: string) => Promise<void>;
  dom?: DOMProps;
}) {
  const changed = useRef(onChange);
  changed.current = onChange;
  useEffect(() => {
    const root = document.documentElement;
    for (const [property, value] of Object.entries(look)) root.style.setProperty(property, value);
    // The merge view's text and labels read the web theme's names; the phone's own colours stand in when the theme
    // came without its web colours.
    root.style.setProperty("--t1", look["--t1"] ?? look["--fg"] ?? "");
    root.style.setProperty("--t3", look["--t3"] ?? look["--fg-muted"] ?? "");
  }, [look]);
  return (
    <div className="merge-dom">
      <MergeCompare
        disk={disk}
        mine={mine}
        path={path}
        onChange={(merged) => void changed.current(merged)}
      />
    </div>
  );
}
