/**
 * A sheet that comes by itself, wherever the app is. iOS shows none that is asked for from under a page that covers all,
 * or from beside another sheet: it says nothing of it, and does not show it once that is gone either. A device that asked
 * to pair while questions stood one after another was seen nowhere until the app was started again (the simulator, Jan 1).
 */
import { useCallback, useEffect, useRef, useState } from "react";

/** A sheet that did not say by now that it is shown is asked for again. */
const AGAIN_MS = 1_500;

/** For a `Modal`: `tries` as its key, and `onShow`. It is another one each time, until one says that it is shown. */
export function useUntilShown(): { readonly tries: number; readonly onShow: () => void } {
  const [tries, setTries] = useState(0);
  const isShown = useRef(false);
  useEffect(() => {
    const timer = setInterval(() => {
      if (isShown.current) clearInterval(timer);
      else setTries((before) => before + 1);
    }, AGAIN_MS);
    return () => clearInterval(timer);
  }, []);
  const onShow = useCallback(() => {
    isShown.current = true;
  }, []);
  return { tries, onShow };
}
