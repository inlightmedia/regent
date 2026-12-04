import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/**
 * Default Execution Backend: plugs into `inlightmedia/agent-sandbox`
 * (devvm shared outer micro-VM + nono Linux Landlock per-repo sandbox +
 * host-only Varlock & mcp-gateway).
 */
export class AgentSandboxBackend {
  constructor(config) {
    this.name = "agent-sandbox";
    this.config = config;
    this.workspaceDir = config.agentSandbox.workspaceDir;
    this.sandboxRepoPath = config.agentSandbox.repoPath;
  }

  resolveAgentRunPath() {
    const inWorkspace = path.join(this.workspaceDir, ".sandbox-bin", "agent-run");
    if (fs.existsSync(inWorkspace)) return inWorkspace;

    const inRepo = path.join(this.sandboxRepoPath, "bin", "agent-run");
    if (fs.existsSync(inRepo)) return inRepo;

    const legacySibling = path.resolve(this.sandboxRepoPath, "..", "sandbox", "bin", "agent-run");
    if (fs.existsSync(legacySibling)) return legacySibling;

    return inWorkspace;
  }

  buildSpawnPlan({ envelope, agent, promptFile, sessionId, blockNet = false, dryRun = false }) {
    const agentRunBin = this.resolveAgentRunPath();
    const args = [];
    if (promptFile) args.push("--prompt-file", promptFile);
    if (sessionId) args.push("--session-id", sessionId);
    if (dryRun) args.push("--dry-run");
    if (blockNet) args.push("--block-net");
    args.push(envelope.repo, agent);

    return {
      backend: this.name,
      command: agentRunBin,
      args,
      env: {
        AGENT_WORKSPACE: this.workspaceDir,
        REGENT_TASK_ID: envelope.taskId,
        REGENT_SESSION_ID: sessionId || `sess-${envelope.taskId}`,
        REGENT_PROMPT_FILE: promptFile || "",
        NODE_OPTIONS: `--max-old-space-size=${Math.min(this.config.ministerMemoryCapMb, 2048)}`,
      },
    };
  }

  async spawnMinister({ envelope, agent, promptFile, blockNet = false, dryRun = false }) {
    const plan = this.buildSpawnPlan({ envelope, agent, promptFile, blockNet, dryRun });

    if (dryRun) {
      return {
        dryRun: true,
        plan,
        session: null,
      };
    }

    if (!fs.existsSync(plan.command)) {
      throw new Error(
        `agent-run not found at ${plan.command}. Run agent-sandbox's ./bin/sandbox-bootstrap first.`
      );
    }

    // Spawn in its own process group (detached: true) so `reap()` can terminate
    // the entire Minister tree (including child watchers/test runners) cleanly.
    const child = spawn(plan.command, plan.args, {
      stdio: "inherit",
      detached: true,
      env: {
        ...process.env,
        ...plan.env,
      },
    });

    return {
      dryRun: false,
      plan,
      session: {
        backend: this.name,
        agent,
        pid: child.pid,
        startedAt: new Date().toISOString(),
        promptFile,
      },
    };
  }

  async reapSession(session) {
    if (!session || !session.pid) return { reaped: false, reason: "no active pid" };

    try {
      // Negative PID targets the entire detached process group on POSIX
      process.kill(-session.pid, "SIGTERM");
      return { reaped: true, pid: session.pid, signal: "SIGTERM" };
    } catch (err) {
      if (err.code === "ESRCH") {
        return { reaped: true, pid: session.pid, reason: "already exited" };
      }
      throw err;
    }
  }
}
