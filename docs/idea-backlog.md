# Regent Idea Backlog (Research Bucket List)

A running list of high-value patterns and features gathered from open-source agent ecosystems (**OpenClaw**, **n8n / Nod**, **Pi Durable**, **T3 Code**) to consider integrating into Regent over time.

---

## 1. Proactive Anti-Drift & Follow-Through *(Highest Value — Inspired by Nod / OpenClaw)*
- **Stale Work & Half-Built Feature Detection:** A cheap Scout runs on a low-frequency `HEARTBEAT.md` schedule and checks for forgotten momentum:
  - Tasks started last week that are still half-built or sitting on unmerged `agent/*` branches.
  - Draft PRs with unanswered teammate comments or stale reviews.
  - Pending Decision Cards older than N days.
  - Half-finished Backlog items with resolved blockers.
- **Morning / Re-entry Nudge (Zero Noise):** Writes strictly `HEARTBEAT_OK` (suppressed) when everything is healthy; only surfaces a crisp, actionable prompt when something actually slipped (*"You half-built `auth-service` JWT rotation 6 days ago—want to finish it, defer it, or archive it?"*).

---

## 2. Overnight Proactive Webhooks & Durable Resume *(Inspired by OpenClaw / n8n)*
- **Verified Inbound Webhooks (via The Courier):** HMAC-verified webhooks (GitHub PR comments, CI failures, Linear/Jira assignments) filtered by a trusted-sender org allowlist (ignoring random public commenters and `[bot]` accounts).
- **Zero-RAM Durable Wait / Resume:** Reap Ministers waiting overnight for a teammate's PR reply (`0 MB` RAM) and respawn cleanly from the persisted Immutable Task Envelope when the next webhook arrives, with a wait timeout (e.g., 12h → roll into Regent's morning brief).
- **The Steward's Overnight Circuit Breaker:** Cap proactive webhook threads (`maxProactiveTurnsPerThread: 5`) and enforce a hard overnight token budget to prevent bot-to-bot ping-pong loops.

---

## 3. Crash Recovery & Session Branching *(Inspired by Pi Durable)*
- **SQLite State Checkpointing for Regent:** Persist Regent's own orchestration state, pending Decision Cards, chat queue, and scratchpad in SQLite so Mac reboots/crashes resume seamlessly.
- **Tree-Structured Session Branching:** Allow mid-stream model escalation to branch cleanly from an earlier good checkpoint instead of restarting a failed `fast`-tier Minister from scratch.

---

## 4. Institutional Memory & Git Auto-Commit *(Inspired by OpenClaw)*
- **Git-Tracked `MEMORY.md`:** Store plain-text team/repo conventions (e.g., preferred libraries, PR tone, test commands) in version-controlled markdown so overnight Ministers respond in your team's exact style with full auditability and rollback.

---

## 5. On-the-Go Decision Cards & Desktop Packaging *(Inspired by Nod / T3 Code / Tauri)*
- **Mobile Decision Forwarding (Telegram / Slack / Tailscale):** Forward *only* high-signal Monarch Decision Cards and **Inquisitor** Ready-to-Merge PR links to your phone so you can reply `1` or `2` away from your desk.
- **Standalone Tauri v2 Desktop App (~60–110 MB RAM):** Lets you close Chrome/Safari completely while keeping Regent in the macOS menu bar with native notifications and the gold-crowned `R` icon.

---

## 6. Future Courier Security Enhancements *(In `agent-sandbox`)*
- **100% Offline 3-Stage Ingress/Egress Scrubber (Zero Cloud Exposure — Never Forces Secret Rotation):**
  1. **Fast Signature + Shannon Entropy (`Gitleaks` / `detect-secrets`):** `<5ms` catch for known API key prefixes, JWTs, private keys, DB URLs, and high-entropy tokens without mangling normal words/IDs.
  2. **Offline Local Transformer NER (`GLiNER` via ONNX Runtime / Hugging Face):** Context-aware zero-shot detection of non-standard or low-entropy secrets (e.g. `"the staging password is blue-mango-42"`) running 100% locally on CPU/Apple Silicon.
  3. **Offline PII & Prompt-Injection Guard (`Microsoft Presidio` + `LLM Guard` ONNX):** Masks customer PII and detects indirect prompt-injection payloads in incoming Slack, Jira, and PR comment text before any byte reaches a cloud LLM or Minister.

---

## 7. External Work-Context Feeds (Read-Only Shuttles via Manifesto & The Courier)
- **Jira + `JIRA.md` Company Playbook:**
  - Read-only Manifesto Shuttle + HMAC-verified Jira webhooks watching tickets assigned to you and status transitions.
  - Plain-text `JIRA.md` playbook defining your company's exact workflow rules (what each Jira status means, when a ticket should enter the Regent Backlog, and what requires Monarch sign-off).
- **Slack + PagerDuty / On-Call Awareness:**
  - Scoped read-only ingestion of `@mentions`, DMs, threads you participated in (to detect implied action items or forgotten follow-ups), and `#emergency` / incident channels.
  - **On-Call Schedule Integration (PagerDuty / Opsgenie):** Regent knows when you're on call that week, watches emergency channels proactively, and asks *"An incident landed in `#prod-incidents` while you're on call—want me to spin up a read-only investigation Minister?"*
  - Any outbound Slack/Jira write stays strictly `CONFIRM`-tier in Manifesto (never posts to company channels unapproved).
- **Calendar Awareness (Read-Only):**
  - Tracks upcoming meetings for the day/week to remind you ahead of time, prep concise context briefs (e.g., before standup or a PR review), and buffer non-urgent updates into the Ephemeral Scratchpad while you're in meetings.
