import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");

function expandHome(p) {
  if (!p || typeof p !== "string") return p;
  return p.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p;
}

export function loadConfig(customRoot = REPO_ROOT) {
  const basePath = path.join(customRoot, "config", "regent.json");
  const localPath = path.join(customRoot, "config", "regent.local.json");

  const base = fs.existsSync(basePath) ? JSON.parse(fs.readFileSync(basePath, "utf8")) : {};
  const local = fs.existsSync(localPath) ? JSON.parse(fs.readFileSync(localPath, "utf8")) : {};

  const merged = {
    stateDir: local.stateDir || base.stateDir || ".regent",
    backend: process.env.REGENT_BACKEND || local.backend || base.backend || "agent-sandbox",
    maxConcurrentMinisters: Number(
      process.env.REGENT_MAX_MINISTERS || local.maxConcurrentMinisters || base.maxConcurrentMinisters || 6
    ),
    idleReapMinutes: Number(local.idleReapMinutes || base.idleReapMinutes || 15),
    ministerMemoryCapMb: Number(local.ministerMemoryCapMb || base.ministerMemoryCapMb || 1536),
    activeProvider: process.env.REGENT_PROVIDER || local.activeProvider || base.activeProvider || "antigravity",
    activeModels: {
      ...(base.activeModels || {}),
      ...(local.activeModels || {}),
    },
    providers: {
      ...(base.providers || {}),
      ...(local.providers || {}),
    },
    agentSandbox: {
      ...(base.agentSandbox || {}),
      ...(local.agentSandbox || {}),
    },
    gondolin: {
      ...(base.gondolin || {}),
      ...(local.gondolin || {}),
    },
  };

  merged.stateDirResolved = path.isAbsolute(merged.stateDir)
    ? merged.stateDir
    : path.resolve(customRoot, merged.stateDir);

  if (merged.agentSandbox.workspaceDir) {
    merged.agentSandbox.workspaceDir = expandHome(merged.agentSandbox.workspaceDir);
  }
  if (merged.agentSandbox.repoPath && !path.isAbsolute(merged.agentSandbox.repoPath)) {
    merged.agentSandbox.repoPath = path.resolve(customRoot, merged.agentSandbox.repoPath);
  }

  return merged;
}
