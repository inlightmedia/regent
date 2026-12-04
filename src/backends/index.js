import { AgentSandboxBackend } from "./agent-sandbox.js";
import { GondolinBackend } from "./gondolin.js";

export function createBackend(config) {
  switch (config.backend) {
    case "agent-sandbox":
      return new AgentSandboxBackend(config);
    case "gondolin":
      return new GondolinBackend(config);
    default:
      throw new Error(
        `Unknown Regent backend "${config.backend}". Supported: "agent-sandbox" | "gondolin".`
      );
  }
}
