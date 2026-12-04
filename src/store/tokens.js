import fs from "node:fs";
import path from "node:path";

/**
 * Local Token Analytics Ledger ("Minister of Finance").
 *
 * Appends per-call token usage to `.regent/tokens.jsonl` (100% local, zero telemetry)
 * and analyzes waste, prompt-cache efficiency, over-provisioned heavy calls,
 * and under-provisioned fast Ministers that need mid-stream model escalation.
 */
export class TokenLedger {
  constructor(stateDir) {
    this.filePath = path.join(stateDir, "tokens.jsonl");
    fs.mkdirSync(stateDir, { recursive: true });
  }

  record(event) {
    const entry = {
      timestamp: new Date().toISOString(),
      role: event.role || "minister",
      roleGroup: event.roleGroup || "ministers", // regent | spies | ministers | reviewer
      taskId: event.taskId || null,
      repo: event.repo || null,
      provider: event.provider || "antigravity",
      model: event.model || "unknown",
      tier: event.tier || "mid", // fast | mid | heavy
      inputTokens: Number(event.inputTokens || 0),
      outputTokens: Number(event.outputTokens || 0),
      cachedTokens: Number(event.cachedTokens || 0),
      retries: Number(event.retries || 0),
      outcome: event.outcome || "ok", // ok | rework | escalated
      taskComplexity: event.taskComplexity || "normal", // simple | normal | complex
    };
    fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    return entry;
  }

  readAll() {
    if (!fs.existsSync(this.filePath)) return [];
    return fs
      .readFileSync(this.filePath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }

  summarize() {
    const entries = this.readAll();
    let totalInput = 0;
    let totalOutput = 0;
    let totalCached = 0;

    const byRoleGroup = {
      ministers: 0,
      regent: 0,
      spies: 0,
      reviewer: 0,
    };
    const byTier = { heavy: 0, mid: 0, fast: 0 };

    const recommendations = [];

    for (const e of entries) {
      const total = e.inputTokens + e.outputTokens;
      totalInput += e.inputTokens;
      totalOutput += e.outputTokens;
      totalCached += e.cachedTokens;

      byRoleGroup[e.roleGroup] = (byRoleGroup[e.roleGroup] || 0) + total;
      byTier[e.tier] = (byTier[e.tier] || 0) + total;

      // 1. Over-provisioned waste: heavy model on a spy or simple research task
      if (e.tier === "heavy" && (e.roleGroup === "spies" || e.taskComplexity === "simple")) {
        recommendations.push({
          kind: "downgrade",
          severity: "high",
          title: `Downgrade ${e.repo || e.role} from ${e.model}`,
          detail: `Used heavy tier (${total.toLocaleString()} tok) on a ${e.taskComplexity === "simple" ? "simple" : "spy"} task. Switching to fast tier saves ~70% token weight.`,
        });
      }

      // 2. Under-provisioned thrashing: fast model retrying/reworking -> escalate mid-stream
      if (e.tier === "fast" && (e.retries >= 3 || e.outcome === "rework")) {
        recommendations.push({
          kind: "escalate",
          severity: "high",
          title: `Escalate ${e.repo || e.role} mid-stream`,
          detail: `Fast model (${e.model}) hit ${e.retries} retries (${e.outcome}). Upgrade Minister to mid/heavy tier to stop rework waste.`,
        });
      }
    }

    const totalTokens = totalInput + totalOutput;
    const cacheHitPct = totalInput > 0 ? Math.round((totalCached / totalInput) * 100) : 0;

    if (totalInput > 20_000 && cacheHitPct < 40) {
      recommendations.push({
        kind: "cache",
        severity: "medium",
        title: `Low prompt cache hit rate (${cacheHitPct}%)`,
        detail: "Keep verbatim Task Envelope prefixes stable so repeated Minister turns hit provider prompt caches.",
      });
    }

    return {
      eventCount: entries.length,
      totalTokens,
      totalInput,
      totalOutput,
      totalCached,
      cacheHitPct,
      byRoleGroup,
      byTier,
      recommendations,
    };
  }
}
