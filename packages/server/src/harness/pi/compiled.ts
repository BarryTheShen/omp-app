/**
 * pi's chat inside the compiled program (`chat-host/main.ts`), which has to be told what pi finds from source by paths no
 * bundler follows (as pi's own compiled program is, `dist/bun/runtime-setup.js`).
 */
import "./environment";
import { bedrockProviderModule } from "@earendil-works/pi-ai/bedrock-provider";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { setBedrockProviderModule } from "@earendil-works/pi-ai/compat";

registerBunOAuthFlows();
setBedrockProviderModule(bedrockProviderModule);
void import("./main");
