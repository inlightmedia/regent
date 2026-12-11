import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Ephemeral "While You Were Asleep" Scratchpad.
 *
 * Allows Scouts, The Steward, and The Inquisitor to log routine, non-urgent
 * updates without waking up Regent (saving expensive tokens and preserving
 * prompt caches). When Regent next wakes up, it calls `drain()` to absorb
 * all pending notes into its context in one batch and immediately clears the file.
 */
export class EphemeralScratchpad {
  constructor(stateDir, name = "regent") {
    if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
      throw new Error(`Invalid scratchpad name: "${name}"`);
    }
    this.filePath = path.join(stateDir, `${name}-scratchpad.jsonl`);
    fs.mkdirSync(stateDir, { recursive: true });
  }

  append({ source, category = "update", summary, taskId = null, urgent = false }) {
    if (!source || !summary) {
      throw new Error("Scratchpad entry requires both source and summary.");
    }
    const entry = {
      id: `note-${crypto.randomBytes(3).toString("hex")}`,
      timestamp: new Date().toISOString(),
      source,
      category,
      taskId,
      urgent: Boolean(urgent),
      summary: summary.trim(),
    };
    fs.appendFileSync(this.filePath, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    return entry;
  }

  peek() {
    if (!fs.existsSync(this.filePath)) return [];
    return fs
      .readFileSync(this.filePath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  }

  /**
   * Reads all pending scratchpad entries for Regent's wake-up context and
   * immediately clears the scratchpad so it never grows unbounded.
   */
  drain() {
    const entries = this.peek();
    if (fs.existsSync(this.filePath)) {
      fs.writeFileSync(this.filePath, "", { mode: 0o600 });
    }
    return entries;
  }
}
