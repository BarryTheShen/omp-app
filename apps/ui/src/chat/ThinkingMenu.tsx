import { Brain } from "lucide-react";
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
import { type LastSeen, lastSeen } from "../lastSeen";
import type { ChatController, ThinkingLevelName } from "./controller";
import { keptModelLine } from "./keptModelLine";

/** The levels a model offers, as this device saw them last; another program than omp may know others of the same one. */
const keptLevels = (
  harness: string | undefined,
  model: string | undefined,
): LastSeen<readonly ThinkingLevelName[]> =>
  lastSeen<readonly ThinkingLevelName[]>(
    `thinking.${harness === undefined ? "" : `${harness}:`}${model ?? ""}`,
    (stored) =>
      Array.isArray(stored) && stored.every((level) => typeof level === "string")
        ? (stored as ThinkingLevelName[])
        : undefined,
  );

/**
 * omp's thinking level for the chat's model (#2837): a menu of the levels omp offers for it, read each time it opens,
 * so one pick sets any of them instead of stepping through all. The key (Shift+Tab) still steps to the next one. On a
 * phone the menu comes up from the foot of the screen, as every menu does there.
 */
export function ThinkingMenu({
  controller,
  level,
  disabled,
  onError,
}: {
  readonly controller: ChatController;
  readonly level: string;
  readonly disabled: boolean;
  readonly onError: (failure: unknown) => void;
}): ReactNode {
  const [levels, setLevels] = useState<readonly ThinkingLevelName[] | null>(null);
  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (!open) return;
        // The levels this device saw last for the model at once; the answer takes their place. A chat that has not said
        // its model yet (just loaded) shows the one it had last, and these are that one's.
        const model =
          controller.store.getSnapshot().model ??
          keptModelLine(controller.threadId, controller.isNew, controller.harness)?.model;
        const kept = keptLevels(controller.harness, model?.id);
        setLevels(kept.get() ?? null);
        controller.thinkingLevels().then(
          (next) => {
            kept.set(next);
            setLevels(next);
          },
          (failure: unknown) => {
            setLevels((shown) => shown ?? []);
            onError(failure);
          },
        );
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            data-tour="thinking"
            type="button"
            variant="ghost"
            size="sm"
            className="gap-1.5 text-t2 hover:text-t1 tablet:h-11"
            aria-label={`Thinking: ${level}`}
            disabled={disabled}
          />
        }
      >
        <Brain />
        {/* Only the icon in a narrow message box (the row in `Composer`); the label above names the level. */}
        <span className="@max-[22rem]:sr-only">{level}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-auto min-w-44">
        <DropdownMenuGroup>
          <DropdownMenuLabel>Thinking</DropdownMenuLabel>
          {levels === null ? (
            <p className="px-1.5 py-1 text-sm text-t3">Loading the thinking levels…</p>
          ) : levels.length === 0 ? (
            <p className="px-1.5 py-1 text-sm text-t3">This model has no thinking levels.</p>
          ) : (
            <DropdownMenuRadioGroup
              value={level}
              onValueChange={(next: unknown) => {
                const picked = levels.find((name) => name === next);
                if (picked !== undefined && picked !== level)
                  void controller.setThinking(picked).catch(onError);
              }}
            >
              {levels.map((name) => (
                <DropdownMenuRadioItem key={name} value={name} closeOnClick>
                  {name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
