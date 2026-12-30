import { cn } from "cn";
import { ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PERSISTENT } from "../standing/persistentChats";
import type { ChatController } from "./controller";
import { OMP_ID, RUNS_ON, useNewChatsOn } from "./newChatsOn";
import { WorkingRowSpace } from "./WorkingRow";

const KINDS = [
  { value: "chat", label: PERSISTENT.chat },
  { value: "agent", label: PERSISTENT.agent },
] as const;

/**
 * What a new chat begins as, right above its message box: a chat, or a persistent agent, which it becomes with its first
 * message (`kind`); and the program it runs on (`program`). Gone once something was said in it: from then on its row's
 * menu moves it, and its program stays. On a computer it takes the working line's room and reaches over the empty chat's
 * foot, so that nothing moves as that message goes.
 */
export function NewChatChoices({
  controller,
  phone,
  kind,
  program,
}: {
  readonly controller: ChatController;
  readonly phone: boolean;
  readonly kind: boolean;
  readonly program: boolean;
}): ReactNode {
  const [persistent, setPersistent] = useState(controller.beginsPersistent);
  const choices = (
    <div className={cn("flex items-center gap-2.5 pb-2", !phone && "absolute inset-x-0 bottom-0")}>
      {kind && (
        <ToggleGroup
          data-tour="new-chat-kind"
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
      )}
      {program && <RunsOnMenu controller={controller} />}
      {/* (Beside both choices a phone has no room for a word of it.) */}
      {persistent && !(phone && program) && (
        <p className="min-w-0 flex-1 truncate text-xs text-t3">{PERSISTENT.means}</p>
      )}
    </div>
  );
  if (phone) return choices;
  return (
    <div className="relative">
      <WorkingRowSpace />
      {choices}
    </div>
  );
}

/** The program a new chat runs on, of those the server has, by their names. */
function RunsOnMenu({ controller }: { readonly controller: ChatController }): ReactNode {
  const { programs } = useNewChatsOn(controller.client);
  const { harness = OMP_ID } = controller;
  const name = programs.find(({ id }) => id === harness)?.name ?? harness;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-w-0 shrink text-xs text-t3 hover:text-t1 max-sm:h-11 tablet:h-11"
            data-tour="runs-on"
            aria-label={`${RUNS_ON}: ${name}`}
          />
        }
      >
        <span className="truncate">
          {RUNS_ON} <span className="text-t1">{name}</span>
        </span>
        <ChevronDown />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-auto min-w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{RUNS_ON}</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={harness}
            onValueChange={(picked: unknown) => {
              if (typeof picked === "string" && picked !== harness) controller.runOn(picked);
            }}
          >
            {programs.map((each) => (
              <DropdownMenuRadioItem key={each.id} value={each.id} closeOnClick>
                {each.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
