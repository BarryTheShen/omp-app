/**
 * What the compiled program has to be told: pi finds these by paths no bundler follows, so from its source it has them and
 * compiled it has not (as pi's own does, `dist/bun/runtime-setup.js`).
 */
import { bedrockProviderModule } from "@earendil-works/pi-ai/bedrock-provider";
import { registerBunOAuthFlows } from "@earendil-works/pi-ai/bun-oauth";
import { setBedrockProviderModule } from "@earendil-works/pi-ai/compat";

registerBunOAuthFlows();
setBedrockProviderModule(bedrockProviderModule);
