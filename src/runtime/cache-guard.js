/**
 * The Steward's Deterministic Cache Guard (Zero LLM tokens).
 *
 * Monitors idle time and context size across Regent and all active Ministers.
 * When a large session approaches its provider's prompt-cache TTL (default 85%
 * of TTL), triggers pre-expiry compaction while the cache is still warm (~0.1x
 * read cost) so resuming later doesn't incur a massive cold cache-write bill.
 */

export const PROVIDER_CACHE_TTLS_SEC = {
  "claude-5m": 5 * 60,
  "claude-1h": 60 * 60,
  "openai-30m": 30 * 60,
  "openai-12h": 12 * 60 * 60,
  "gemini-4-implicit": 5 * 60,
};

export class CacheGuard {
  constructor({
    triggerAtPct = 0.85,
    minTokensToCompact = 20_000,
    onCompact = () => {},
  } = {}) {
    this.triggerAtPct = triggerAtPct;
    this.minTokensToCompact = minTokensToCompact;
    this.onCompact = onCompact;
    this.sessions = new Map(); // sessionId -> state
  }

  trackActivity({ sessionId, providerProfile = "claude-1h", contextTokens = 0, nowMs = Date.now() }) {
    const ttlSeconds = PROVIDER_CACHE_TTLS_SEC[providerProfile];
    if (!ttlSeconds) {
      throw new Error(`Unknown providerProfile "${providerProfile}".`);
    }
    this.sessions.set(sessionId, {
      sessionId,
      providerProfile,
      ttlSeconds,
      contextTokens: Number(contextTokens),
      lastActivityMs: nowMs,
      compactedSinceLastActivity: false,
    });
  }

  untrack(sessionId) {
    this.sessions.delete(sessionId);
  }

  /**
   * Pure deterministic sweep: evaluates every tracked session against `nowMs`.
   * Returns the list of sessions that triggered pre-expiry compaction.
   */
  sweep(nowMs = Date.now()) {
    const compacted = [];

    for (const s of this.sessions.values()) {
      if (s.compactedSinceLastActivity) continue;
      if (s.contextTokens < this.minTokensToCompact) continue;

      const idleSec = (nowMs - s.lastActivityMs) / 1000;
      const triggerSec = s.ttlSeconds * this.triggerAtPct;

      // Only compact BEFORE expiry (while cache is still warm!), never after it already expired
      if (idleSec >= triggerSec && idleSec < s.ttlSeconds) {
        s.compactedSinceLastActivity = true;
        const event = {
          sessionId: s.sessionId,
          providerProfile: s.providerProfile,
          idleSeconds: Math.round(idleSec),
          ttlSeconds: s.ttlSeconds,
          contextTokens: s.contextTokens,
          reason: `Reached ${Math.round((idleSec / s.ttlSeconds) * 100)}% of ${s.providerProfile} cache TTL while still warm`,
        };
        this.onCompact(event);
        compacted.push(event);
      }
    }

    return compacted;
  }
}
