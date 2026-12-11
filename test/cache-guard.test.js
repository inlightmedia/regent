import assert from "node:assert/strict";
import test from "node:test";
import { CacheGuard } from "../src/runtime/cache-guard.js";

test("CacheGuard triggers pre-expiry compaction while warm, skips small sessions, and never double-compacts", () => {
  const triggered = [];
  const guard = new CacheGuard({
    triggerAtPct: 0.85,
    minTokensToCompact: 20_000,
    onCompact: (evt) => triggered.push(evt),
  });

  const t0 = 1_700_000_000_000;

  // Large Claude 1h session (80k tokens)
  guard.trackActivity({
    sessionId: "regent-main",
    providerProfile: "claude-1h",
    contextTokens: 80_000,
    nowMs: t0,
  });

  // Small Claude 1h session (5k tokens — should NOT be compacted)
  guard.trackActivity({
    sessionId: "small-minister",
    providerProfile: "claude-1h",
    contextTokens: 5_000,
    nowMs: t0,
  });

  // OpenAI 30m session (45k tokens)
  guard.trackActivity({
    sessionId: "codex-minister",
    providerProfile: "openai-30m",
    contextTokens: 45_000,
    nowMs: t0,
  });

  // At 20 min: neither 1h nor 30m has hit 85% yet
  assert.equal(guard.sweep(t0 + 20 * 60_000).length, 0);

  // At 26 min: OpenAI 30m (85% = 25.5m) compacts while still warm!
  const at26 = guard.sweep(t0 + 26 * 60_000);
  assert.equal(at26.length, 1);
  assert.equal(at26[0].sessionId, "codex-minister");

  // At 52 min: Claude 1h (85% = 51m) compacts regent-main, skips small-minister, does NOT re-compact codex-minister
  const at52 = guard.sweep(t0 + 52 * 60_000);
  assert.equal(at52.length, 1);
  assert.equal(at52[0].sessionId, "regent-main");

  // Sweeping again at 55 min must NOT double-compact regent-main
  assert.equal(guard.sweep(t0 + 55 * 60_000).length, 0);
  assert.equal(triggered.length, 2);
});
