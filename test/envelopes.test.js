import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createBackend } from "../src/backends/index.js";
import { buildLosslessMinisterPrompt } from "../src/protocol/prompt-builder.js";
import { EnvelopeStore } from "../src/store/envelopes.js";
import { TokenLedger } from "../src/store/tokens.js";

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "regent-test-"));
}

test("EnvelopeStore preserves verbatim Monarch messages and immutable Decision Cards", () => {
  const dir = makeTempDir();
  const store = new EnvelopeStore(dir);

  const exactInstruction = "Use exponential backoff (max 5 retries) and log to dead_letter table.";
  const task = store.createTask({
    repo: "my-api",
    userMessage: exactInstruction,
    researchSummary: "Checked src/webhooks.ts",
    acceptanceCriteria: ["Tests pass"],
  });

  assert.equal(task.state, "QUEUED");
  assert.equal(task.userVerbatim.length, 1);
  assert.equal(task.userVerbatim[0].text, exactInstruction);

  const dec = store.addDecisionCard(task.taskId, {
    question: "Encrypt dead_letter payloads?",
    options: ["Yes (AES-256-GCM)", "No (JSONB)"],
    ministerRawReport: "Raw output from Minister: migration ready.",
  });

  assert.equal(store.get(task.taskId).state, "NEEDS_DECISION");

  store.answerDecision(task.taskId, dec.decisionId, {
    choice: "Yes (AES-256-GCM)",
    userNote: "Key comes from host Varlock in prod, mock in sandbox.",
  });

  // Answering the same decision twice must throw (immutability)
  assert.throws(() =>
    store.answerDecision(task.taskId, dec.decisionId, { choice: "No (JSONB)" })
  );

  const updated = store.get(task.taskId);
  assert.equal(updated.state, "WORKING");

  const prompt = buildLosslessMinisterPrompt(updated);
  assert.ok(prompt.includes(exactInstruction), "Verbatim Monarch instruction must be in prompt");
  assert.ok(prompt.includes("Yes (AES-256-GCM)"), "Chosen decision must be in prompt");
  assert.ok(
    prompt.includes("Key comes from host Varlock in prod, mock in sandbox."),
    "Verbatim user note must be in prompt"
  );
  assert.ok(
    prompt.indexOf("VERBATIM MONARCH INSTRUCTIONS") < prompt.indexOf("REGENT SUPPLEMENTAL CONTEXT"),
    "Verbatim Monarch instructions must always precede Regent supplemental context"
  );
});

test("Pluggable backends build valid dry-run spawn plans for agent-sandbox and gondolin", async () => {
  const baseConfig = {
    ministerMemoryCapMb: 1536,
    agentSandbox: {
      repoPath: "/tmp/agent-sandbox",
      workspaceDir: "/tmp/agent-workspace",
    },
    gondolin: {
      rootfsMode: "cow",
      allowedHosts: ["api.anthropic.com"],
    },
  };

  const fakeEnvelope = { taskId: "task-1234", repo: "my-api", branch: "agent/task-1234" };

  const sbBackend = createBackend({ ...baseConfig, backend: "agent-sandbox" });
  const sbRes = await sbBackend.spawnMinister({
    envelope: fakeEnvelope,
    agent: "claude",
    promptFile: "/tmp/PROMPT.md",
    blockNet: true,
    dryRun: true,
  });
  assert.equal(sbRes.dryRun, true);
  assert.equal(sbRes.plan.backend, "agent-sandbox");
  assert.ok(sbRes.plan.args.includes("--block-net"));
  assert.ok(sbRes.plan.args.includes("my-api"));

  const gBackend = createBackend({ ...baseConfig, backend: "gondolin" });
  const gRes = await gBackend.spawnMinister({
    envelope: fakeEnvelope,
    agent: "codex",
    promptFile: "/tmp/PROMPT.md",
    blockNet: false,
    dryRun: true,
  });
  assert.equal(gRes.dryRun, true);
  assert.equal(gRes.plan.backend, "gondolin");
  assert.deepEqual(gRes.plan.allowedHosts, ["api.anthropic.com"]);
});

test("TokenLedger detects over-provisioned waste and mid-stream escalation candidates", () => {
  const dir = makeTempDir();
  const ledger = new TokenLedger(dir);

  ledger.record({
    role: "minister:docs",
    roleGroup: "ministers",
    repo: "docs-site",
    provider: "antigravity",
    model: "gemini-4-pro",
    tier: "heavy",
    inputTokens: 18000,
    outputTokens: 2000,
    cachedTokens: 10000,
    taskComplexity: "simple",
  });

  ledger.record({
    role: "minister:payments",
    roleGroup: "ministers",
    repo: "payments-api",
    provider: "antigravity",
    model: "gemini-4-flash-lite",
    tier: "fast",
    inputTokens: 24000,
    outputTokens: 6000,
    cachedTokens: 14000,
    retries: 4,
    outcome: "rework",
  });

  const summary = ledger.summarize();
  assert.equal(summary.totalTokens, 50000);
  assert.ok(summary.recommendations.some((r) => r.kind === "downgrade"));
  assert.ok(summary.recommendations.some((r) => r.kind === "escalate"));
});
