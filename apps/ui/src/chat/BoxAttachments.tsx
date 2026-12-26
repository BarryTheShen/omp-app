import { FileText, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useMessageFiles } from "../links/LinkEngine";
import { Opening } from "./AttachedFiles";
import type { BoxFiles } from "./useBoxFiles";

/**
 * The pictures and files in a message box, each a chip with how far its upload is and a way to take it out. A press on a
 * file that is up opens it in the app's viewer.
 */
export function BoxAttachments({ box }: { readonly box: BoxFiles }): ReactNode {
  const { open, opening } = useMessageFiles(box.folder);
  if (box.pictures.length === 0 && box.files.length === 0) return null;
  return (
    // A phone keeps them on one row that scrolls sideways: the box stays low.
    <ul
      aria-label="Attachments"
      className="flex flex-wrap gap-2 px-3 pt-3 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:px-2 max-sm:pt-2 max-sm:[scrollbar-width:none] max-sm:[&::-webkit-scrollbar]:hidden"
    >
      {box.pictures.map((picture, place) => (
        <li key={picture.id} title={picture.name} className={CHIP}>
          <img
            src={`data:${picture.image.mimeType};base64,${picture.image.data}`}
            alt=""
            className="size-7 rounded-sm object-cover"
          />
          <span className="max-w-40 truncate text-xs text-t2">Image {place + 1}</span>
          <TakeOut what={`Image ${place + 1}`} onPress={() => box.removePicture(place)} />
        </li>
      ))}
      {box.files.map((file) => {
        const again = file.failed === undefined ? null : box.again(file);
        return (
          <li key={file.id} className={CHIP}>
            <button
              type="button"
              aria-label={`Open ${file.name}`}
              title={file.name}
              disabled={open === undefined || file.progress !== null || file.failed !== undefined}
              className="flex items-center gap-1.5 rounded-sm text-t2 outline-none enabled:cursor-pointer enabled:hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring max-sm:h-11"
              onClick={() => open?.(file.name)}
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-sm bg-secondary">
                <FileText className="size-4" />
              </span>
              <span className="max-w-40 truncate text-xs">{file.name}</span>
            </button>
            {file.failed !== undefined ? (
              <>
                <span role="alert" title={file.failed} className="text-xs text-bad-ink">
                  Not uploaded
                </span>
                {again !== null && (
                  <Button type="button" variant="ghost" size="xs" onClick={again}>
                    Try again
                  </Button>
                )}
              </>
            ) : (
              <span className="text-xs text-t3 tabular-nums">
                {file.progress !== null ? (
                  `${Math.floor(file.progress * 100)}%`
                ) : opening === file.name ? (
                  <Opening>{file.size}</Opening>
                ) : (
                  file.size
                )}
              </span>
            )}
            <TakeOut what={file.name} onPress={() => box.removeFile(file)} />
          </li>
        );
      })}
    </ul>
  );
}

const CHIP =
  "flex shrink-0 items-center gap-1.5 rounded-md border border-l2 bg-raise p-1 max-sm:py-0";

function TakeOut({
  what,
  onPress,
}: {
  readonly what: string;
  readonly onPress: () => void;
}): ReactNode {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      className="text-t3 hover:text-t1"
      aria-label={`Remove ${what}`}
      onClick={onPress}
    >
      <X />
    </Button>
  );
}
