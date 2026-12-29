import type { AppClient } from "@omp-app/client";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { ChatController } from "../chat/controller";
import { openAChat } from "./openAChat";

/**
 * Where the web search engines' keys are kept (#11), under Sign-in: omp has no sign-in for most of them (TinyFish,
 * Keenable, Brave, Jina, Firecrawl), so this opens the Models dialog at Web search, which has them.
 */
export function SearchKeys({
  client,
  controller,
  onClose,
}: {
  readonly client: AppClient;
  readonly controller: ChatController | null;
  readonly onClose: () => void;
}): ReactNode {
  return (
    <section aria-label="Web search keys" className="mt-6">
      <h3 className="text-xs font-medium text-t3">Web search keys</h3>
      <div className="mt-2 flex flex-col items-start gap-2 @lg:flex-row @lg:items-center @lg:gap-3">
        <p className="min-w-0 flex-1 text-sm text-t2">
          {controller === null
            ? openAChat(client, "set search engine keys: they are saved through a chat.")
            : "Keys for the web search engines (TinyFish, Keenable, Brave, Jina, Firecrawl and the others), a test search for each, and the order they are tried in."}
        </p>
        <Button
          variant="outline"
          size="sm"
          className="shrink-0 max-sm:min-h-11 tablet:min-h-11"
          disabled={controller === null}
          onClick={() => {
            if (controller === null) return;
            onClose();
            controller.modelHubToggle.show("web");
          }}
        >
          Search engines…
        </Button>
      </div>
    </section>
  );
}
