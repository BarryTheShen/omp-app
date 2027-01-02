import type { AppClient } from "@omp-app/client";
import { type SignInLink, signInWord } from "@omp-app/contracts/chat-host";
import { Check, ChevronRight, Copy, ExternalLink, LogIn } from "lucide-react";
import { type ReactNode, Suspense, useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { writeClipboard } from "../clipboard";
import { loadable } from "../loadable";
import { SIGN_IN_HERE, useServerBrowser } from "./signInHere";
import { COPY_BACK_STEPS, endsOnServer, OWN_COMPUTER, signInHref } from "./signInHref";

const { Component: SignInHere } = loadable("sign-in-here", () =>
  import("../panels/browser/SignInHere").then((module) => module.SignInHere),
);

/**
 * A sign-in's page (#2784), wherever its question is answered, the chat or Settings. One that ends on the server's own
 * computer (`endsOnServer`) opens there first, in the app's own browser, live in the app (`SignInHere`): nothing is
 * copied back. The other way, or the only one where the server has no such browser: opened in a browser tab, or copied,
 * to be opened in any browser, on any device, with what to bring back from it and `children`, the box it goes in.
 */
export function SignInPage({
  link,
  instructions,
  client,
  onCancel,
  children,
}: {
  readonly link: SignInLink;
  readonly instructions?: string | undefined;
  readonly client: AppClient;
  /** Cancel beside Sign in here, where nothing else on the card cancels it (`children` has its own). */
  readonly onCancel?: (() => void) | undefined;
  readonly children?: ReactNode;
}): ReactNode {
  const bringsBack = endsOnServer(link.url) && !OWN_COMPUTER.has(window.location.hostname);
  const here = useServerBrowser(client, bringsBack) !== false && bringsBack;
  const [live, setLive] = useState(false);
  const [other, setOther] = useState(false);
  const onThisDevice = (
    <OnThisDevice link={link} instructions={instructions} bringsBack={bringsBack}>
      {children}
    </OnThisDevice>
  );
  if (!here) return onThisDevice;
  return (
    <div className="flex flex-col items-start gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => setLive(true)}>
          <LogIn />
          {SIGN_IN_HERE.button}
        </Button>
        {onCancel !== undefined && !other && (
          <Button type="button" size="sm" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
      <p className="text-sm text-pretty text-t2">{SIGN_IN_HERE.words}</p>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-expanded={other}
        className="-ml-2 text-t2"
        onClick={() => setOther(!other)}
      >
        <ChevronRight
          className={`transition-transform motion-reduce:transition-none ${other ? "rotate-90" : ""}`}
        />
        {SIGN_IN_HERE.other}
      </Button>
      {other && <div className="w-full">{onThisDevice}</div>}
      {live && (
        <Suspense>
          <SignInHere
            client={client}
            url={link.url}
            name={signInWord(link.name)}
            onClose={() => setLive(false)}
          />
        </Suspense>
      )}
    </div>
  );
}

function OnThisDevice({
  link,
  instructions,
  bringsBack,
  children,
}: {
  readonly link: SignInLink;
  readonly instructions: string | undefined;
  readonly bringsBack: boolean;
  readonly children: ReactNode;
}): ReactNode {
  const [copied, setCopied] = useState<"copied" | "failed" | null>(null);
  const href = signInHref(link.url);
  useEffect(() => {
    if (copied !== "copied") return;
    const timer = setTimeout(() => setCopied(null), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="flex flex-col gap-2">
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
            {link.name}'s sign-in address cannot be opened because it is not a web page: {link.url}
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
      {children}
    </div>
  );
}
