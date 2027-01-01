import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FailureRow } from "./FailureRow";

it("offers Retry and Switch model only where a chat runs that they act on", () => {
  const act = async () => undefined;
  const failed = { error: "400", latest: true, tries: 1, continuesAt: null, onDontContinue: act };
  const inChat = renderToStaticMarkup(
    <FailureRow {...failed} onRetry={act} onSwitchModel={() => undefined} />,
  );
  expect(inChat).toContain("Retry");
  expect(inChat).toContain("Switch model");
  const inLog = renderToStaticMarkup(
    <FailureRow {...failed} onRetry={undefined} onSwitchModel={undefined} />,
  );
  expect(inLog).toContain("Copy error");
  expect(inLog).not.toContain("Retry");
  expect(inLog).not.toContain("Switch model");
});
