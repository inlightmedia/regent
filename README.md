# Regent (`regent`)

A lightweight, zero-telemetry **Monarch → Regent → Short-Lived Ministers** control plane for orchestrating AI coding agents (`claude`, `codex`, `antigravity`) with:

- **Lossless Verbatim Task Envelopes (The Golden Rule):** Your exact, unedited messages and Decision Card clicks are stored in an append-only immutable envelope and injected verbatim into every Minister session—structurally preventing the "telephone game" where manager agents truncate or distort requirements.
- **Decision Cards:** Turns blockers into crisp Yes/No or multiple-choice decisions with both concise framing *and* the Minister's unedited verbatim report attached underneath.
- **Short-Lived Ministers & RAM Reclamation:** Tracks every active Minister's PID/process group and reaps completed or idle sessions immediately so 10–15 tasks never clog a 24 GB Mac.
- **Pluggable Security Backends:**
  - **`agent-sandbox` (default):** Plugs directly into [`inlightmedia/agent-sandbox`](https://github.com/inlightmedia/agent-sandbox) (`devvm` shared outer micro-VM + `nono` Linux Landlock per-repo sandboxes + host-only `varlock` & `mcp-gateway`).
  - **`gondolin` (optional):** Plugs into `@earendil-works/gondolin` (`<1s` Alpine Linux micro-VMs via `libkrun`/QEMU + programmable host `httpHooks`).

---

## Quick Start (Zero `npm install` Required for Default Backend)

Requires Node.js `>= 20`.

```bash
# 1. Create an immutable task envelope with your verbatim instructions
./bin/regent task create \
  --repo my-api \
  --message "Add exponential backoff (max 5 retries) to webhook delivery and log failures to dead_letter."

# 2. Preview the exact lossless prompt that will be handed to the Minister
./bin/regent prompt <task-id>

# 3. Spawn a short-lived Minister inside agent-sandbox (devvm + nono Landlock)
./bin/regent spawn --task <task-id> --agent claude --dry-run

# 4. Push a Decision Card for the Monarch (Yes/No or multiple-choice)
./bin/regent decide \
  --task <task-id> \
  --question "Should dead_letter payloads be encrypted at rest?" \
  --options "Yes (AES-256-GCM)" "No (plain JSONB)"

# 5. Record your decision (appended verbatim to the task envelope)
./bin/regent answer --task <task-id> --decision <decision-id> --choice "Yes (AES-256-GCM)"

# 6. Check active sessions & reap completed/idle Ministers to free RAM
./bin/regent status
./bin/regent reap --all-finished
```

---

## Backends: `devvm` + `nono` vs. `Gondolin`

See [docs/backends-devvm-vs-gondolin.md](docs/backends-devvm-vs-gondolin.md) for a detailed comparison and guidance on when to use `agent-sandbox` (`devvm` + `nono`) vs. `gondolin`.

Configure your backend in `config/regent.json` (or gitignored `config/regent.local.json`).

---

## Running Tests

```bash
npm test
```
