import { Download } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useLate } from "../../late";

/** How long the server may take over a file before the panel says what it waits for: what is kept is there sooner. */
const SAID_AFTER_MS = 300;

/** What the panel waits for, once that takes a while. */
export function SaidLate({ children }: { readonly children: ReactNode }): ReactNode {
  return useLate(SAID_AFTER_MS) ? (
    <p role="status" className="p-3 text-sm text-t3">
      {children}
    </p>
  ) : null;
}

/** Why a file cannot be shown here, with Download beside it; `children` are other ways to it. */
export function NotShown({
  why,
  onDownload,
  children,
}: {
  readonly why: string;
  readonly onDownload: () => void;
  readonly children?: ReactNode;
}): ReactNode {
  return (
    <div role="alert" className="flex flex-col gap-2 p-3">
      <p className="text-sm text-t2">{why}</p>
      <div className="flex gap-2">
        {children}
        <Button
          variant={children === undefined ? "secondary" : "ghost"}
          className="max-sm:h-11"
          onClick={onDownload}
        >
          <Download /> Download
        </Button>
      </div>
    </div>
  );
}
