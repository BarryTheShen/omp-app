/** omp's saved secrets: its file, and the placeholders it mints for them. */
export {
  getSecretPlaceholderKey,
  loadSecrets,
  SecretObfuscator,
} from "@oh-my-pi/pi-coding-agent/secrets/index";
export { sanitizeSecretFriendlyName } from "@oh-my-pi/pi-coding-agent/secrets/placeholder";
