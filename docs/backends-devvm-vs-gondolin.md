# Execution Backends: `devvm` + `nono` vs. Gondolin

Regent decouples orchestration from isolation via a pluggable `ExecutionBackend` interface (`src/backends/`). Two micro-VM backends fit Regent especially well on a 24 GB Mac:

---

## Head-to-Head Comparison

| Dimension | **`agent-sandbox` (`devvm` + `nono`)** *(Default)* | **Gondolin (`@earendil-works/gondolin`)** *(Optional)* |
| :--- | :--- | :--- |
| **Hypervisor / Guest** | Lima full Linux VM (glibc) + `nono` Linux Landlock inside VM | Minimal Alpine Linux micro-VM (`libkrun` on Apple Silicon / QEMU) |
| **Boot Time** | ~5–15s once for the shared outer VM; **<50ms** per `nono` Minister | **<1 second** per ephemeral micro-VM |
| **RAM Footprint** | 1 shared 10 GiB VM + **~0 MB** per `nono` Minister (+ cgroup cap) | Very small per-VM overhead; `memory`/`cow`/`readonly` rootfs modes |
| **Toolchain & CLI Compatibility** | **Excellent:** glibc Linux + auto-detected Node, Python, Rust, Go; unmodified `claude`, `codex`, `agy` CLIs run out of the box | **Requires care:** Alpine uses `musl` libc, so glibc binaries (`claude`, `codex`, native Node/Python wheels) need a custom rootfs image |
| **Programmatic SDK** | CLI-driven (`agent-run` over PTY + host `mcp-gateway`) | **Native TypeScript/JS SDK** (`VM.create({ httpHooks, env })`, `vm.exec`, `vm.close`) |
| **Secrets & Network** | Host-only `varlock` + `mcp-gateway` + `devvm` allowlist proxy | Host-side `httpHooks` placeholder-token injection + `allowedHosts` egress filter |

---

## Which Should You Choose?

- **Use `agent-sandbox` (`devvm` + `nono`) as your default** when running full polyglot repos and unmodified glibc coding agents (**Claude Code**, **OpenAI Codex**, **Google Antigravity**). You boot one shared `devvm` once per day, and every Minister spawns in milliseconds inside a `nono` Landlock sandbox with zero extra VM RAM.
- **Use `gondolin` (experimental backend)** when running **lightweight, ephemeral, single-task workers** (e.g., isolated test runners, build scripts, or custom TypeScript agent loops) where sub-second `<1s` hardware-VM teardown and copy-on-write/in-memory rootfs rollbacks shine—or once you build a glibc-compatible custom Gondolin image for your agent CLIs.
