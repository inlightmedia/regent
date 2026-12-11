import crypto from "node:crypto";

/**
 * Regent Chat Queue & Interrupt Triage Controller.
 *
 * Default behavior when Regent is busy:
 *   - New messages from the Monarch are QUEUED (non-interrupting) and processed in FIFO order.
 *
 * Emergency / Priority Override ("Send now"):
 *   - Pauses Regent's active turn and triages the interrupting message into one of 4 outcomes:
 *       1. PRIORITIZE_NEW                — pause current work, handle new urgent work first, then resume
 *       2. FINISH_CURRENT_FIRST          — finish current turn, then run the new work immediately after
 *       3. MODIFY_CURRENT_WITH_NEW_INFO  — fold new info into current task & re-plan before continuing
 *       4. ASK_MONARCH                      — ambiguous; ask the Monarch to pick (1), (2), or (3)
 */
export function triageInterrupt(currentText, interruptText) {
  const cur = (currentText || "").toLowerCase();
  const next = (interruptText || "").toLowerCase();

  // (b) Explicitly deferred / after current work? Check before generic modify verbs
  const deferSignals = [
    /\bafter (that|this)\b/,
    /\bwhen you('re| are) done\b/,
    /\bno rush\b/,
    /\blow priority\b/,
    /\bdo (this|that) next\b/,
  ];
  if (deferSignals.some((re) => re.test(next))) {
    return {
      action: "FINISH_CURRENT_FIRST",
      reason: "Non-urgent follow-up; finishing current work first, then executing this immediately after.",
    };
  }

  // (c) Does the new message modify/correct/add constraints to the current work?
  const modifySignals = [
    /\binstead\b/,
    /\bactually\b/,
    /\bchange that\b/,
    /\bupdate (that|current|this)\b/,
    /\balso make sure\b/,
    /\bdon't forget\b/,
    /\bwait[,\s]+(use|don't|make|add)\b/,
    /\bfor that\b/,
  ];
  if (modifySignals.some((re) => re.test(next))) {
    return {
      action: "MODIFY_CURRENT_WITH_NEW_INFO",
      reason: "New message modifies or adds constraints to the in-flight task; re-planning current work before continuing.",
    };
  }

  // (a) Is it clearly urgent / emergency / blocking?
  const urgentSignals = [
    /\burgent\b/,
    /\bemergency\b/,
    /\bhotfix\b/,
    /\bprod(uction)? (is )?down\b/,
    /\bp0\b/,
    /\bstop everything\b/,
    /\bdo this first\b/,
    /\bdrop everything\b/,
  ];
  if (urgentSignals.some((re) => re.test(next))) {
    return {
      action: "PRIORITIZE_NEW",
      reason: "Marked urgent/blocking; pausing current turn to handle this first, then resuming.",
    };
  }

  // If the interrupting message mentions the same repo/keyword as the current turn, it may modify it — ask!
  const sharedTokens = cur
    .split(/[^a-z0-9-]+/)
    .filter((w) => w.length >= 5 && next.includes(w));

  return {
    action: "ASK_MONARCH",
    reason: sharedTokens.length
      ? `Overlaps with current work (${sharedTokens[0]}), but priority vs. re-plan intent is ambiguous.`
      : "Priority relative to the active turn is unclear — asking the Monarch before disrupting work.",
    options: [
      "Prioritize new work first (pause current)",
      "Finish current work first, then do this",
      "Fold into current task & re-plan",
    ],
  };
}

export class RegentChatQueue {
  constructor({ onProcess, onInterrupt, turnDelayMs = 0 } = {}) {
    this.onProcess = onProcess || (() => {});
    this.onInterrupt = onInterrupt || (() => {});
    this.turnDelayMs = turnDelayMs;
    this.status = "IDLE"; // IDLE | PROCESSING | PAUSED_FOR_INTERRUPT
    this.currentTurn = null;
    this.queue = [];
    this._timer = null;
  }

  getState() {
    return {
      status: this.status,
      currentTurn: this.currentTurn
        ? {
            id: this.currentTurn.id,
            text: this.currentTurn.text,
            startedAt: this.currentTurn.startedAt,
          }
        : null,
      queued: this.queue.map((q) => ({
        id: q.id,
        text: q.text,
        queuedAt: q.queuedAt,
      })),
    };
  }

  enqueue(text) {
    const item = {
      id: `q-${crypto.randomBytes(3).toString("hex")}`,
      text,
      queuedAt: new Date().toISOString(),
    };

    if (this.status === "IDLE") {
      this._startTurn(item);
      return { queued: false, item };
    }

    this.queue.push(item);
    return { queued: true, item };
  }

  cancel(id) {
    const idx = this.queue.findIndex((q) => q.id === id);
    if (idx === -1) return false;
    this.queue.splice(idx, 1);
    return true;
  }

  sendNow(id) {
    const idx = this.queue.findIndex((q) => q.id === id);
    if (idx === -1) {
      throw new Error(`Queued message "${id}" not found.`);
    }
    const [item] = this.queue.splice(idx, 1);

    if (this.status === "IDLE" || !this.currentTurn) {
      this._startTurn(item);
      return { interrupted: false, item, triage: null };
    }

    // Pause active turn timer and run 3-way interrupt triage
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    const pausedTurn = this.currentTurn;
    this.status = "PAUSED_FOR_INTERRUPT";

    const triage = triageInterrupt(pausedTurn.text, item.text);
    this.onInterrupt({ pausedTurn, interruptItem: item, triage });

    if (triage.action === "PRIORITIZE_NEW") {
      // Put paused turn back at the front of the queue to resume right after
      this.queue.unshift({
        id: pausedTurn.id,
        text: pausedTurn.text,
        queuedAt: pausedTurn.startedAt,
      });
      this._startTurn(item);
    } else if (triage.action === "FINISH_CURRENT_FIRST") {
      // Put interrupting item right at the front of the queue, resume current turn
      this.queue.unshift(item);
      this._startTurn(pausedTurn);
    } else if (triage.action === "MODIFY_CURRENT_WITH_NEW_INFO") {
      // Merge verbatim new info into the current turn and re-plan immediately
      const merged = {
        id: pausedTurn.id,
        text: `${pausedTurn.text}\n[Interrupt update]: ${item.text}`,
        startedAt: pausedTurn.startedAt,
      };
      this._startTurn(merged);
    } else {
      // ASK_MONARCH — keep current turn paused until the Monarch picks one of the 3 options
      this.currentTurn = pausedTurn;
    }

    return { interrupted: true, pausedTurn, item, triage };
  }

  _startTurn(item) {
    this.status = "PROCESSING";
    this.currentTurn = {
      id: item.id,
      text: item.text,
      startedAt: item.startedAt || new Date().toISOString(),
    };

    const finish = () => {
      this._timer = null;
      const doneTurn = this.currentTurn;
      this.currentTurn = null;
      this.status = "IDLE";
      this.onProcess(doneTurn);

      if (this.queue.length > 0 && this.status === "IDLE") {
        const next = this.queue.shift();
        this._startTurn(next);
      }
    };

    if (this.turnDelayMs > 0) {
      this._timer = setTimeout(finish, this.turnDelayMs);
    } else {
      finish();
    }
  }
}
