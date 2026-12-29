import type { AppClient } from "@omp-app/client";
import type { FolderPath } from "@omp-app/contracts";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  programSignInWords,
  type SignInProgram,
  signInAnchor,
  useSignInChat,
  useSignInPrograms,
} from "./programSignIn";
import { Providers } from "./SignIn";

/** Settings → Providers: a sign-in for each program beside omp that has one; nothing on a server with omp alone. */
export function ProgramSignIns({
  client,
  folder,
}: {
  readonly client: AppClient;
  readonly folder: FolderPath;
}): ReactNode {
  return useSignInPrograms(client).map((program) => (
    <ProgramSignIn key={program.id} client={client} folder={folder} program={program} />
  ));
}

function ProgramSignIn({
  client,
  folder,
  program,
}: {
  readonly client: AppClient;
  readonly folder: FolderPath;
  readonly program: SignInProgram;
}): ReactNode {
  const { chat, state } = useSignInChat(client, program.id, folder);
  const { title, words } = programSignInWords(program.name);
  return (
    <section id={signInAnchor(program.id)} aria-label={title} className="mt-6 scroll-mt-4">
      <h3 className="text-xs font-medium text-t3">{title}</h3>
      <p className="mt-1 text-xs text-pretty text-t3">{words}</p>
      {state.kind === "failed" ? (
        <div className="mt-2 flex flex-col items-start gap-2">
          <p role="alert" className="text-sm text-pretty text-bad-ink">
            {program.name} did not start: {state.problem}
          </p>
          <Button size="sm" variant="outline" onClick={() => chat?.retry()}>
            Try again
          </Button>
        </div>
      ) : (
        chat !== null && <Providers controller={chat} program={program} />
      )}
    </section>
  );
}
