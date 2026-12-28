import type { AppClient } from "@omp-app/client";
import type { HostDialogRequest, OmpQuestionRequest } from "@omp-app/contracts/chat-host";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { ChatController } from "./controller";
import { HostRequests, OmpQuestionCard } from "./HostRequests";
import { halfAnswers } from "./keptAnswers";

it("shows the text half written for omp again once its chat is opened anew", () => {
  const params = { title: "Describe the change", prefill: "Fixes " };
  const request = { id: "7", method: "ui.editor", params } as unknown as HostDialogRequest;
  const controller = { threadId: "t1", client: {} } as unknown as ChatController;
  const card = () =>
    renderToStaticMarkup(<HostRequests controller={controller} requests={[request]} />);
  expect(card()).toContain("Fixes </textarea>");
  const asked = JSON.stringify(params);
  halfAnswers.keep({ chat: "t1", id: "7", asked }, "Fixes the list", undefined);
  expect(card()).toContain("Fixes the list</textarea>");
});

it("shows a form half filled in again after another question of the round", () => {
  const params = {
    sections: [{ title: [], blocks: [{ kind: "field", index: 0 }] }],
    fields: [
      {
        kind: "text",
        question: "Where to?",
        type: "textarea",
        multiline: true,
        label: [{ text: "Where to?" }],
        value: "",
        placeholder: "",
        required: false,
        rows: 3,
      },
    ],
  };
  const request = { id: "8", method: "ui.form", params } as unknown as OmpQuestionRequest;
  const given = { values: [{ text: "To the lake" }], verdicts: [] };
  halfAnswers.keep({ chat: "t2", id: "8", asked: JSON.stringify(params) }, given, undefined);
  const card = renderToStaticMarkup(
    <OmpQuestionCard
      client={{} as AppClient}
      chat="t2"
      request={request}
      answerWith={async () => undefined}
    />,
  );
  expect(card).toContain("To the lake");
});
