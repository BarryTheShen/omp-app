import { type AppClient, picturesAhead } from "@omp-app/client";
import type { ChatHostImage } from "@omp-app/contracts/chat-host";
import { useEffect, useRef } from "react";

/** The pictures of a message box go up while the message is written, not with it (`PicturesAhead`). */
export function usePicturesAhead(client: AppClient, images: readonly ChatHostImage[]): void {
  const held = useRef<readonly ChatHostImage[]>([]);
  useEffect(() => {
    const ahead = picturesAhead(client);
    for (const image of images) ahead.start(image);
    for (const image of held.current)
      if (!images.some(({ data }) => data === image.data)) ahead.drop(image);
    held.current = images;
  }, [client, images]);
}
