import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { EphemeralScratchpad } from "../src/store/scratchpad.js";

test("EphemeralScratchpad appends silently, peeks without clearing, and drains cleanly on wake-up", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "regent-pad-"));
  const pad = new EphemeralScratchpad(dir, "regent");

  assert.equal(pad.peek().length, 0);

  pad.append({
    source: "git-pr-scout",
    category: "conflict-delegated",
    taskId: "task-101",
    summary: "Detected merge conflict on PR #42; notified payments-api Minister directly to rebase.",
  });
  pad.append({
    source: "steward",
    category: "cache-compact",
    summary: "Compacted idle web-dashboard Minister at 86% of 1h TTL.",
  });

  // Peek leaves entries intact
  assert.equal(pad.peek().length, 2);

  // Drain returns all entries and clears the scratchpad
  const drained = pad.drain();
  assert.equal(drained.length, 2);
  assert.equal(drained[0].source, "git-pr-scout");
  assert.equal(drained[1].source, "steward");
  assert.equal(pad.peek().length, 0);
  assert.equal(pad.drain().length, 0);
});
