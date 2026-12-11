import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createBackend } from "../src/backends/index.js";
import { buildLosslessMinisterPrompt } from "../src/protocol/prompt-builder.js";
import { MinisterRunner } from "../src/runtime/runner.js";
import { EnvelopeStore } from "../src/store/envelopes.js";

function waitFor(predicate, timeoutMs = 4000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const val = predicate();
      if (val) return resolve(val);
      if (Date.now() - start > timeoutMs) return reject(new Error("Timed out waiting for condition"));
      setTimeout(tick, 25);
    };
    tick();
  });
}

test("Milestone 1 E2E: multiline prompt -> real process -> WAITING -> Decision Card -> exact stdin resume -> EXITED + concurrency cap of 2", async () => {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "regent-m1-"));
  const config = {
    stateDirResolved: stateDir,
    backend: "agent-sandbox",
    maxConcurrentMinisters: 2,
    ministerMemoryCapMb: 1536,
    agentSandbox: { repoPath: "../agent-sandbox", workspaceDir: stateDir },
  };
  const store = new EnvelopeStore(stateDir);
  const backend = createBackend(config);
  const runner = new MinisterRunner({ config, store, backend });

  const multilineInstruction = [
    "Line 1: Preserve every single character — quotes \"double\" & 'single'.",
    "Line 2: Backticks `APP_ENV=sandbox` and $DOLLAR_SIGNS must survive.",
    "Line 3: Final line of verbatim Monarch instructions.",
  ].join("\n");

  const t1 = store.createTask({ repo: "payments-api", userMessage: multilineInstruction });
  const t2 = store.createTask({ repo: "auth-service", userMessage: "Second concurrent task" });
  const t3 = store.createTask({ repo: "docs-site", userMessage: "Third queued task" });

  // Expected exact SHA-256 of PROMPT.md
  const expectedPrompt = buildLosslessMinisterPrompt(store.get(t1.taskId));
  const expectedSha = crypto.createHash("sha256").update(expectedPrompt).digest("hex");

  // Launch 2 real concurrent OS processes
  const r1 = runner.launch(t1.taskId, { agent: "dummy" });
  const r2 = runner.launch(t2.taskId, { agent: "dummy" });
  assert.ok(r1.pid > 0 && r2.pid > 0, "Real OS PIDs must be assigned");

  // 3rd launch MUST be blocked by concurrency cap of 2 (stays QUEUED)
  assert.throws(() => runner.launch(t3.taskId, { agent: "dummy" }), /Concurrency limit reached/);
  assert.equal(store.get(t3.taskId).state, "QUEUED");

  // Wait for real process #1 to verify multiline prompt and enter WAITING state
  await waitFor(() => {
    const info = runner.getRunInfo(t1.taskId);
    return info && info.state === "WAITING" && info.promptVerified;
  });

  const waitingInfo = runner.getRunInfo(t1.taskId);
  assert.equal(waitingInfo.promptVerified.sha256, expectedSha, "Exact multiline prompt SHA-256 must match");

  // Answer the Decision Card and deliver verbatim to the live waiting process on stdin
  const dec = store.get(t1.taskId).decisionsLog.find((d) => d.status === "PENDING");
  assert.ok(dec, "Real process must have emitted a pending Decision Card");
  const answered = store.answerDecision(t1.taskId, dec.decisionId, {
    choice: "Approve and finish",
    userNote: "Exact verbatim note: ship it!",
  });
  const delivery = runner.deliverDecision(t1.taskId, answered);
  assert.equal(delivery.delivered, true);

  // Wait for real process #1 to receive exact answer and exit cleanly (code 0)
  await waitFor(() => runner.getRunInfo(t1.taskId)?.state === "EXITED");
  const exitedInfo = runner.getRunInfo(t1.taskId);
  assert.equal(exitedInfo.exitCode, 0);
  assert.equal(exitedInfo.ramMb, 0);
  assert.equal(exitedInfo.decisionReceived.chosenOption, "Approve and finish");
  assert.equal(exitedInfo.decisionReceived.userNote, "Exact verbatim note: ship it!");

  // Reap process #2 cleanly
  runner.reap(t2.taskId);
  assert.equal(runner.activeCount(), 0);
});
