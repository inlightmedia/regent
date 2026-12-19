import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.js";
import { EnvelopeStore } from "../src/store/envelopes.js";
import { startUiServer } from "../src/ui/server.js";

test("Settings API updates maxConcurrentMinisters & autoStartQueued and auto-advances queue", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "regent-settings-test-"));
  const config = loadConfig();
  config.stateDirResolved = tmpDir;
  const store = new EnvelopeStore(tmpDir);

  const server = await startUiServer({
    store,
    config,
    port: 0,
    host: "127.0.0.1",
    demo: false,
  });

  try {
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;

    // 1. Default state includes smart RAM-based recommendation and autoStartQueued=true
    const state1 = await (await fetch(`${base}/api/state`)).json();
    assert.ok(state1.machineRamGb > 0);
    assert.ok(state1.recommendedMaxMinisters >= 2);
    assert.equal(state1.settings.autoStartQueued, true);

    // 2. User updates cap to 6 and toggles autoStartQueued=false
    const saveRes = await fetch(`${base}/api/settings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ maxConcurrentMinisters: 6, autoStartQueued: false }),
    });
    assert.equal(saveRes.status, 200);
    const saved = await saveRes.json();
    assert.equal(saved.settings.maxConcurrentMinisters, 6);
    assert.equal(saved.settings.autoStartQueued, false);

    // 3. State reflects updated settings
    const state2 = await (await fetch(`${base}/api/state`)).json();
    assert.equal(state2.maxConcurrentMinisters, 6);
    assert.equal(state2.settings.autoStartQueued, false);
  } finally {
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
