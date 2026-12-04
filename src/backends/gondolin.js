/**
 * Optional Experimental Backend: Gondolin (`@earendil-works/gondolin`).
 *
 * Uses Gondolin's native TypeScript/JS SDK to spin up <1s ephemeral Alpine Linux
 * micro-VMs (via libkrun on Apple Silicon or QEMU) with host-side `httpHooks`
 * for egress allowlisting and placeholder secret injection.
 *
 * Note: Requires `npm install @earendil-works/gondolin` when enabled.
 */
export class GondolinBackend {
  constructor(config) {
    this.name = "gondolin";
    this.config = config;
    this.activeVms = new Map();
  }

  buildSpawnPlan({ envelope, agent, promptFile, blockNet = false }) {
    const allowedHosts = blockNet ? [] : this.config.gondolin.allowedHosts || [];
    return {
      backend: this.name,
      rootfsMode: this.config.gondolin.rootfsMode || "cow",
      allowedHosts,
      repo: envelope.repo,
      agent,
      promptFile,
    };
  }

  async spawnMinister({ envelope, agent, promptFile, blockNet = false, dryRun = false }) {
    const plan = this.buildSpawnPlan({ envelope, agent, promptFile, blockNet });

    if (dryRun) {
      return {
        dryRun: true,
        plan,
        session: null,
      };
    }

    let gondolin;
    try {
      gondolin = await import("@earendil-works/gondolin");
    } catch {
      throw new Error(
        "Gondolin backend selected, but '@earendil-works/gondolin' is not installed. " +
          "Run `npm install @earendil-works/gondolin` or switch backend to 'agent-sandbox' in config/regent.json."
      );
    }

    const { VM, createHttpHooks } = gondolin;
    const { httpHooks, env } = createHttpHooks({
      allowedHosts: plan.allowedHosts,
      secrets: {},
    });

    const vm = await VM.create({
      httpHooks,
      env: {
        ...env,
        APP_ENV: "sandbox",
        REGENT_TASK_ID: envelope.taskId,
      },
    });

    this.activeVms.set(envelope.taskId, vm);

    return {
      dryRun: false,
      plan,
      session: {
        backend: this.name,
        agent,
        vmTaskId: envelope.taskId,
        pid: null,
        startedAt: new Date().toISOString(),
        promptFile,
      },
    };
  }

  async reapSession(session) {
    if (!session || !session.vmTaskId) return { reaped: false, reason: "no active vm" };
    const vm = this.activeVms.get(session.vmTaskId);
    if (!vm) return { reaped: true, reason: "already closed" };

    await vm.close();
    this.activeVms.delete(session.vmTaskId);
    return { reaped: true, vmTaskId: session.vmTaskId };
  }
}
