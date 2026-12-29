/** What pi's program is, as the server knows it without reading any of pi's code. */
import type { ChatHostMethod } from "@omp-app/contracts/chat-host";
import { PROGRAM_METHODS } from "../../chat-program/commands";

export const PI = {
  harness: "pi",
  version: "1.12.0",
  features: ["todos", "secrets", "limits"],
};

/** Started with this word instead of a chat's folder, it prints how full the person's plans are, and ends (`limits.ts`). */
export const LIMITS = "limits";

/** What it answers. */
export const PI_METHODS = [
  ...PROGRAM_METHODS,
  "set_model",
  "get_model_menu",
  "set_thinking_level",
  "get_available_thinking_levels",
  "compact",
  "summarise_when_quiet",
  "btw",
  "btw_cancel",
  "get_btw_history",
  "bash",
  "abort_bash",
  "get_login_providers",
  "login",
  "cancel_sign_in",
  "mcp_reauth",
  "get_provider_accounts",
  "logout_account",
  "set_thread_tools",
  "set_host_tools",
  "get_jobs",
  "inspect_job",
  "cancel_job",
  "get_subagents",
  "set_subagent_subscription",
  "get_subagent_messages",
  "cancel_subagent",
  "steer_subagent",
  "wake_subagent",
] as const satisfies readonly ChatHostMethod[];
