import fs from "node:fs";
import path from "node:path";
import { createBackend } from "./backends/index.js";
import { loadConfig } from "./config.js";
import { buildLosslessMinisterPrompt } from "./protocol/prompt-builder.js";
import { EnvelopeStore } from "./store/envelopes.js";
import { startUiServer } from "./ui/server.js";

function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      if (key === "options") {
        const opts = [];
        while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
          opts.push(argv[++i]);
        }
        flags[key] = opts;
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
        flags[key] = argv[++i];
      } else {
        flags[key] = true;
      }
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function usage() {
  console.log(`Regent — Monarch -> Regent -> Short-Lived Ministers CLI

Usage:
  regent task create --repo <name> --message "<verbatim>" [--research "..."]
  regent task list
  regent task show <task-id>
  regent prompt <task-id>
  regent spawn --task <task-id> --agent <claude|codex|antigravity|shell> [--block-net] [--dry-run]
  regent decide --task <task-id> --question "..." --options "Opt 1" "Opt 2" [--context "..."] [--raw-report "..."]
  regent answer --task <task-id> --decision <dec-id> --choice "..." [--note "..."]
  regent status
  regent reap --task <task-id> | --all-finished
  regent ui [--port 7447] [--demo]
`);
}

export async function runCli(argv, customRoot) {
  const { positionals, flags } = parseArgs(argv);
  const cmd = positionals[0];

  if (!cmd || flags.help || cmd === "help") {
    usage();
    return;
  }

  const config = loadConfig(customRoot);
  const store = new EnvelopeStore(config.stateDirResolved);
  const backend = createBackend(config);

  if (cmd === "task") {
    const sub = positionals[1];
    if (sub === "create") {
      const env = store.createTask({
        repo: flags.repo,
        userMessage: flags.message,
        researchSummary: flags.research || "",
      });
      console.log(JSON.stringify(env, null, 2));
      return;
    }
    if (sub === "list") {
      const tasks = store.list();
      if (tasks.length === 0) {
        console.log("No tasks yet.");
        return;
      }
      for (const t of tasks) {
        const pending = t.decisionsLog.filter((d) => d.status === "PENDING").length;
        console.log(
          `${t.taskId}  [${t.state.padEnd(14)}]  repo=${t.repo}  pendingDecisions=${pending}`
        );
      }
      return;
    }
    if (sub === "show") {
      const taskId = positionals[2] || flags.task;
      console.log(JSON.stringify(store.get(taskId), null, 2));
      return;
    }
    throw new Error(`Unknown task subcommand: "${sub}"`);
  }

  if (cmd === "prompt") {
    const taskId = positionals[1] || flags.task;
    const envelope = store.get(taskId);
    console.log(buildLosslessMinisterPrompt(envelope));
    return;
  }

  if (cmd === "decide") {
    const dec = store.addDecisionCard(flags.task, {
      question: flags.question,
      options: flags.options,
      context: flags.context || "",
      ministerRawReport: flags["raw-report"] || "",
    });
    console.log(JSON.stringify(dec, null, 2));
    return;
  }

  if (cmd === "answer") {
    const dec = store.answerDecision(flags.task, flags.decision, {
      choice: flags.choice,
      userNote: flags.note || "",
    });
    console.log(JSON.stringify(dec, null, 2));
    return;
  }

  if (cmd === "spawn") {
    const taskId = flags.task;
    const agent = flags.agent || "claude";
    const envelope = store.get(taskId);

    const activeCount = store
      .list()
      .filter((t) => t.session && t.session.pid && !t.session.reapedAt).length;
    if (!flags["dry-run"] && activeCount >= config.maxConcurrentMinisters) {
      throw new Error(
        `Concurrency cap reached (${activeCount}/${config.maxConcurrentMinisters} active Ministers). Reap finished sessions first.`
      );
    }

    const promptText = buildLosslessMinisterPrompt(envelope);
    const promptFile = path.join(config.stateDirResolved, "tasks", taskId, "PROMPT.md");
    fs.writeFileSync(promptFile, promptText, { mode: 0o600 });

    const result = await backend.spawnMinister({
      envelope,
      agent,
      promptFile,
      blockNet: Boolean(flags["block-net"]),
      dryRun: Boolean(flags["dry-run"]),
    });

    if (result.session) {
      store.setSession(taskId, result.session);
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }

  if (cmd === "status") {
    const tasks = store.list();
    const active = tasks.filter((t) => t.session && !t.session.reapedAt);
    const pendingDecisions = tasks.flatMap((t) =>
      t.decisionsLog
        .filter((d) => d.status === "PENDING")
        .map((d) => ({ taskId: t.taskId, decisionId: d.decisionId, question: d.question }))
    );

    console.log(
      JSON.stringify(
        {
          backend: config.backend,
          maxConcurrentMinisters: config.maxConcurrentMinisters,
          totalTasks: tasks.length,
          activeMinisters: active.length,
          pendingDecisions,
        },
        null,
        2
      )
    );
    return;
  }

  if (cmd === "reap") {
    const targets = flags["all-finished"]
      ? store.list().filter((t) => t.state === "COMPLETED" && t.session && !t.session.reapedAt)
      : [store.get(flags.task)];

    const results = [];
    for (const t of targets) {
      const res = await backend.reapSession(t.session);
      store.markReaped(t.taskId, flags["all-finished"] ? "auto-finished" : "manual");
      results.push({ taskId: t.taskId, ...res });
    }
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  if (cmd === "ui") {
    await startUiServer({
      config,
      store,
      backend,
      port: Number(flags.port || 7447),
      host: flags.host || "127.0.0.1",
      demo: Boolean(flags.demo),
    });
    return;
  }

  throw new Error(`Unknown command: "${cmd}"`);
}
