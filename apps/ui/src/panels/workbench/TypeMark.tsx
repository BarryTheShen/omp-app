import type { WorkThreadQuestionType } from "@omp-app/contracts";
import { ChevronDown } from "lucide-react";
import type { ReactNode } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { QUESTION_TYPES, typeName } from "./questionTypes";

/** What a question needs of the person, as a small pill beside it; its menu says that it needs something else. */
export function TypeMark({
  type,
  onPick,
}: {
  readonly type: WorkThreadQuestionType;
  readonly onPick: (type: WorkThreadQuestionType) => void;
}): ReactNode {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={`Needs of you: ${typeName(type)}`}
            title="What this needs of you"
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-l2 px-2 py-0.5 text-xs whitespace-nowrap text-t2 outline-none hover:bg-l2 hover:text-t1 focus-visible:ring-2 focus-visible:ring-ring max-sm:min-h-8 max-sm:px-2.5"
          />
        }
      >
        {typeName(type)}
        <ChevronDown aria-hidden className="size-3 text-t3" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuGroup>
          <DropdownMenuLabel>What this needs of you</DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={type}
            onValueChange={(next: unknown) => {
              const picked = QUESTION_TYPES.find((each) => each.type === next)?.type;
              if (picked !== undefined && picked !== type) onPick(picked);
            }}
          >
            {QUESTION_TYPES.map((each) => (
              <DropdownMenuRadioItem
                key={each.type}
                value={each.type}
                className="items-start max-sm:py-2"
              >
                <span className="flex min-w-0 flex-col">
                  <span>{each.name}</span>
                  <span className="text-xs text-t3">{each.says}</span>
                </span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
