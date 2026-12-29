/** omp's saved secrets: its file, and the placeholders it mints for them. */
import { getSecretPlaceholderKey } from "@oh-my-pi/pi-coding-agent/secrets/index";
import { getAgentDir } from "@oh-my-pi/pi-utils";

export {
  getSecretPlaceholderKey,
  loadSecrets,
  SecretObfuscator,
} from "@oh-my-pi/pi-coding-agent/secrets/index";
export { sanitizeSecretFriendlyName } from "@oh-my-pi/pi-coding-agent/secrets/placeholder";

/**
 * The key that omp mints placeholders with in the chats of this agent folder: it lies there, or for the folder that is omp's
 * by default where omp keeps such things.
 */
export const placeholderKeyOf = (agentDir: string): Promise<string> =>
  getSecretPlaceholderKey(agentDir === getAgentDir() ? undefined : agentDir);
