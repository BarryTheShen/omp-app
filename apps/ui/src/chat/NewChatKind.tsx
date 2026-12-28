import { type ReactNode, useState } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PERSISTENT } from "../standing/persistentChats";
import type { ChatController } from "./controller";

const KINDS = [
  { value: "chat", label: PERSISTENT.chat },
  { value: "agent", label: PERSISTENT.agent },
] as const;

/**
 * What a new chat begins as, right above its message box: a chat, or a persistent agent, which it becomes with its first
 * message. Gone once something was said in it: from then on its row's menu moves it.
 */
export function NewChatKind({ controller }: { readonly controller: ChatController }): ReactNode {
  const [persistent, setPersistent] = useState(controller.beginsPersistent);
  return (
    <div className="px-4 max-sm:px-2">
      <div className="mx-auto flex max-w-[720px] items-center gap-2.5 pb-2">
        <ToggleGroup
          aria-label="What this new chat is"
          size="sm"
          spacing={0.5}
          className="rounded-lg border border-l2 p-0.5"
          value={[persistent ? "agent" : "chat"]}
          onValueChange={([picked]: string[]) => {
            if (picked === undefined) return;
            controller.beginsPersistent = picked === "agent";
            setPersistent(controller.beginsPersistent);
          }}
        >
          {KINDS.map(({ value, label }) => (
            <ToggleGroupItem
              key={value}
              value={value}
              className="h-6 px-2 text-t3 text-xs hover:text-t1 aria-pressed:bg-l2 aria-pressed:text-t1 max-sm:h-10 tablet:h-11"
            >
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {persistent && (
          <p className="min-w-0 flex-1 truncate text-xs text-t3">{PERSISTENT.means}</p>
        )}
      </div>
    </div>
  );
}
