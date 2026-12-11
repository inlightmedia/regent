import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildLosslessMinisterPrompt } from "../protocol/prompt-builder.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DUMMY_MINISTER_PATH = path.join(__dirname, "dummy-minister.js");

function readProcessRssMb(pid) {
  if (!pid) return 0;
  try {
    const out = execFileSync("ps", ["-o", "rss=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const kb = Number(out);
    return Number.isFinite(kb) && kb > 0 ? Math.round(kb / 1024) : 0;
  } catch {
    return 0;
  }
}

/**
 * Real OS Process Runner for Regent Ministers.
 *
 * Replaces simulated PIDs/RAM with real child processes, real states
 * (QUEUED -> STARTED -> WAITING -> EXITED), live log capture, real stdin
 * delivery when the Monarch answers a Decision Card, and real process-group reaping.
 */
export class MinisterRunner {
  constructor({ config, store, backend, onEvent = () => {} }) {
    this.config = config;
    this.store = store;
    this.backend = backend;
    this.onEvent = onEvent;
    this.runs = new Map(); // taskId -> run handle
  }

  activeCount() {
    let n = 0;
    for (const run of this.runs.values()) {
      if (run.state === "STARTED" || run.state === "WAITING") n++;
    }
    return n;
  }

  getRunInfo(taskId) {
    const run = this.runs.get(taskId);
    if (!run) return null;
    const isAlive = run.state === "STARTED" || run.state === "WAITING";
    return {
      sessionId: run.sessionId,
      pid: isAlive ? run.pid : null,
      state: run.state,
      agent: run.agent,
      ramMb: isAlive ? readProcessRssMb(run.pid) : 0,
      exitCode: run.exitCode,
      startedAt: run.startedAt,
      exitedAt: run.exitedAt,
      logs: run.logs.slice(-80),
      promptVerified: run.promptVerified,
      decisionReceived: run.decisionReceived,
    };
  }

  launch(taskId, { agent = "dummy" } = {}) {
    if (this.activeCount() >= this.config.maxConcurrentMinisters) {
      throw new Error(
        `Concurrency limit reached (${this.activeCount()}/${this.config.maxConcurrentMinisters} active). Task "${taskId}" stays QUEUED.`
      );
    }

    const envelope = this.store.get(taskId);
    const promptText = buildLosslessMinisterPrompt(envelope);
    const promptFile = path.join(this.config.stateDirResolved, "tasks", taskId, "PROMPT.md");
    fs.mkdirSync(path.dirname(promptFile), { recursive: true });
    fs.writeFileSync(promptFile, promptText, { mode: 0o600 });

    const sessionId = `sess-${taskId}-${Date.now()}`;
    let cmd;
    let args;
    let env = {
      ...process.env,
      APP_ENV: "sandbox",
      REGENT_TASK_ID: taskId,
      REGENT_SESSION_ID: sessionId,
      REGENT_PROMPT_FILE: promptFile,
    };

    if (agent === "dummy") {
      cmd = process.execPath;
      args = [DUMMY_MINISTER_PATH];
    } else {
      const plan = this.backend.buildSpawnPlan({
        envelope,
        agent,
        promptFile,
        sessionId,
      });
      if (!fs.existsSync(plan.command)) {
        throw new Error(
          `Sandbox runner not found at ${plan.command}. Run agent-sandbox's ./bin/sandbox-bootstrap or test with agent="dummy".`
        );
      }
      cmd = plan.command;
      args = plan.args;
      env = { ...env, ...plan.env };
    }

    const child = spawn(cmd, args, {
      stdio: ["pipe", "pipe", "pipe"],
      detached: true,
      env,
    });

    const run = {
      taskId,
      sessionId,
      agent,
      child,
      pid: child.pid,
      state: "STARTED",
      exitCode: null,
      startedAt: new Date().toISOString(),
      exitedAt: null,
      logs: [],
      promptVerified: null,
      decisionReceived: null,
    };
    this.runs.set(taskId, run);

    this.store.setSession(taskId, {
      backend: agent === "dummy" ? "local-verifier" : this.backend.name,
      sessionId,
      agent,
      pid: child.pid,
      startedAt: run.startedAt,
      promptFile,
    });

    const handleLine = (source, rawLine) => {
      const line = rawLine.trim();
      if (!line) return;
      run.logs.push(`[${source}] ${line}`);
      if (run.logs.length > 200) run.logs.shift();

      if (line.startsWith("[regent:prompt-verified] ")) {
        try {
          run.promptVerified = JSON.parse(line.slice("[regent:prompt-verified] ".length));
        } catch {}
      } else if (line.startsWith("[regent:decision] ")) {
        try {
          const req = JSON.parse(line.slice("[regent:decision] ".length));
          run.state = "WAITING";
          const dec = this.store.addDecisionCard(taskId, req);
          this.onEvent({ type: "decision", taskId, decision: dec });
        } catch {}
      } else if (line.startsWith("[regent:decision-received] ")) {
        try {
          run.decisionReceived = JSON.parse(line.slice("[regent:decision-received] ".length));
        } catch {}
      }
    };

    let stdoutBuf = "";
    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      const parts = stdoutBuf.split(/\r?\n/);
      stdoutBuf = parts.pop() || "";
      for (const line of parts) handleLine("stdout", line);
    });

    let stderrBuf = "";
    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
      const parts = stderrBuf.split(/\r?\n/);
      stderrBuf = parts.pop() || "";
      for (const line of parts) handleLine("stderr", line);
    });

    child.on("exit", (code) => {
      if (stdoutBuf) handleLine("stdout", stdoutBuf);
      if (stderrBuf) handleLine("stderr", stderrBuf);
      run.state = "EXITED";
      run.exitCode = code;
      run.exitedAt = new Date().toISOString();
      this.store.recordMinisterReport(taskId, {
        rawOutput: run.logs.slice(-10).join("\n"),
        nextState: code === 0 ? "COMPLETED" : "EXITED",
      });
      this.store.markReaped(taskId, code === 0 ? "exited-cleanly" : `exited-${code}`);
      this.onEvent({ type: "exit", taskId, code });
    });

    return this.getRunInfo(taskId);
  }

  deliverDecision(taskId, decision) {
    const run = this.runs.get(taskId);
    if (!run || !run.child || run.state === "EXITED" || run.child.stdin.destroyed) {
      return { delivered: false, reason: "no live process attached" };
    }
    const payload = JSON.stringify({
      decisionId: decision.decisionId,
      question: decision.question,
      chosenOption: decision.chosenOption,
      userNote: decision.userNote || "",
    });
    run.state = "STARTED";
    run.child.stdin.write(`${payload}\n`);
    return { delivered: true, pid: run.pid };
  }

  reap(taskId) {
    const run = this.runs.get(taskId);
    if (run && run.pid && run.state !== "EXITED") {
      try {
        process.kill(-run.pid, "SIGTERM");
      } catch (err) {
        if (err.code !== "ESRCH") throw err;
      }
      run.state = "EXITED";
      run.exitedAt = new Date().toISOString();
    }
    return this.store.markReaped(taskId, "manual-reap");
  }
}
