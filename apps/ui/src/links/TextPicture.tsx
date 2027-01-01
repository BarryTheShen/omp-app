import type { PictureSize } from "@omp-app/contracts";
import { type CSSProperties, memo, type ReactNode, useEffect, useState } from "react";
import { useSeen } from "../dashboard/useSeen";
import { holdPlace } from "../holdPlace";
import { useWaitProbe } from "../perf/waits";
import type { TextPicture as PictureText } from "../vendor/collab-web/components/transcript/pictureText";
import { type NamedFile, useFileLink, useNamedFile } from "./LinkEngine";
import { askSize, sizeTold } from "./pictureSizes";
import { pictureKept, pictureNow, pictureReady, sizeOf } from "./textPictures";

/** The most of the window's height a picture takes among the text; the room held for one whose size is not known. */
const [TALLEST, ROOM] = [400, 200];

/** A picture's box: the text's width, never larger than the picture itself, never taller than `TALLEST`. */
const boxOf = (size: PictureSize | null): CSSProperties =>
  size === null
    ? { width: "min(100%, 24rem)", height: ROOM }
    : {
        width: `min(100%, ${Math.round(Math.min(size.width, (TALLEST * size.width) / size.height))}px)`,
        aspectRatio: `${size.width} / ${size.height}`,
      };

/**
 * A picture of the chat's folder on a line of its own (`cutPictures`): it shows in the text, and a click opens its file.
 * One that cannot be shown (not in the folder, too large, no picture) is a link to it, whose click says more.
 */
export const TextPicture = memo(function TextPicture({ href, alt }: PictureText): ReactNode {
  const file = useNamedFile(href);
  return file === null ? (
    <PictureLink href={href} alt={alt} />
  ) : (
    <FolderPicture key={`${file.folder}\0${file.path}`} file={file} href={href} alt={alt} />
  );
});

function FolderPicture({
  file: { client, folder, path },
  href,
  alt,
}: PictureText & { readonly file: NamedFile }): ReactNode {
  const follow = useFileLink();
  // Loaded a screen ahead of the view, not with a long text's opening.
  const [place, near] = useSeen<HTMLDivElement>("100%");
  const [src, setSrc] = useState(() => pictureReady(folder, path));
  const [size, setSize] = useState(() => sizeOf(folder, path) ?? sizeTold(client, folder, path));
  const [failed, setFailed] = useState(false);
  useWaitProbe(client, "text: a picture", near && src === null && !failed);
  // Its room, as the text is drawn: it may come much later, while one reads under it.
  useEffect(() => {
    if (size !== null) return;
    let alive = true;
    void askSize(client, folder, path).then((told) => {
      if (alive && told !== null) holdPlace(place.current, () => setSize(told));
    });
    return () => {
      alive = false;
    };
  }, [size, client, folder, path, place]);
  useEffect(() => {
    if (!near) return;
    let alive = true;
    const show = (picture: string): void => {
      if (!alive) return;
      holdPlace(place.current, () => {
        setSrc(picture);
        setSize(sizeOf(folder, path));
      });
    };
    void (async () => {
      // As it was shown last; one of those stays when the folder cannot be asked.
      const kept = await pictureKept(folder, path);
      if (kept !== null) show(kept);
      await pictureNow(client, folder, path).then(show, () => {
        if (alive && kept === null) holdPlace(place.current, () => setFailed(true));
      });
    })();
    return () => {
      alive = false;
    };
  }, [near, client, folder, path, place]);
  const name = alt === "" ? (path.split("/").at(-1) ?? path) : alt;
  return (
    <div ref={place}>
      {failed ? (
        <PictureLink href={href} alt={alt} />
      ) : (
        <button
          type="button"
          className="tr-picture"
          style={boxOf(size)}
          aria-busy={src === null}
          title={`Open ${path} here`}
          onClick={() => follow(href)}
        >
          {src === null ? <span>{name}</span> : <img src={src} alt={name} draggable={false} />}
        </button>
      )}
    </div>
  );
}

/** The link a picture is where it is not shown, as inside a sentence (`Markdown.tsx`). */
function PictureLink({ href, alt }: PictureText): ReactNode {
  const follow = useFileLink();
  return (
    <div className="tr-md">
      <p>
        <a
          href={href}
          title={`Open ${href} here`}
          onClick={(event) => {
            event.preventDefault();
            follow(href);
          }}
        >
          {alt === "" ? "Image" : `Image: ${alt}`}
        </a>
      </p>
    </div>
  );
}
