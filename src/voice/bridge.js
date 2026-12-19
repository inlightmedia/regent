import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DEFAULT_OLLAMA_MODEL = process.env.OLLAMA_MODEL || "qwen3:4b";
const DEFAULT_OLLAMA_URL = (process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
const DEFAULT_VOICE_URL = (process.env.VOICE_SERVICE_URL || "http://127.0.0.1:8765").replace(/\/$/, "");
const VOICE_LIAISON_REPO = "https://github.com/inlightmedia/voice-liaison.git";

const ESTIMATED_DISK_GB = 3.6;
const ESTIMATED_RAM_GB = 3.5;
const RECOMMENDED_RAM_GB = 16;

function defaultInstallDir() {
  return process.platform === "darwin"
    ? path.join(os.homedir(), "Library", "Application Support", "voice-liaison")
    : path.join(os.homedir(), ".local", "share", "voice-liaison");
}

async function whichBin(bin) {
  try {
    const { stdout } = await execFileAsync("which", [bin]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function fetchJson(url, timeoutMs = 1500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function getFreeDiskGb(targetPath) {
  try {
    let checkPath = targetPath;
    while (!fs.existsSync(checkPath)) {
      const parent = path.dirname(checkPath);
      if (parent === checkPath) break;
      checkPath = parent;
    }
    const stat = fs.statfsSync(checkPath);
    return Number(((stat.bavail * stat.bsize) / 1024 ** 3).toFixed(1));
  } catch {
    return 0;
  }
}

function runStreaming(cmd, args, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderrBuf = "";
    const handle = (chunk, isErr) => {
      const text = chunk.toString("utf8");
      if (isErr) stderrBuf += text;
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) onLine?.(trimmed);
      }
    };
    child.stdout.on("data", (d) => handle(d, false));
    child.stderr.on("data", (d) => handle(d, true));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}: ${stderrBuf.slice(-260)}`));
    });
  });
}

/**
 * Inspects local hardware & Voice Liaison installation state for Regent's
 * opt-in Voice Mode consent dialog.
 */
export async function runVoicePreflight(options = {}) {
  const installDir = options.installDir || defaultInstallDir();
  const ollamaModel = options.ollamaModel || DEFAULT_OLLAMA_MODEL;
  const ollamaUrl = options.ollamaUrl || DEFAULT_OLLAMA_URL;
  const voiceUrl = options.voiceUrl || DEFAULT_VOICE_URL;

  const platform = process.platform;
  const arch = process.arch;
  const isAppleSilicon = platform === "darwin" && arch === "arm64";
  const cpuModel = os.cpus()[0]?.model || `${platform}/${arch}`;
  const totalRamGb = Math.round(os.totalmem() / 1024 ** 3);
  const freeDiskGb = getFreeDiskGb(installDir);

  const [ollamaBin, pythonBin, brewBin, gitBin, ollamaTags, health] = await Promise.all([
    whichBin("ollama"),
    whichBin("python3"),
    whichBin("brew"),
    whichBin("git"),
    fetchJson(`${ollamaUrl}/api/tags`),
    fetchJson(`${voiceUrl}/health`),
  ]);

  const ollamaInstalled = ollamaBin !== null || ollamaTags !== null;
  const ollamaRunning = ollamaTags !== null;
  const modelBase = ollamaModel.split(":")[0];
  const modelPulled = Boolean(
    ollamaTags?.models?.some(
      (m) => m.name === ollamaModel || m.name?.startsWith(`${modelBase}:`)
    )
  );
  const venvPython = path.join(installDir, ".venv", "bin", "python");
  const venvInstalled = fs.existsSync(venvPython);
  const serviceRunning = Boolean(health?.ok);
  const fullyInstalled = ollamaInstalled && modelPulled && venvInstalled;

  const warnings = [];
  if (!isAppleSilicon) {
    warnings.push(
      `Detected ${cpuModel} (${platform}/${arch}). Apple Silicon (M1–M4) is recommended for sub-second MLX voice latency.`
    );
  }
  if (totalRamGb < RECOMMENDED_RAM_GB) {
    warnings.push(
      `Your machine has ${totalRamGb} GB RAM. ${RECOMMENDED_RAM_GB} GB+ is recommended so local models don't slow down other apps.`
    );
  }
  if (freeDiskGb > 0 && freeDiskGb < ESTIMATED_DISK_GB + 1) {
    warnings.push(
      `Only ${freeDiskGb} GB of free disk space detected (~${ESTIMATED_DISK_GB} GB needed for local models).`
    );
  }
  if (!ollamaInstalled) {
    warnings.push(
      brewBin
        ? "Ollama is not installed yet — Regent can install it via Homebrew, or you can install it from ollama.com."
        : "Ollama is not installed yet — install it from https://ollama.com/download before enabling."
    );
  }
  if (!pythonBin) {
    warnings.push("Python 3.11+ was not found on PATH.");
  }

  let verdict = "recommended";
  if (!pythonBin || (freeDiskGb > 0 && freeDiskGb < ESTIMATED_DISK_GB)) {
    verdict = "unsupported";
  } else if (warnings.length > 0) {
    verdict = "warning";
  }

  return {
    platform,
    arch,
    cpuModel,
    isAppleSilicon,
    totalRamGb,
    freeDiskGb,
    estimatedDiskGb: ESTIMATED_DISK_GB,
    estimatedActiveRamGb: ESTIMATED_RAM_GB,
    recommendedRamGb: RECOMMENDED_RAM_GB,
    ollamaInstalled,
    ollamaRunning,
    modelPulled,
    pythonInstalled: pythonBin !== null,
    brewInstalled: brewBin !== null,
    gitInstalled: gitBin !== null,
    venvInstalled,
    serviceRunning,
    fullyInstalled,
    installDir,
    ollamaModel,
    voiceServiceWsUrl: voiceUrl.replace(/^http/, "ws") + "/ws",
    verdict,
    warnings,
  };
}

/**
 * Creates the combined Regent Voice Mode router handling:
 *  - `/api/voice-setup/*`  (preflight, install SSE, start, stop, sleep, uninstall SSE)
 *  - `/api/voice-butler/*` (Voice Liaison async Butler protocol wired into Regent's runtime)
 */
export function createRegentVoiceRouter({
  store,
  runner,
  chatQueue,
  appendChat,
  dispatchNextFromBacklog,
  repoRoot,
}) {
  const installDir = defaultInstallDir();
  const ollamaModel = DEFAULT_OLLAMA_MODEL;
  const ollamaUrl = DEFAULT_OLLAMA_URL;
  const voiceUrl = DEFAULT_VOICE_URL;
  const activeButlerTasks = new Map();

  function sendJson(res, status, data) {
    res.writeHead(status, {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "Content-Type, Authorization",
    });
    res.end(JSON.stringify(data));
  }

  function startSse(res) {
    res.writeHead(200, {
      "content-type": "text/event-stream",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "access-control-allow-origin": "*",
    });
    return (event) => {
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
  }

  async function readBody(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString("utf8");
    return raw ? JSON.parse(raw) : {};
  }

  async function startVoiceService() {
    const health = await fetchJson(`${voiceUrl}/health`, 800);
    if (health?.ok) return;

    const venvPython = path.join(installDir, ".venv", "bin", "python");
    if (!fs.existsSync(venvPython)) {
      throw new Error("Voice Liaison environment is not installed yet.");
    }

    const parsed = new URL(voiceUrl);
    fs.mkdirSync(installDir, { recursive: true });
    const logFd = fs.openSync(path.join(installDir, "voice-service.log"), "a");
    const child = spawn(
      venvPython,
      [
        "-m",
        "uvicorn",
        "voice_service.server:app",
        "--host",
        parsed.hostname || "127.0.0.1",
        "--port",
        parsed.port || "8765",
      ],
      {
        detached: true,
        stdio: ["ignore", logFd, logFd],
        env: {
          ...process.env,
          OLLAMA_MODEL: ollamaModel,
          OLLAMA_BASE_URL: ollamaUrl,
        },
      }
    );
    child.unref();
    fs.writeFileSync(path.join(installDir, "voice-service.pid"), String(child.pid), "utf8");

    for (let i = 0; i < 16; i++) {
      await new Promise((r) => setTimeout(r, 500));
      const check = await fetchJson(`${voiceUrl}/health`, 600);
      if (check?.ok) return;
    }
    throw new Error(`Voice service started (PID ${child.pid}) but did not respond at ${voiceUrl}/health.`);
  }

  async function stopVoiceService() {
    try {
      await fetch(`${voiceUrl}/shutdown`, { method: "POST" });
      await new Promise((r) => setTimeout(r, 350));
    } catch {
      // already stopped
    }
    const pidPath = path.join(installDir, "voice-service.pid");
    if (fs.existsSync(pidPath)) {
      const pid = Number(fs.readFileSync(pidPath, "utf8").trim());
      if (pid > 0) {
        try {
          process.kill(pid, "SIGTERM");
        } catch {
          // already gone
        }
      }
      try {
        fs.unlinkSync(pidPath);
      } catch {
        // ignore
      }
    }
  }

  function emitButlerEvent(taskId, event) {
    const entry = activeButlerTasks.get(taskId);
    if (!entry) return;
    entry.history.push(event);
    for (const listener of entry.listeners) listener(event);
    if (
      event.type === "task.completed" ||
      event.type === "task.failed" ||
      event.type === "task.cancelled"
    ) {
      entry.finished = true;
      const cleanup = setTimeout(() => activeButlerTasks.delete(taskId), 60_000);
      cleanup.unref?.();
    }
  }

  /**
   * Executes a Voice Liaison Butler task against Regent's actual runtime
   * (Ministers, Backlog, Decision Cards, and Monarch Chat Queue).
   */
  async function executeRegentButlerTask(taskId, intent, signal) {
    const emitProgress = (label, percent) => {
      if (!signal.aborted) {
        emitButlerEvent(taskId, { type: "task.progress", taskId, label, percent });
      }
    };

    emitProgress("Consulting Regent runtime...", 25);
    const lower = intent.toLowerCase();
    const tasks = store.list();
    const active = tasks.filter(
      (t) => t.session && !t.session.reapedAt && t.session.pid
    );
    const queued = tasks.filter((t) => t.state === "QUEUED");
    const pendingDecisions = tasks.flatMap((t) =>
      (t.decisionsLog || [])
        .filter((d) => d.status === "PENDING")
        .map((d) => ({ taskId: t.taskId, repo: t.repo, ...d }))
    );

    if (signal.aborted) return;

    // 1. Dispatch top backlog item
    if (lower.includes("dispatch") && (lower.includes("backlog") || lower.includes("next") || lower.includes("top"))) {
      emitProgress("Dispatching top-priority task from Backlog...", 65);
      const dispatched = dispatchNextFromBacklog("dummy");
      if (!dispatched) {
        emitButlerEvent(taskId, {
          type: "task.completed",
          taskId,
          spokenSummary: "Your Regent backlog is empty right now — nothing queued to dispatch.",
        });
        return;
      }
      const live = runner.getRunInfo(dispatched.taskId);
      appendChat(
        "regent",
        `[Voice] Dispatched **${dispatched.repo}** (${dispatched.priority}, \`${dispatched.taskId}\`) — PID **${live?.pid}**.`
      );
      emitButlerEvent(taskId, {
        type: "task.completed",
        taskId,
        rawSummary: `Dispatched ${dispatched.priority} task for ${dispatched.repo} (${dispatched.taskId}), live PID ${live?.pid}.`,
        uiPayload: { refreshRegentState: true, taskId: dispatched.taskId },
      });
      return;
    }

    // 2. Fleet / status check
    if (lower.includes("status") || lower.includes("fleet") || lower.includes("stuck") || lower.includes("decision")) {
      emitProgress("Inspecting active Ministers and Decision Cards...", 70);
      const summary = [
        `${active.length} active Minister(s)`,
        `${queued.length} queued in Backlog`,
        `${pendingDecisions.length} pending Decision Card(s)`,
      ].join(", ");
      const decisionDetail = pendingDecisions[0]
        ? ` Top decision on ${pendingDecisions[0].repo}: "${pendingDecisions[0].question}"`
        : "";
      emitButlerEvent(taskId, {
        type: "task.completed",
        taskId,
        rawSummary: `Regent fleet status: ${summary}.${decisionDetail}`,
        uiPayload: { refreshRegentState: true, activeCount: active.length, pendingDecisions: pendingDecisions.length },
      });
      return;
    }

    // 3. Reap finished Ministers
    if (lower.includes("reap")) {
      emitProgress("Reaping finished Ministers to free RAM...", 70);
      const reapable = tasks.filter(
        (t) => t.session && !t.session.reapedAt && t.state === "COMPLETED"
      );
      for (const t of reapable) runner.reap(t.taskId);
      emitButlerEvent(taskId, {
        type: "task.completed",
        taskId,
        spokenSummary: reapable.length
          ? `Reaped ${reapable.length} finished Minister${reapable.length > 1 ? "s" : ""} and reclaimed their RAM.`
          : "No finished Ministers needed reaping right now.",
        uiPayload: { refreshRegentState: true },
      });
      return;
    }

    // 4. Default: forward straight into Regent's Monarch Chat Queue
    emitProgress("Forwarding instruction to Regent...", 65);
    const result = chatQueue.enqueue(intent);
    if (!result.queued) {
      appendChat("monarch", `[Voice] ${intent}`);
    }
    emitButlerEvent(taskId, {
      type: "task.completed",
      taskId,
      rawSummary: result.queued
        ? `Queued your message "${intent}" behind Regent's current turn (will be handled next without interrupting).`
        : `Delivered your message "${intent}" to Regent. Regent has processed it in the main chat.`,
      uiPayload: { refreshRegentState: true, queued: result.queued },
    });
  }

  /**
   * Returns true if the request was handled by `/api/voice-setup/*` or `/api/voice-butler/*`.
   */
  async function handle(req, res, pathname) {
    if (!pathname.startsWith("/api/voice-setup") && !pathname.startsWith("/api/voice-butler")) {
      return false;
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "Content-Type, Authorization",
      });
      res.end();
      return true;
    }

    // ---- VOICE SETUP & PREFLIGHT ROUTES ----
    if (pathname === "/api/voice-setup/preflight" && req.method === "GET") {
      const report = await runVoicePreflight({ installDir, ollamaModel, ollamaUrl, voiceUrl });
      sendJson(res, 200, report);
      return true;
    }

    if (pathname === "/api/voice-setup/start" && req.method === "POST") {
      try {
        await startVoiceService();
        const preflight = await runVoicePreflight({ installDir, ollamaModel, ollamaUrl, voiceUrl });
        sendJson(res, 200, { ok: true, preflight });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return true;
    }

    if (pathname === "/api/voice-setup/stop" && req.method === "POST") {
      await stopVoiceService();
      const preflight = await runVoicePreflight({ installDir, ollamaModel, ollamaUrl, voiceUrl });
      sendJson(res, 200, { ok: true, preflight });
      return true;
    }

    if (pathname === "/api/voice-setup/sleep" && req.method === "POST") {
      try {
        await fetch(`${voiceUrl}/sleep`, { method: "POST" });
      } catch {
        // ignore if not running
      }
      const preflight = await runVoicePreflight({ installDir, ollamaModel, ollamaUrl, voiceUrl });
      sendJson(res, 200, { ok: true, preflight });
      return true;
    }

    if (pathname === "/api/voice-setup/install" && req.method === "POST") {
      const emit = startSse(res);
      try {
        emit({ type: "setup.progress", step: "preflight", message: "Checking hardware and dependencies...", percent: 5 });
        let report = await runVoicePreflight({ installDir, ollamaModel, ollamaUrl, voiceUrl });

        if (!report.pythonInstalled) {
          emit({
            type: "setup.error",
            message: "Python 3.11+ is required to run the local Voice Service.",
            hint: "Install Python via `brew install python` or python.org, then retry.",
          });
          res.end();
          return true;
        }

        if (!report.ollamaInstalled) {
          if (report.brewInstalled) {
            emit({ type: "setup.progress", step: "ollama", message: "Installing Ollama via Homebrew...", percent: 15 });
            await runStreaming("brew", ["install", "--cask", "ollama"]);
          } else {
            emit({
              type: "setup.error",
              message: "Ollama is not installed on this computer.",
              hint: "Download and open Ollama from https://ollama.com/download, then retry.",
            });
            res.end();
            return true;
          }
        }

        if (!report.modelPulled) {
          emit({ type: "setup.progress", step: "model_pull", message: `Downloading ${ollamaModel} (~2.5 GB) via Ollama...`, percent: 30 });
          await runStreaming("ollama", ["pull", ollamaModel], (line) => {
            const match = line.match(/(\d+)%/);
            const pct = match ? 30 + Math.round(Number(match[1]) * 0.35) : 45;
            emit({ type: "setup.progress", step: "model_pull", message: `Ollama: ${line.slice(0, 80)}`, percent: Math.min(65, pct) });
          });
        }

        const venvDir = path.join(installDir, ".venv");
        const venvPip = path.join(venvDir, "bin", "pip");
        if (!report.venvInstalled) {
          fs.mkdirSync(installDir, { recursive: true });
          // Prefer sibling ../voice-liaison/services/voice-service if present, else clone from GitHub
          const siblingPkg = path.resolve(repoRoot, "..", "voice-liaison", "services", "voice-service");
          let servicePkgDir = siblingPkg;
          if (!fs.existsSync(siblingPkg)) {
            const clonedDir = path.join(installDir, "voice-liaison-src");
            if (!fs.existsSync(clonedDir)) {
              emit({ type: "setup.progress", step: "clone", message: "Fetching Voice Liaison service from GitHub...", percent: 68 });
              await runStreaming("git", ["clone", "--depth", "1", VOICE_LIAISON_REPO, clonedDir]);
            }
            servicePkgDir = path.join(clonedDir, "services", "voice-service");
          }

          emit({ type: "setup.progress", step: "venv", message: "Creating isolated Python environment...", percent: 74 });
          await runStreaming("python3", ["-m", "venv", venvDir]);

          const installMlx = process.platform === "darwin" && process.arch === "arm64";
          emit({
            type: "setup.progress",
            step: "pip",
            message: `Installing local Voice Service (${installMlx ? "with Apple Silicon MLX audio" : "core"})...`,
            percent: 82,
          });
          await runStreaming(venvPip, ["install", "-e", installMlx ? `${servicePkgDir}[mlx]` : servicePkgDir]);
        }

        emit({ type: "setup.progress", step: "start", message: "Starting local Voice Service...", percent: 94 });
        await startVoiceService();

        report = await runVoicePreflight({ installDir, ollamaModel, ollamaUrl, voiceUrl });
        emit({
          type: "setup.completed",
          action: "install",
          message: "Voice Mode is installed and ready!",
          preflight: report,
        });
      } catch (err) {
        emit({ type: "setup.error", message: err.message });
      }
      res.end();
      return true;
    }

    if (pathname === "/api/voice-setup/uninstall" && req.method === "POST") {
      const emit = startSse(res);
      try {
        emit({ type: "setup.progress", step: "stop", message: "Evicting models from RAM and stopping Voice Service...", percent: 25 });
        await stopVoiceService();

        emit({ type: "setup.progress", step: "ollama_rm", message: `Removing ${ollamaModel} from Ollama...`, percent: 60 });
        try {
          await runStreaming("ollama", ["rm", ollamaModel]);
        } catch {
          // model may already be absent
        }

        emit({ type: "setup.progress", step: "cleanup", message: `Deleting isolated files in ${installDir}...`, percent: 85 });
        fs.rmSync(installDir, { recursive: true, force: true });

        const report = await runVoicePreflight({ installDir, ollamaModel, ollamaUrl, voiceUrl });
        emit({
          type: "setup.completed",
          action: "uninstall",
          message: "All local voice models and files have been removed.",
          preflight: report,
        });
      } catch (err) {
        emit({ type: "setup.error", message: err.message });
      }
      res.end();
      return true;
    }

    // ---- VOICE BUTLER PROTOCOL ROUTES ----
    if (pathname === "/api/voice-butler/tasks" && req.method === "POST") {
      const body = await readBody(req);
      const taskId = body.taskId || `vb_${crypto.randomUUID().slice(0, 8)}`;
      const controller = new AbortController();
      activeButlerTasks.set(taskId, {
        controller,
        listeners: new Set(),
        history: [],
        finished: false,
      });

      void executeRegentButlerTask(taskId, body.intent || "", controller.signal).catch((err) => {
        emitButlerEvent(taskId, { type: "task.failed", taskId, error: err.message });
      });

      sendJson(res, 202, { taskId, status: "queued" });
      return true;
    }

    const eventsMatch = pathname.match(/^\/api\/voice-butler\/tasks\/([a-zA-Z0-9_-]+)\/events$/);
    if (eventsMatch && req.method === "GET") {
      const taskId = eventsMatch[1];
      const entry = activeButlerTasks.get(taskId);
      if (!entry) {
        sendJson(res, 404, { error: "Task not found" });
        return true;
      }
      const emit = startSse(res);
      const listener = (ev) => {
        emit(ev);
        if (ev.type === "task.completed" || ev.type === "task.failed" || ev.type === "task.cancelled") {
          entry.listeners.delete(listener);
          res.end();
        }
      };
      for (const past of entry.history) listener(past);
      if (!entry.finished) {
        entry.listeners.add(listener);
        req.on("close", () => entry.listeners.delete(listener));
      }
      return true;
    }

    const cancelMatch = pathname.match(/^\/api\/voice-butler\/tasks\/([a-zA-Z0-9_-]+)\/cancel$/);
    if (cancelMatch && req.method === "POST") {
      const taskId = cancelMatch[1];
      const entry = activeButlerTasks.get(taskId);
      if (!entry) {
        sendJson(res, 404, { error: "Task not found" });
        return true;
      }
      entry.controller.abort();
      emitButlerEvent(taskId, { type: "task.cancelled", taskId });
      sendJson(res, 200, { ok: true });
      return true;
    }

    sendJson(res, 404, { error: "Voice route not found" });
    return true;
  }

  return { handle, stopVoiceService };
}
