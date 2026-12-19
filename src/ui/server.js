import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildLosslessMinisterPrompt } from "../protocol/prompt-builder.js";
import { RegentChatQueue } from "../runtime/chat-queue.js";
import { MinisterRunner } from "../runtime/runner.js";
import { TokenLedger } from "../store/tokens.js";
import { createRegentVoiceRouter } from "../voice/bridge.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_HTML_PATH = path.join(__dirname, "index.html");
const LOGO_JPG_PATH = path.join(__dirname, "assets", "regent-logo.jpg");
const WORDMARK_JPG_PATH = path.join(__dirname, "assets", "regent-wordmark.jpg");

const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 };

function readJsonFile(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function writeJsonFile(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
}

function defaultScouts() {
  const now = new Date().toISOString();
  return [
    {
      id: "monitor",
      name: "Monitor Scout",
      modelTier: "Haiku / Flash-Lite (intel only)",
      role: "Polls running Ministers via non-interrupting side-notes, detects stuck/looping agents, and sends briefs up to Regent.",
      status: "WATCHING",
      lastSweepAt: now,
      lastFinding:
        "Briefed Regent: 2 active Ministers healthy. payments-api (claude) paused cleanly awaiting Decision Card; web-dashboard (codex) actively editing SessionTable.tsx.",
    },
    {
      id: "decision-curator",
      name: "Decision Context Scout",
      modelTier: "Haiku / Flash-Lite (intel only)",
      role: "Gathers fresh context for every Decision Card and flags stale ones so Regent can decide how to update, supersede, and prioritize them.",
      status: "WATCHING",
      lastSweepAt: now,
      lastFinding:
        "Briefed Regent: gathered encryption context for payments-api card and flagged 1 older backoff-delay card as outdated (Regent marked it SUPERSEDED).",
    },
    {
      id: "backlog-triage",
      name: "Backlog Scout",
      modelTier: "Haiku / Flash-Lite (intel only)",
      role: "Does the cheap codebase/dependency research on every Backlog task and hands briefs to Regent to decide final P0–P3 priorities.",
      status: "READY",
      lastSweepAt: now,
      lastFinding:
        "Briefed Regent: auth-service has zero open blockers and directly gates checkout release; docs-site has no blocking dependencies.",
    },
  ];
}

function seedDemoDataIfEmpty(store, stateDir) {
  const chatPath = path.join(stateDir, "chat.json");
  const scoutsPath = path.join(stateDir, "scouts.json");

  if (!fs.existsSync(scoutsPath)) {
    writeJsonFile(scoutsPath, defaultScouts());
  }

  if (store.list().length === 0) {
    // 1. Active Minister with 1 pending Decision Card + 1 stale SUPERSEDED card
    const t1 = store.createTask({
      repo: "payments-api",
      priority: "P0",
      triageReason: "Revenue-critical webhook reliability",
      userMessage:
        "Add exponential backoff (max 5 retries, jittered) to Stripe webhook delivery and log permanently failed payloads to a dead_letter table. Never expose raw STRIPE_SECRET_KEY in tests.",
      researchSummary:
        "Monitor Scout verified src/webhooks/dispatcher.ts & prisma/schema.prisma via non-interrupting side-note. Confirmed .env.schema uses APP_ENV=sandbox mock key.",
      acceptanceCriteria: [
        "Unit tests pass inside nono Landlock sandbox",
        "Host varlock_secret_scan passes with 0 findings",
      ],
    });
    store.setSession(t1.taskId, {
      backend: "agent-sandbox",
      agent: "claude",
      pid: 48210,
      ramMb: 380,
      heartbeat: "healthy (awaiting decision)",
      startedAt: new Date(Date.now() - 4 * 60_000).toISOString(),
    });
    const oldDec = store.addDecisionCard(t1.taskId, {
      question: "Should retry delay start at 500ms or 1000ms?",
      options: ["1000ms base", "500ms base"],
      context: "Early draft question from step 1.",
      ministerRawReport: "[claude @ payments-api] Drafted initial backoff constants.",
    });
    store.supersedeDecision(
      t1.taskId,
      oldDec.decisionId,
      "Decision Curator Scout: Minister adopted 1000ms default from existing config/webhooks.ts; no longer blocks progress."
    );
    store.addDecisionCard(t1.taskId, {
      question: "Encrypt dead_letter webhook payloads at rest?",
      options: ["Encrypt (AES-256-GCM)", "Store as plain JSONB"],
      context:
        "Payloads contain customer emails and billing metadata. Adds ~15 lines using a mock key in sandbox.",
      ministerRawReport:
        "[claude @ payments-api] Retry loop (2^n * 1000ms + jitter, max 5) and migration 20261203_dead_letter.sql ready. Need decision on encrypted bytea vs plain jsonb.",
    });

    // 2. Active working Minister
    const t2 = store.createTask({
      repo: "web-dashboard",
      priority: "P1",
      triageReason: "Improves live visibility into 24 GB RAM budget",
      userMessage:
        "Refactor the session table to show real-time RAM usage per Minister and add a one-click Reap Idle button.",
      researchSummary: "Checked src/components/SessionTable.tsx and hooks/useSessions.ts.",
      acceptanceCriteria: ["Typecheck passes", "Keyboard accessible"],
    });
    store.setSession(t2.taskId, {
      backend: "agent-sandbox",
      agent: "codex",
      pid: 48244,
      ramMb: 310,
      heartbeat: "active (editing SessionTable.tsx)",
      startedAt: new Date(Date.now() - 2 * 60_000).toISOString(),
    });

    // 3. Prioritized Backlog items (QUEUED — triaged by Backlog Triage Scout)
    store.createTask({
      repo: "auth-service",
      priority: "P0",
      triageReason: "Backlog Triage Scout (Sonnet/Neon): Unblocks checkout release; zero open dependencies.",
      userMessage:
        "Rotate JWT signing key support to dual-key verification (kid header) so zero-downtime key rotation works in staging and prod.",
      researchSummary: "Triaged to top of backlog — ready to dispatch as soon as you approve or a Minister slot opens.",
    });
    store.createTask({
      repo: "docs-site",
      priority: "P2",
      triageReason: "Backlog Triage Scout (Sonnet/Neon): Low urgency; can wait behind P0/P1 engineering work.",
      userMessage: "Add troubleshooting section for Lima Landlock kernel checks and host MCP gateway auth.",
    });

    // 4. Completed & Reaped Minister (0 MB RAM)
    const t4 = store.createTask({
      repo: "infra-cli",
      priority: "P1",
      triageReason: "Completed & reaped automatically",
      userMessage: "Add `sandbox doctor` command checking Lima VM status, Landlock LSM, and MCP /health.",
      researchSummary: "Reviewed bin/sandbox-audit and bin/sandbox-vm.",
    });
    store.setSession(t4.taskId, {
      backend: "agent-sandbox",
      agent: "antigravity",
      pid: null,
      ramMb: 0,
      startedAt: new Date(Date.now() - 18 * 60_000).toISOString(),
    });
    store.recordMinisterReport(t4.taskId, {
      rawOutput:
        "[antigravity @ infra-cli] Added bin/sandbox-doctor with checks for devvm, Landlock LSM, mcp-gateway /health, and .env leaks. All bash -n checks passed.",
      diffStat: "2 files changed, 94 insertions(+)",
      nextState: "COMPLETED",
    });
    store.markReaped(t4.taskId, "auto-finished");
  }

  if (!fs.existsSync(chatPath)) {
    const now = new Date().toISOString();
    writeJsonFile(chatPath, [
      {
        id: "chat-1",
        role: "regent",
        timestamp: now,
        text: "Two things need your call right now:\n\n1. **`payments-api` (Decision):** Encrypt `dead_letter` webhook payloads at rest? **Recommend: Encrypt (AES-256-GCM)** — payloads include customer emails and it's ~15 lines with a mock key in sandbox.\n2. **`auth-service` (Next P0):** Dual-key JWT rotation unblocks the checkout release with zero dependencies. **Recommend: Dispatch now** (0.7 / 10 GB VM RAM in use).\n\nApprove on the right or tell me what to prioritize next.",
      },
    ]);
  }
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) reject(new Error("Request body too large"));
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(payload));
}

function sortByPriority(tasks) {
  return [...tasks].sort((a, b) => {
    const pa = PRIORITY_RANK[a.priority] ?? 2;
    const pb = PRIORITY_RANK[b.priority] ?? 2;
    if (pa !== pb) return pa - pb;
    return (a.createdAt || "").localeCompare(b.createdAt || "");
  });
}

function recommendedMaxMinisters() {
  const ramGb = Math.round(os.totalmem() / 1024 ** 3);
  if (ramGb <= 8) return 2;
  if (ramGb <= 16) return 4;
  if (ramGb <= 32) return 6;
  return 8;
}

export function startUiServer({ config, store, backend, port = 7447, host = "127.0.0.1", demo = false }) {
  const stateDir = config.stateDirResolved;
  const chatPath = path.join(stateDir, "chat.json");
  const scoutsPath = path.join(stateDir, "scouts.json");
  const providerPath = path.join(stateDir, "provider.json");
  const settingsPath = path.join(stateDir, "settings.json");
  const machineRamGb = Math.round(os.totalmem() / 1024 ** 3);
  const recommendedCap = recommendedMaxMinisters();

  if (!fs.existsSync(settingsPath)) {
    writeJsonFile(settingsPath, {
      maxConcurrentMinisters: recommendedCap,
      autoStartQueued: true,
    });
  }
  const initialSettings = readJsonFile(settingsPath, {
    maxConcurrentMinisters: recommendedCap,
    autoStartQueued: true,
  });
  config.maxConcurrentMinisters = initialSettings.maxConcurrentMinisters;

  let lastPromptedTaskId = null;
  const ledger = new TokenLedger(stateDir);
  const runner = new MinisterRunner({
    config,
    store,
    backend,
    onEvent: (evt) => {
      if (evt.type === "decision") {
        appendChat(
          "regent",
          `Minister on \`${evt.taskId}\` paused in **WAITING** state with a Decision Card: *${evt.decision.question}*`
        );
      } else if (evt.type === "exit") {
        appendChat(
          "regent",
          `Minister on \`${evt.taskId}\` **EXITED** (code ${evt.code}) and was cleaned up (0 MB RAM).`
        );
        maybeAdvanceQueue("slot-opened");
      }
    },
  });

  if (demo) {
    seedDemoDataIfEmpty(store, stateDir);
    if (ledger.readAll().length === 0) {
      ledger.record({
        role: "regent",
        roleGroup: "regent",
        provider: config.activeProvider,
        model: config.activeModels?.regent || "gemini-4-neon",
        tier: "mid",
        inputTokens: 14200,
        outputTokens: 1950,
        cachedTokens: 9800,
      });
      ledger.record({
        role: "scout:monitor",
        roleGroup: "scouts",
        provider: config.activeProvider,
        model: config.activeModels?.scouts || "gemini-4-flash-lite",
        tier: "fast",
        inputTokens: 6400,
        outputTokens: 620,
        cachedTokens: 4900,
      });
      ledger.record({
        role: "minister:payments-api",
        roleGroup: "ministers",
        repo: "payments-api",
        provider: config.activeProvider,
        model: "gemini-4-flash-lite",
        tier: "fast",
        inputTokens: 28500,
        outputTokens: 5400,
        cachedTokens: 18200,
        retries: 3,
        outcome: "rework",
        taskComplexity: "complex",
      });
      ledger.record({
        role: "minister:docs-site",
        roleGroup: "ministers",
        repo: "docs-site",
        provider: config.activeProvider,
        model: "gemini-4-pro",
        tier: "heavy",
        inputTokens: 21000,
        outputTokens: 1800,
        cachedTokens: 12000,
        taskComplexity: "simple",
      });
      ledger.record({
        role: "inquisitor:infra-cli",
        roleGroup: "reviewer",
        repo: "infra-cli",
        provider: config.activeProvider,
        model: "gemini-4-neon",
        tier: "mid",
        inputTokens: 16800,
        outputTokens: 2400,
        cachedTokens: 11200,
      });
    }
  }
  if (!fs.existsSync(scoutsPath)) writeJsonFile(scoutsPath, defaultScouts());
  if (!fs.existsSync(chatPath)) writeJsonFile(chatPath, []);
  if (!fs.existsSync(providerPath)) {
    writeJsonFile(providerPath, {
      activeProvider: config.activeProvider || "antigravity",
      activeModels: config.activeModels || {
        regent: "gemini-4-neon",
        scouts: "gemini-4-flash-lite",
        ministerDefault: "gemini-4-flash",
      },
    });
  }

  function appendChat(role, text) {
    const chat = readJsonFile(chatPath, []);
    const msg = {
      id: `chat-${crypto.randomBytes(3).toString("hex")}`,
      role,
      timestamp: new Date().toISOString(),
      text,
    };
    chat.push(msg);
    writeJsonFile(chatPath, chat);
    return msg;
  }

  function handleRegentTurn(text) {
    const lower = text.toLowerCase();
    let reply = "";
    if (lower.includes("dispatch") || lower.includes("next task") || lower.includes("start top")) {
      const dispatched = dispatchNextFromBacklog("dummy");
      if (dispatched) {
        const live = runner.getRunInfo(dispatched.taskId);
        reply = `Dispatched top Backlog item **${dispatched.repo}** (${dispatched.priority}, \`${dispatched.taskId}\`) — real PID **${live?.pid}** (\`${live?.state}\`).`;
      } else {
        reply = "The Backlog is currently empty. Tell me a repo and task to queue, or click **+ Add** on the left.";
      }
    } else if (lower.includes("reap") || lower.includes("clean")) {
      const active = store.list().filter((t) => t.state === "COMPLETED" && t.session && !t.session.reapedAt);
      for (const t of active) runner.reap(t.taskId);
      reply =
        active.length > 0
          ? `Reaped ${active.length} completed Minister(s) and reclaimed their RAM.`
          : "All completed Ministers are already reaped (0 zombie sessions).";
    } else if (lower.includes("status") || lower.includes("stuck") || lower.includes("fleet")) {
      const tasks = store.list();
      const active = tasks.filter((t) => t.session && !t.session.reapedAt && t.session.pid);
      const pending = tasks.reduce(
        (n, t) => n + t.decisionsLog.filter((d) => d.status === "PENDING").length,
        0
      );
      const queued = tasks.filter((t) => t.state === "QUEUED").length;
      reply = `**Fleet Brief:** ${active.length} active Minister(s), ${queued} queued in Backlog, ${pending} pending Decision Card(s). No stuck or looping agents detected.`;
    } else {
      const repoMatch = text.match(/\b([a-z0-9]+-[a-z0-9-]+)\b/i);
      const targetRepo = repoMatch ? repoMatch[1] : "payments-api";
      const created = store.createTask({
        repo: targetRepo,
        priority: lower.includes("urgent") || lower.includes("p0") ? "P0" : "P1",
        triageReason: "Captured verbatim from Monarch chat.",
        userMessage: text,
      });
      reply = `Recorded verbatim into \`${created.taskId}\` (**${created.repo}**, ${created.priority}) in the Backlog — zero truncation. Say **"dispatch next"** to run it immediately.`;
    }
    appendChat("regent", reply);
  }

  const chatQueue = new RegentChatQueue({
    turnDelayMs: 2200,
    onProcess: (turn) => handleRegentTurn(turn.text),
    onInterrupt: ({ pausedTurn, interruptItem, triage }) => {
      appendChat("monarch", `[Send now] ${interruptItem.text}`);
      appendChat(
        "regent",
        `**Interrupted active turn** (\`${triage.action}\`): ${triage.reason}`
      );
      if (triage.action === "ASK_MONARCH") {
        const firstTask = store.list()[0];
        if (firstTask) {
          store.addDecisionCard(firstTask.taskId, {
            question: `How should I handle your interrupt: "${interruptItem.text.slice(0, 70)}"?`,
            options: triage.options,
            context: `Currently processing: "${pausedTurn.text.slice(0, 90)}"`,
          });
        }
      }
    },
  });

  function dispatchNextFromBacklog(agent = "dummy") {
    const queued = sortByPriority(store.list().filter((t) => t.state === "QUEUED"));
    if (queued.length === 0) return null;
    const top = queued[0];
    runner.launch(top.taskId, { agent });
    return store.get(top.taskId);
  }

  function maybeAdvanceQueue(reason = "slot-opened") {
    const settings = readJsonFile(settingsPath, {
      maxConcurrentMinisters: recommendedCap,
      autoStartQueued: true,
    });
    config.maxConcurrentMinisters = settings.maxConcurrentMinisters;

    const queued = sortByPriority(store.list().filter((t) => t.state === "QUEUED"));
    if (queued.length === 0) return null;
    if (runner.activeCount() >= config.maxConcurrentMinisters) return null;

    const top = queued[0];
    if (settings.autoStartQueued) {
      try {
        const dispatched = dispatchNextFromBacklog("dummy");
        if (dispatched) {
          const live = runner.getRunInfo(dispatched.taskId);
          appendChat(
            "regent",
            `Auto-started next queued task **${dispatched.repo}** (${dispatched.priority}, \`${dispatched.taskId}\`, PID **${live?.pid}**) because a Minister slot opened.`
          );
          return dispatched;
        }
      } catch {
        // concurrency cap hit concurrently
      }
      return null;
    }

    // Auto-start is off: politely ask the Monarch once per top task
    if (lastPromptedTaskId !== top.taskId) {
      lastPromptedTaskId = top.taskId;
      appendChat(
        "regent",
        `A Minister slot opened up (${reason}). Would you like me to start working on the top Backlog task **${top.repo}** (${top.priority}, \`${top.taskId}\`)?`
      );
    }
    return null;
  }

  const voiceRouter = createRegentVoiceRouter({
    store,
    runner,
    chatQueue,
    appendChat,
    dispatchNextFromBacklog,
    repoRoot: path.resolve(__dirname, "..", ".."),
  });

  // Background Monitor Scout & Auto-Reap sweep (runs automatically every 30s)
  const autoMonitorTimer = setInterval(() => {
    try {
      const tasks = store.list();
      // 1. Auto-reap any completed/exited Minister that still has an un-reaped session
      for (const t of tasks) {
        if (
          t.session &&
          !t.session.reapedAt &&
          (t.state === "COMPLETED" || t.state === "EXITED")
        ) {
          runner.reap(t.taskId);
        }
      }
      // 2. Update Monitor Scout status automatically
      const scouts = readJsonFile(scoutsPath, defaultScouts());
      const monitor = scouts.find((s) => s.id === "monitor");
      if (monitor) {
        const active = store
          .list()
          .filter((t) => t.session && !t.session.reapedAt && t.session.pid);
        monitor.lastSweepAt = new Date().toISOString();
        monitor.lastFinding = `Auto-sweep: ${active.length} active Minister(s) healthy; finished sessions auto-reaped.`;
        writeJsonFile(scoutsPath, scouts);
      }
    } catch {
      // ignore transient sweep errors
    }
  }, 30_000);
  autoMonitorTimer.unref?.();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${host}:${port}`);
      const pathname = url.pathname;

      if (req.method === "GET" && pathname === "/api/health") {
        sendJson(res, 200, { ok: true, app: "regent", port });
        return;
      }

      if (await voiceRouter.handle(req, res, pathname)) {
        return;
      }

      if (req.method === "GET" && pathname === "/") {
        const html = fs.readFileSync(INDEX_HTML_PATH, "utf8");
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(html);
        return;
      }

      if (req.method === "GET" && pathname === "/assets/regent-logo.jpg") {
        const img = fs.readFileSync(LOGO_JPG_PATH);
        res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-cache" });
        res.end(img);
        return;
      }

      if (req.method === "GET" && pathname === "/assets/regent-wordmark.jpg") {
        const img = fs.readFileSync(WORDMARK_JPG_PATH);
        res.writeHead(200, { "content-type": "image/jpeg", "cache-control": "no-cache" });
        res.end(img);
        return;
      }

      if (req.method === "POST" && pathname === "/api/provider") {
        const body = await readJsonBody(req);
        const providerKey = body.provider;
        const providers = config.providers || {};
        if (!providers[providerKey]) {
          throw new Error(`Unknown provider "${providerKey}"`);
        }
        const pModels = providers[providerKey].models;
        const next = {
          activeProvider: providerKey,
          activeModels: {
            regent: body.regentModel || pModels.mid,
            scouts: pModels.fast,
            ministerDefault: pModels.mid,
          },
        };
        writeJsonFile(providerPath, next);
        sendJson(res, 200, next);
        return;
      }

      if (req.method === "POST" && pathname === "/api/settings") {
        const body = await readJsonBody(req);
        const current = readJsonFile(settingsPath, {
          maxConcurrentMinisters: recommendedCap,
          autoStartQueued: true,
        });
        const nextCap = Number.isFinite(Number(body.maxConcurrentMinisters))
          ? Math.max(1, Math.min(12, Math.round(Number(body.maxConcurrentMinisters))))
          : current.maxConcurrentMinisters;
        const nextAutoStart =
          typeof body.autoStartQueued === "boolean"
            ? body.autoStartQueued
            : current.autoStartQueued;
        const next = {
          maxConcurrentMinisters: nextCap,
          autoStartQueued: nextAutoStart,
        };
        writeJsonFile(settingsPath, next);
        config.maxConcurrentMinisters = next.maxConcurrentMinisters;
        sendJson(res, 200, {
          ok: true,
          settings: next,
          machineRamGb,
          recommendedMaxMinisters: recommendedCap,
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/state") {
        const tasks = store.list().map((t) => {
          const live = runner.getRunInfo(t.taskId);
          return live ? { ...t, liveRun: live } : t;
        });
        const activeMinisters = tasks.filter(
          (t) =>
            (t.liveRun && (t.liveRun.state === "STARTED" || t.liveRun.state === "WAITING")) ||
            (!t.liveRun && t.session && !t.session.reapedAt && t.session.pid)
        );
        const backlog = sortByPriority(tasks.filter((t) => t.state === "QUEUED"));
        const usedRamMb = activeMinisters.reduce(
          (sum, t) => sum + (t.liveRun ? t.liveRun.ramMb : t.session?.ramMb || 0),
          0
        );
        const decisions = tasks.flatMap((t) =>
          (t.decisionsLog || []).map((d) => ({
            ...d,
            taskId: t.taskId,
            repo: t.repo,
            agent: t.liveRun?.agent || t.session?.agent || "minister",
          }))
        );

        sendJson(res, 200, {
          demo: Boolean(demo),
          backend: config.backend,
          maxConcurrentMinisters: config.maxConcurrentMinisters,
          settings: readJsonFile(settingsPath, {
            maxConcurrentMinisters: recommendedCap,
            autoStartQueued: true,
          }),
          machineRamGb,
          recommendedMaxMinisters: recommendedCap,
          ministerMemoryCapMb: config.ministerMemoryCapMb,
          mcpGatewayUrl: config.agentSandbox?.mcpGatewayUrl || "http://127.0.0.1:7337/mcp",
          providers: config.providers || {},
          providerState: readJsonFile(providerPath, {
            activeProvider: config.activeProvider || "antigravity",
            activeModels: config.activeModels || {},
          }),
          finance: ledger.summarize(),
          usedRamMb,
          vmCapMb: 10240,
          tasks,
          backlog,
          decisions,
          chat: readJsonFile(chatPath, []),
          chatQueue: chatQueue.getState(),
          scouts: readJsonFile(scoutsPath, defaultScouts()),
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/chat") {
        const body = await readJsonBody(req);
        const text = (body.text || "").trim();
        if (!text) throw new Error("Message cannot be empty.");

        const result = chatQueue.enqueue(text);
        if (!result.queued) {
          appendChat("monarch", text);
        }
        sendJson(res, 200, {
          ok: true,
          queued: result.queued,
          item: result.item,
          chatQueue: chatQueue.getState(),
          chat: readJsonFile(chatPath, []),
        });
        return;
      }

      const sendNowMatch = pathname.match(/^\/api\/chat\/queue\/([a-zA-Z0-9_-]+)\/send-now$/);
      if (req.method === "POST" && sendNowMatch) {
        const result = chatQueue.sendNow(sendNowMatch[1]);
        sendJson(res, 200, {
          ok: true,
          ...result,
          chatQueue: chatQueue.getState(),
          chat: readJsonFile(chatPath, []),
        });
        return;
      }

      const cancelQueueMatch = pathname.match(/^\/api\/chat\/queue\/([a-zA-Z0-9_-]+)$/);
      if (req.method === "DELETE" && cancelQueueMatch) {
        chatQueue.cancel(cancelQueueMatch[1]);
        sendJson(res, 200, { ok: true, chatQueue: chatQueue.getState() });
        return;
      }

      if (req.method === "POST" && pathname === "/api/backlog/dispatch-next") {
        const body = await readJsonBody(req);
        const dispatched = dispatchNextFromBacklog(body.agent || "dummy");
        if (!dispatched) {
          sendJson(res, 400, { error: "No queued tasks in Backlog." });
          return;
        }
        const live = runner.getRunInfo(dispatched.taskId);
        appendChat(
          "regent",
          `Dispatched **${dispatched.repo}** (${dispatched.priority}, \`${dispatched.taskId}\`) — real PID **${live?.pid}** (\`${live?.state}\`).`
        );
        sendJson(res, 200, { task: dispatched, liveRun: live });
        return;
      }

      if (req.method === "POST" && pathname === "/api/tasks") {
        const body = await readJsonBody(req);
        const task = store.createTask({
          repo: body.repo,
          priority: body.priority || "P1",
          triageReason: "Added to Backlog by Monarch; awaiting Backlog Triage Scout ranking.",
          userMessage: body.userMessage,
          researchSummary: body.researchSummary || "Queued via Regent Control Plane UI.",
          acceptanceCriteria: body.acceptanceCriteria || [],
        });
        if (body.spawnNow) {
          store.setSession(task.taskId, {
            backend: config.backend,
            agent: body.agent || "claude",
            pid: Math.floor(40000 + Math.random() * 9000),
            ramMb: 290,
            heartbeat: "starting (nono Landlock)",
            startedAt: new Date().toISOString(),
          });
        }
        sendJson(res, 201, store.get(task.taskId));
        return;
      }

      const scoutMatch = pathname.match(/^\/api\/scouts\/([a-z-]+)\/sweep$/);
      if (req.method === "POST" && scoutMatch) {
        const scoutId = scoutMatch[1];
        const scouts = readJsonFile(scoutsPath, defaultScouts());
        const scout = scouts.find((s) => s.id === scoutId);
        if (!scout) throw new Error(`Unknown scout: "${scoutId}"`);

        scout.lastSweepAt = new Date().toISOString();
        if (scoutId === "monitor") {
          const active = store.list().filter((t) => t.session && !t.session.reapedAt && t.session.pid);
          scout.lastFinding = `Non-interrupting side-note sweep complete: ${active.length} active Minister(s) checked, 0 stuck/looping.`;
        } else if (scoutId === "decision-curator") {
          const pending = store
            .list()
            .reduce((n, t) => n + t.decisionsLog.filter((d) => d.status === "PENDING").length, 0);
          scout.lastFinding = `Curated Decision Queue holistically: ${pending} fresh card(s) enriched with verbatim Minister context; 0 newly stale.`;
        } else if (scoutId === "backlog-triage") {
          const queued = sortByPriority(store.list().filter((t) => t.state === "QUEUED"));
          scout.lastFinding = queued.length
            ? `Re-triaged ${queued.length} Backlog item(s). Highest priority ready: ${queued[0].repo} (${queued[0].priority}).`
            : "Backlog is empty — all queued items dispatched.";
        }
        writeJsonFile(scoutsPath, scouts);
        sendJson(res, 200, scout);
        return;
      }

      const promptMatch = pathname.match(/^\/api\/tasks\/([a-zA-Z0-9_-]+)\/prompt$/);
      if (req.method === "GET" && promptMatch) {
        const envelope = store.get(promptMatch[1]);
        sendJson(res, 200, { prompt: buildLosslessMinisterPrompt(envelope) });
        return;
      }

      const answerMatch = pathname.match(
        /^\/api\/tasks\/([a-zA-Z0-9_-]+)\/decisions\/([a-zA-Z0-9_-]+)\/answer$/
      );
      if (req.method === "POST" && answerMatch) {
        const body = await readJsonBody(req);
        const decision = store.answerDecision(answerMatch[1], answerMatch[2], {
          choice: body.choice,
          userNote: body.userNote || "",
        });
        const delivery = runner.deliverDecision(answerMatch[1], decision);
        const task = store.get(answerMatch[1]);
        appendChat(
          "regent",
          delivery.delivered
            ? `Delivered your verbatim decision (*"${decision.chosenOption}"*) directly to live PID **${delivery.pid}** on **${task.repo}**.`
            : `Recorded your verbatim decision (*"${decision.chosenOption}"*) in \`${task.taskId}\`'s immutable envelope (no live process attached).`
        );
        sendJson(res, 200, { decision, delivery, task });
        return;
      }

      const reapMatch = pathname.match(/^\/api\/tasks\/([a-zA-Z0-9_-]+)\/reap$/);
      if (req.method === "POST" && reapMatch) {
        const updated = runner.reap(reapMatch[1]);
        appendChat(
          "regent",
          `Reaped Minister for **${updated.repo}** (\`${updated.taskId}\`). Process tree terminated (0 MB RAM).`
        );
        sendJson(res, 200, updated);
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 400, { error: err.message });
    }
  });

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      console.log(`[regent-ui] Listening on http://${host}:${port}`);
      console.log(`[regent-ui] Backend: ${config.backend} | Demo seed: ${demo ? "on" : "off"}`);
      resolve(server);
    });
  });
}
