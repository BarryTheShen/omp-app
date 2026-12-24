import type { SignInLink } from "@omp-app/contracts/chat-host";
import { Check, Copy, ExternalLink } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { writeClipboard } from "../clipboard";
import { COPY_BACK_STEPS, endsOnServer, OWN_COMPUTER, signInHref } from "./signInHref";

/**
 * A sign-in's page (#2784): opened in a browser tab, or copied, to be opened in any browser, on any device; wherever the
 * sign-in's question is answered, the chat or Settings. A copy that the browser refuses shows the address to copy by hand.
 * One that ends on the server's own computer (`endsOnServer`) says, on any other device, what to bring back from it.
 */
export function SignInPage({
  link,
  instructions,
}: {
  readonly link: SignInLink;
  readonly instructions?: string | undefined;
}): ReactNode {
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const href = signInHref(link.url);
  useEffect(() => {
    if (copied !== "copied") return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const bringsBack = endsOnServer(link.url) && !OWN_COMPUTER.has(window.location.hostname);
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-sm font-medium text-t1">Sign in to {link.name}</p>
      {bringsBack ? (
        <ol className="list-decimal pl-5 text-sm text-t2">
          {COPY_BACK_STEPS.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : (
        instructions !== undefined && <p className="text-sm text-t2">{instructions}</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {href !== null ? (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className={buttonVariants({ size: "sm" })}
          >
            <ExternalLink />
            Open the sign-in page
          </a>
        ) : (
          <span className="text-sm text-t2">
            {link.name}'s sign-in address is not a web page the app opens: {link.url}
          </span>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            writeClipboard(link.url).then(
              () => setCopied("copied"),
              () => setCopied("failed"),
            );
          }}
        >
          {copied === "copied" ? <Check /> : <Copy />}
          {copied === "copied" ? "Copied" : "Copy link"}
        </Button>
      </div>
      {copied === "failed" && (
        <input
          readOnly
          aria-label="The sign-in page's address"
          value={link.url}
          onFocus={(event) => event.currentTarget.select()}
          className="w-full rounded-md border border-l3 bg-transparent px-2 py-1 font-mono text-xs text-t1"
        />
      )}
    </div>
  );
}
