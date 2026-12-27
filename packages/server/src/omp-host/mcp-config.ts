/** omp's own reading and writing of its MCP servers' files. */
export {
  addMCPServer,
  readMCPConfigFile,
  removeMCPServer,
  setMcpServerEnabled,
  updateMCPServer,
  validateServerName,
} from "@oh-my-pi/pi-coding-agent/mcp/config-writer";
export type { MCPConfigFile, MCPServerConfig } from "@oh-my-pi/pi-coding-agent/mcp/types";
