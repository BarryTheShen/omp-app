import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/source-serif-4";
import "katex/dist/katex.min.css";
import "./styles/index.css";
import { TooltipProvider } from "@/components/ui/tooltip";
import { App } from "./App";
import { Boundary } from "./Boundary";
import { writeClipboard } from "./clipboard";
import { lastSeenVersion } from "./lastSeen";
import { embed, showReference } from "./lite/embed";
import { applyHostLook, BROWSER_CHECKS, hostLook } from "./lite/hostLook";
import { ImageOpening } from "./lite/ImageDialog";
import { isLiteView, liteThemeMode } from "./lite/lite";
import { listenForPageChanges } from "./pageChanged";
import { installPageErrorReporting } from "./pageErrors";
import { registerWorker } from "./push/push";
import { reviewSetupProposal } from "./setup/open";
import { ignoreStrayDrops } from "./strayDrops";
import { liteTheme, startLiteTheme, startTheme } from "./theme/theme";
import {
  CodeCopyContext,
  FigureContext,
  ReferenceContext,
  SetupProposalContext,
} from "./vendor/collab-web/components/transcript/Markdown";
import { followVisualViewport } from "./viewport";
import { FIGURE_DRAWING } from "./visuals/drawing";

// From here on the page's errors go to the app's debug log; those before the connection wait for it (`App`).
installPageErrorReporting();
// This file's name holds a hash of what is in it: another one for each build.
lastSeenVersion(import.meta.url);
// The service worker's word that the server serves a newer page than the one it answered this load with.
listenForPageChanges();
registerWorker();

if (isLiteView()) {
  startLiteTheme(liteThemeMode());
  // The framing app's own colours, font and text size, over the theme (#2844); under a theme chosen in the lite view,
  // its font and size only.
  applyHostLook(hostLook(window.location.search, BROWSER_CHECKS), undefined, liteTheme() === null);
  // The page that frames it talks to it from the first moment (`lite/embed.ts`): its hello may bring the panel's key.
  embed?.start();
} else startTheme();
followVisualViewport();
ignoreStrayDrops();
const root = document.getElementById("root");
if (root === null) throw new Error("The page has no #root element.");
// The app's first picture takes the place of index.html's "Loading the app…", in the same frame.
new MutationObserver((_, watch) => {
  document.getElementById("boot")?.remove();
  watch.disconnect();
}).observe(root, { childList: true });
createRoot(root).render(
  <StrictMode>
    <TooltipProvider delay={500}>
      {/* A code block's Copy goes through the panel's host where the browser's clipboard refuses the page (VS Code). */}
      <CodeCopyContext value={writeClipboard}>
        {/* The setup's proposal block in a chat opens its review (`setup/proposal.ts`). */}
        <SetupProposalContext value={reviewSetupProposal}>
          {/* A reply's reference to a place (a SiYuan block) is shown by the panel's host app, else opened as a link. */}
          <ReferenceContext value={showReference}>
            {/* A reply's figures (diagrams, cards, charts under tables) are drawn by the app's `visuals`. */}
            <FigureContext value={FIGURE_DRAWING}>
              <Boundary whole>
                <ImageOpening>
                  <App />
                </ImageOpening>
              </Boundary>
            </FigureContext>
          </ReferenceContext>
        </SetupProposalContext>
      </CodeCopyContext>
    </TooltipProvider>
  </StrictMode>,
);
