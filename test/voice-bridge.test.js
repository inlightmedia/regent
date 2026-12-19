import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { EnvelopeStore } from "../src/store/envelopes.js";
import { startUiServer } from "../src/ui/server.js";

test("Voice Mode endpoints expose hardware preflight and async Butler SSE loop", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "regent-voice-test-"));
  const config = loadConfig();
  config.stateDirResolved = tmpDir;
  const store = new EnvelopeStore(tmpDir);

  const server = await startUiServer({
    store,
    config,
    port: 0,
    host: "127.0.0.1",
    demo: true,
  });

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    // 1. Health endpoint for Tauri desktop wrapper
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.app, "regent");

    // 2. Preflight report returns real hardware telemetry
    const pfRes = await fetch(`${base}/api/voice-setup/preflight`);
    assert.equal(pfRes.status, 200);
    const pf = await pfRes.json();
    assert.ok(pf.totalRamGb > 0);
    assert.ok(["recommended", "warning", "unsupported"].includes(pf.verdict));

    // 3. Dispatch a Butler status task -> 202 Accepted + SSE completion
    const taskRes = await fetch(`${base}/api/voice-butler/tasks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ intent: "Status check on the Regent fleet" }),
    });
    assert.equal(taskRes.status, 202);
    const { taskId } = await taskRes.json();
    assert.ok(taskId);

    const sseRes = await fetch(`${base}/api/voice-butler/tasks/${taskId}/events`);
    assert.equal(sseRes.status, 200);
    const sseText = await sseRes.text();
    assert.match(sseText, /"type":"task\.completed"/);
    assert.match(sseText, /Regent fleet status/);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
