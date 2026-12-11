# Regent Architecture: Monarch → Regent → Intel Scouts → Short-Lived Ministers

**Regent** (`regent`) is a zero-telemetry, ToS-safe orchestration control plane that plugs into `agent-sandbox` (`devvm` + `nono` + host-only `varlock` + `mcp-gateway`) or `gondolin`.

**The Full Court:**
- **Monarch** — You (single point of leadership; approves high-signal decisions and final PR merges)
- **Regent** — Prime Minister (filters noise, prioritizes backlog & decisions, delegates to Ministers)
- **Event-Driven Scouts** — Fast/cheap intel gatherers (`Monitor`, `Decision Context`, `Backlog Scout`, `Git & PR`)
- **Short-Lived Ministers** — Isolated task workers (`claude`, `codex`, `antigravity`), reaped immediately on completion
- **The Inquisitor** — Independent, unbiased 2-stage PR reviewer (Performance, Cleanliness, Security)
- **The Steward** — Token Treasury & efficiency analytics
- **The Courier** *(in `agent-sandbox`)* — Carries stripped-down, approved goods across the sandbox boundary (Shuttle Builder, Structural Floor, Multi-Label Decisions classifier, & Remote Org > Local Policy enforcement)

---

## 1. The Core Separation of Concerns

**Scouts gather intelligence (cheap, fast, read-only). Regent makes all strategic decisions and advises the Monarch.**

```text
┌────────────────────────────────────────────────────────────────────────────┐
│  YOU ("The Monarch") — Chat-First Control Plane UI                            │
│   • CENTER (Primary): Chat with Regent — tells you what needs your         │
│     attention MOST right now and what it recommends                        │
│   • LEFT RAIL: Regent-Prioritized Backlog + Active Minister Sessions       │
│   • RIGHT RAIL: Regent-Curated Decision Queue + Intel Scouts + PTY / MCP    │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │
                    Immutable Verbatim Task Envelopes
                  (System-enforced: zero telephone game)
                                     │
┌────────────────────────────────────▼───────────────────────────────────────┐
│  REGENT (Single Strategic Brain — Large Reasoning Model)                   │
│   • Consumes structured Intelligence Briefs from all Scouts + Ministers     │
│   • Decides how to modify, supersede, and prioritize Decision Cards        │
│   • Decides Backlog priorities (P0–P3) based on Scout research               │
│   • Proactively briefs you on what needs your attention most + recommends  │
│   • Dispatches top-priority work & reaps finished Ministers                │
└───────┬────────────────────────────┬────────────────────────────┬──────────┘
        │ (Intel Briefs UP)          │ (Intel Briefs UP)          │ (Intel Briefs UP)
        ▼                            ▼                            ▼
┌───────────────────┐    ┌────────────────────────┐    ┌─────────────────────┐
│ MONITOR SCOUT       │    │ DECISION CONTEXT SCOUT   │    │ BACKLOG SCOUT   │
│ (Haiku / Flash)   │    │ (Haiku / Flash)        │    │ (Haiku / Flash)     │
│ • Polls Ministers │    │ • Gathers fresh context│    │ • Researches queued │
│ • Detects stuck/  │    │   for all Decision     │    │   Backlog tasks,    │
│   looping agents  │    │   Cards & flags which  │    │   codebase impact & │
│ • Non-interrupting│    │   ones look stale      │    │   dependencies      │
│   side-note Q&A   │    │ • Reports to Regent    │    │ • Reports to Regent │
└─────────┬─────────┘    └────────────────────────┘    └─────────────────────┘
          │ (non-interrupting side-note queries & transcript reads)
          ▼
┌────────────────────────────────────────────────────────────────────────────┐
│  SHORT-LIVED MINISTERS (1 Task = 1 Isolated Session, Reaped on Completion) │
│   • Unmodified `claude` / `codex` / `agy` CLIs inside devvm + nono         │
│   • Per-session RAM cgroup cap + Host-Side MCP Capability Gateway          │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## 2. Event-Driven Intel Scouts (Zero Token-Wasting Polling)

All Scouts run on fast/cheap models (`Haiku`, `Flash-Lite`, `mini`) and **never spin in tight polling loops**. They wake **only on concrete system events** (transcript delta, stall watchdog, git/PR event, backlog change, decision update) and hand structured Intelligence Briefs up to Regent:

| Scout | Trigger Events (Event-Driven) | What It Does (Legwork Only) | What It Never Does |
| :--- | :--- | :--- | :--- |
| **Monitor Scout** | Transcript activity delta or stall watchdog timer | Watches Minister progress, asks **non-interrupting side-note questions**, detects stuck/looping sessions, briefs Regent | Never kills sessions or interrupts active turns |
| **Decision Context Scout** | New/answered Decision Card or Minister milestone event | Gathers codebase/session context for pending cards and flags outdated/superseded cards to Regent | Never modifies or deletes Decision Cards directly (Regent decides) |
| **Backlog Scout** | New Backlog task or Minister completion event | Researches affected repos, blockers, and dependencies on queued tasks, handing briefs to Regent | Never assigns final priorities or dispatches Ministers (Regent decides) |
| **Git & PR Scout** | Branch push, `main` update, CI check completion, or PR event | Watches all open PRs for **merge conflicts** and CI failures; reports conflicts up to Regent so a Minister resolves them (escalating to the Monarch only if a product/architecture call is needed) | Never force-pushes or merges PRs |

---

## 2.5 The Inquisitor (Unbiased PR Review & Two-Stage Merge Gate)

Before code ever reaches the Monarch for merge, it passes through **The Inquisitor**—an independent review agent with strict anti-bias isolation:

- **Zero-Bias Fresh Context:** The Inquisitor receives **zero** Regent chat history, **zero** author-Minister rationalizations, and **zero** Scout commentary. It sees only the codebase, the diff, and the immutable Monarch requirements—and builds its own deep understanding of the application before reviewing.
- **Three Review Pillars:**
  1. **Performance** (hot paths, query efficiency, memory/RAM pressure, algorithmic bottlenecks)
  2. **Code Cleanliness** (clarity, modularity, edge cases, idiomatic fit with the codebase)
  3. **Security** (auth/authz, injection, secret exposure, sandbox/boundary safety)
- **Two-Stage Gate (All Fixing Happens Silently on the Internal Plane):**
  1. **Pre-PR Review:** Runs before opening the PR (via host `mcp-gateway`). Any feedback goes straight back to the author Minister to fix—no noise to the Monarch.
  2. **Final Pre-Merge Review:** Runs after all feedback is addressed, conflicts are resolved, and CI is green. Once clean with zero remaining feedback, Regent bubbles a **Ready-to-Merge** notice with the **clickable PR link** up to the Monarch so **you** review and merge it yourself.

---

## 3. Two-Plane Communication & The Executive Signal-to-Noise Filter

### Talking to Regent While Busy: Queue-by-Default & "Send Now" Interrupt Triage
- **Default (Non-Interrupting Queue):** If you message Regent while it is busy processing your previous request, your message is queued in order right above the composer so Regent finishes cleanly without losing context.
- **Emergency Override (`Send now`):** Clicking **`Send now`** on a queued message pauses Regent's active turn and triggers a 3-way triage:
  1. **Prioritize new (`PRIORITIZE_NEW`)** — Pause current work, handle the new urgent task first, then resume.
  2. **Finish current first (`FINISH_CURRENT_FIRST`)** — Complete the in-flight turn, then immediately process the new message next.
  3. **Re-plan current (`MODIFY_CURRENT_WITH_NEW_INFO`)** — Fold the new verbatim information into the current task and re-plan before proceeding.
  4. **Ask (`ASK_MONARCH`)** — If priority or relationship to the current task is ambiguous, Regent surfaces a 3-option Decision Card so you choose.

A huge amount of coordination happens continuously between **Regent ↔ Scouts ↔ Ministers**. The Monarch must **never** be blasted with that operational noise.

### Internal Plane (Silent by Default)
- Scout sweeps, non-interrupting side-note Q&A with Ministers, stuck-agent nudges.
- Routine Minister dispatching, completion verification, and process reaping.
- Ambiguities Regent can resolve itself using codebase context + your existing verbatim instructions.
- Retiring stale/superseded Decision Cards.
- *(All logged silently on disk and inspectable on demand in the `Scouts` / `PTY` tabs—never pushed into the Monarch's chat.)*

### Executive Plane (High-Signal Only — Surfaces to the Monarch)
Regent filters out all noise and bubbles up **only** what actually moves the project forward:
1. **True Monarch-level decisions** (product, architecture, security, or priority tradeoffs Regent cannot decide unilaterally), ordered by highest impact first with Regent's clear recommendation.
2. **Project-moving inflection points** (a P0 blocker requiring your direction, a major milestone ready for your review, or the single highest-impact next priority to unlock).

---

## 4. The Golden Rule: Structural Zero-Information-Loss

- Every task carries an append-only **Immutable Task Envelope** (`userVerbatim` + `decisionsLog`).
- Regent and the Scouts can *add* research, priority rankings, and recommendations, but **cannot edit, omit, or truncate** your verbatim instructions or a Minister's raw report.
- Every Decision Card displays Regent's framing, recommendation, and Yes/No or multiple-choice buttons at the top, with the **unedited verbatim Minister report** attached underneath.

---

## 5. Token Efficiency: Pure-Orchestrator Hierarchy & Deterministic Cache Guard

### A. Pure-Orchestrator Hierarchy (Model + Thinking-Level Routing)
Expensive reasoning models never do menial legwork (tool shuffling, boilerplate edits, log scraping):
- **Regent (Main Orchestrator):**
  - For small, clearly bounded jobs (tool calls, fetching/moving data): spawns a lightweight **Subagent** with an explicit `{ modelTier: "fast", thinking: "low" }`.
  - For larger features: spawns a **Minister (Sub-Orchestrator)**.
- **Ministers (Sub-Orchestrators):**
  - Receive the immutable feature spec from Regent, break it into bounded chunks, and **delegate each chunk to right-sized Subagents** (assigning model tier + thinking level per chunk).
  - Review and validate each Subagent's output—sending it back or escalating to a stronger model if it fails validation.

### B. The Steward's Deterministic Cache Guard (Pre-Expiry Compaction)
Prompt caches give ~90% discounts on reads, but expire after provider-specific idle windows:
- **Anthropic Claude:** `5m` (API default) or `60m` (`1h` extended / Claude Code `promptCacheTtl`)
- **OpenAI (Codex / API):** `30m` (default) or `12h` (extended)
- **Google Gemini 4:** `5m` minimum sliding window (implicit, up to 24h under low load)

Instead of burning LLM tokens to watch a clock, **The Steward** runs a **100% deterministic `CacheGuard` (`src/runtime/cache-guard.js`)**:
- Tracks `{ sessionId, providerProfile, lastActivityAt, contextTokens, alreadyCompacted }`.
- When an idle session has `contextTokens >= 20,000` and reaches **85% of its cache TTL** (e.g., 51 min on Claude `1h`, 25.5 min on OpenAI `30m`, 4.25 min on `5m`), it triggers **pre-expiry compaction** while the cache is still warm (~0.1× read cost)—so when the Monarch returns later, the session resumes cheaply at a fraction of the token size instead of paying a cold cache-write penalty.
- Never double-compacts an already-compacted idle session, and skips small sessions below the token threshold.

### C. Ephemeral "While You Were Asleep" Scratchpad (`src/store/scratchpad.js`)
Routine events never wake up Regent's expensive reasoning model:
- **Direct Scout → Minister Handoffs:** If the Git & PR Scout detects a routine merge conflict or CI failure, it notifies the responsible Minister directly and appends a 1-line note to Regent's ephemeral scratchpad (`.regent/regent-scratchpad.jsonl`).
- **Batch Absorption & Drain:** The next time Regent wakes up (e.g., when the Monarch messages Regent), it calls `drain()` to absorb all pending notes in one pass, immediately clears the file, and filters out routine noise before briefing the Monarch.
- **Additional Uses:** The Steward (pre-expiry compactions, minor downgrade hints), The Inquisitor (Stage 1 Pre-PR fix loops), Monitor/Backlog/Decision Scouts (reaped sessions, P2/P3 triage), and Subagents → Minister (batching minor chunk notes).
