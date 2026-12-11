import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/**
 * Immutable Verbatim Task Envelope Store.
 *
 * Enforces the Golden Rule:
 *   - `userVerbatim` and `decisionsLog` are strictly append-only.
 *   - Regent can attach research/acceptance criteria in `pmContext`, but can NEVER
 *     overwrite, truncate, or delete the Monarch's original words or decisions.
 *   - Minister reports are stored verbatim alongside any summary.
 */
export class EnvelopeStore {
  constructor(stateDir) {
    this.tasksDir = path.join(stateDir, "tasks");
    fs.mkdirSync(this.tasksDir, { recursive: true });
  }

  _envelopePath(taskId) {
    if (!/^[a-zA-Z0-9_-]+$/.test(taskId)) {
      throw new Error(`Invalid task ID: "${taskId}"`);
    }
    return path.join(this.tasksDir, taskId, "envelope.json");
  }

  _save(envelope) {
    const filePath = this._envelopePath(envelope.taskId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    envelope.updatedAt = new Date().toISOString();
    fs.writeFileSync(filePath, `${JSON.stringify(envelope, null, 2)}\n`, { mode: 0o600 });
    return envelope;
  }

  get(taskId) {
    const filePath = this._envelopePath(taskId);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Task "${taskId}" not found.`);
    }
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  }

  list() {
    if (!fs.existsSync(this.tasksDir)) return [];
    const dirs = fs.readdirSync(this.tasksDir, { withFileTypes: true }).filter((d) => d.isDirectory());
    const tasks = [];
    for (const dir of dirs) {
      const filePath = path.join(this.tasksDir, dir.name, "envelope.json");
      if (fs.existsSync(filePath)) {
        tasks.push(JSON.parse(fs.readFileSync(filePath, "utf8")));
      }
    }
    return tasks.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  }

  createTask({
    repo,
    userMessage,
    researchSummary = "",
    acceptanceCriteria = [],
    priority = "P1",
    triageReason = "",
  }) {
    if (!repo || !/^[a-zA-Z0-9._-]+$/.test(repo)) {
      throw new Error(`Invalid repo name: "${repo}"`);
    }
    if (!userMessage || !userMessage.trim()) {
      throw new Error("Verbatim userMessage is required to create a task envelope.");
    }

    const shortId = crypto.randomBytes(4).toString("hex");
    const taskId = `task-${shortId}`;
    const now = new Date().toISOString();

    const envelope = {
      taskId,
      repo,
      branch: `agent/${taskId}`,
      state: "QUEUED",
      priority,
      triageReason,
      createdAt: now,
      updatedAt: now,
      // Append-only verbatim messages from the Monarch (never modified)
      userVerbatim: [
        {
          id: `msg-${crypto.randomBytes(3).toString("hex")}`,
          timestamp: now,
          text: userMessage,
        },
      ],
      // Append-only Decision Cards & verbatim answers
      decisionsLog: [],
      // Supplemental context added by Regent (never replaces userVerbatim)
      pmContext: {
        researchSummary,
        acceptanceCriteria,
      },
      // Append-only verbatim Minister reports
      ministerReports: [],
      // Active or last-known execution session metadata for reaping
      session: null,
    };

    return this._save(envelope);
  }

  appendUserMessage(taskId, text) {
    if (!text || !text.trim()) {
      throw new Error("Message text cannot be empty.");
    }
    const envelope = this.get(taskId);
    envelope.userVerbatim.push({
      id: `msg-${crypto.randomBytes(3).toString("hex")}`,
      timestamp: new Date().toISOString(),
      text,
    });
    return this._save(envelope);
  }

  updatePmContext(taskId, { researchSummary, acceptanceCriteria }) {
    const envelope = this.get(taskId);
    if (typeof researchSummary === "string") {
      envelope.pmContext.researchSummary = researchSummary;
    }
    if (Array.isArray(acceptanceCriteria)) {
      envelope.pmContext.acceptanceCriteria = acceptanceCriteria;
    }
    return this._save(envelope);
  }

  addDecisionCard(taskId, { question, options, context = "", ministerRawReport = "" }) {
    if (!question || !question.trim()) {
      throw new Error("Decision question is required.");
    }
    if (!Array.isArray(options) || options.length < 2) {
      throw new Error("Decision Card requires at least 2 options (e.g. Yes / No).");
    }

    const envelope = this.get(taskId);
    const decision = {
      decisionId: `dec-${crypto.randomBytes(3).toString("hex")}`,
      createdAt: new Date().toISOString(),
      status: "PENDING",
      question,
      options,
      context,
      ministerRawReport,
      chosenOption: null,
      userNote: null,
      answeredAt: null,
    };
    envelope.decisionsLog.push(decision);
    envelope.state = "NEEDS_DECISION";
    this._save(envelope);
    return decision;
  }

  supersedeDecision(taskId, decisionId, reason = "Superseded by newer task progress") {
    const envelope = this.get(taskId);
    const decision = envelope.decisionsLog.find((d) => d.decisionId === decisionId);
    if (!decision) {
      throw new Error(`Decision "${decisionId}" not found in task "${taskId}".`);
    }
    if (decision.status === "ANSWERED") {
      return decision;
    }
    decision.status = "SUPERSEDED";
    decision.supersededReason = reason;
    decision.supersededAt = new Date().toISOString();

    const stillPending = envelope.decisionsLog.some((d) => d.status === "PENDING");
    if (!stillPending && envelope.state === "NEEDS_DECISION") {
      envelope.state = "WORKING";
    }
    this._save(envelope);
    return decision;
  }

  setPriority(taskId, priority, triageReason = "") {
    const envelope = this.get(taskId);
    envelope.priority = priority;
    if (triageReason) envelope.triageReason = triageReason;
    return this._save(envelope);
  }

  answerDecision(taskId, decisionId, { choice, userNote = "" }) {
    const envelope = this.get(taskId);
    const decision = envelope.decisionsLog.find((d) => d.decisionId === decisionId);
    if (!decision) {
      throw new Error(`Decision "${decisionId}" not found in task "${taskId}".`);
    }
    if (decision.status === "ANSWERED") {
      throw new Error(`Decision "${decisionId}" was already answered (immutable).`);
    }
    if (!choice || !choice.trim()) {
      throw new Error("A choice is required to answer a Decision Card.");
    }

    decision.status = "ANSWERED";
    decision.chosenOption = choice;
    decision.userNote = userNote;
    decision.answeredAt = new Date().toISOString();

    const stillPending = envelope.decisionsLog.some((d) => d.status === "PENDING");
    if (!stillPending && envelope.state === "NEEDS_DECISION") {
      envelope.state = "WORKING";
    }

    this._save(envelope);
    return decision;
  }

  supersedeDecision(taskId, decisionId, reason = "Superseded by newer task progress") {
    const envelope = this.get(taskId);
    const decision = envelope.decisionsLog.find((d) => d.decisionId === decisionId);
    if (!decision) {
      throw new Error(`Decision "${decisionId}" not found in task "${taskId}".`);
    }
    if (decision.status === "ANSWERED") {
      return decision;
    }
    decision.status = "SUPERSEDED";
    decision.supersededReason = reason;
    decision.supersededAt = new Date().toISOString();

    const stillPending = envelope.decisionsLog.some((d) => d.status === "PENDING");
    if (!stillPending && envelope.state === "NEEDS_DECISION") {
      envelope.state = "WORKING";
    }
    this._save(envelope);
    return decision;
  }

  setPriority(taskId, priority, triageReason = "") {
    const envelope = this.get(taskId);
    envelope.priority = priority;
    if (triageReason) envelope.triageReason = triageReason;
    return this._save(envelope);
  }

  recordMinisterReport(taskId, { rawOutput, diffStat = "", nextState = "COMPLETED" }) {
    const envelope = this.get(taskId);
    envelope.ministerReports.push({
      timestamp: new Date().toISOString(),
      rawOutput,
      diffStat,
    });
    envelope.state = nextState;
    return this._save(envelope);
  }

  setSession(taskId, session) {
    const envelope = this.get(taskId);
    envelope.session = session;
    if (session && envelope.state === "QUEUED") {
      envelope.state = "WORKING";
    }
    return this._save(envelope);
  }

  markReaped(taskId, reason = "completed") {
    const envelope = this.get(taskId);
    if (envelope.session) {
      envelope.session.reapedAt = new Date().toISOString();
      envelope.session.reapReason = reason;
      envelope.session.pid = null;
    }
    if (envelope.state === "COMPLETED" || envelope.state === "WORKING") {
      envelope.state = "REAPED";
    }
    return this._save(envelope);
  }
}
