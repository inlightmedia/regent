#!/usr/bin/env node
/**
 * Verifiable Dummy Minister (Milestone 1 E2E Test Harness).
 *
 * A real OS child process that proves the entire Regent loop end-to-end
 * without burning LLM tokens:
 *   1. Reads REGENT_PROMPT_FILE verbatim (preserving multiline text & special chars).
 *   2. Emits a SHA-256 hash + verbatim echo marker so tests can verify 0 bytes lost.
 *   3. Emits a structured `[regent:decision]` request and pauses in WAITING state.
 *   4. Reads the Monarch's verbatim Decision Card answer from stdin, echoes it verbatim,
 *      and exits cleanly with code 0.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import readline from "node:readline";

const promptFile = process.env.REGENT_PROMPT_FILE || "";
if (!promptFile || !fs.existsSync(promptFile)) {
  console.error(`[dummy-minister] Missing REGENT_PROMPT_FILE: ${promptFile}`);
  process.exit(2);
}

const promptText = fs.readFileSync(promptFile, "utf8");
const promptSha256 = crypto.createHash("sha256").update(promptText).digest("hex");

console.log(
  `[regent:prompt-verified] ${JSON.stringify({
    bytes: Buffer.byteLength(promptText, "utf8"),
    sha256: promptSha256,
    lines: promptText.split(/\r?\n/).length,
  })}`
);

// Emit a Decision Card request and wait on stdin for the Monarch's answer
console.log(
  `[regent:decision] ${JSON.stringify({
    question: "Approve dummy-minister test action?",
    options: ["Approve and finish", "Abort"],
    context: `Received verbatim prompt (${Buffer.byteLength(promptText, "utf8")} bytes, sha256=${promptSha256.slice(0, 12)}).`,
    ministerRawReport: `Prompt verified verbatim. Awaiting Monarch decision on stdin.`,
  })}`
);

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const decision = JSON.parse(trimmed);
    console.log(`[regent:decision-received] ${JSON.stringify(decision)}`);
    console.log(`[dummy-minister] Resumed with choice="${decision.chosenOption}" note="${decision.userNote || ""}"`);
    console.log(`[dummy-minister] Work complete. Exiting cleanly.`);
    rl.close();
    process.exit(0);
  } catch (err) {
    console.error(`[dummy-minister] Failed to parse decision JSON: ${err.message}`);
  }
});
