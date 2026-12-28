import type { HostDialogRequest } from "@omp-app/contracts/chat-host";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { ChatController } from "./controller";
import { HostRequests } from "./HostRequests";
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
