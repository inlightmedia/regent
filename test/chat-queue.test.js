import assert from "node:assert/strict";
import test from "node:test";
import { RegentChatQueue, triageInterrupt } from "../src/runtime/chat-queue.js";

test("triageInterrupt classifies preempt, defer, modify/re-plan, and ambiguous ask", () => {
  const preempt = triageInterrupt(
    "Refactor auth-service",
    "URGENT: prod is down, hotfix checkout webhook immediately"
  );
  assert.equal(preempt.action, "PRIORITIZE_NEW");

  const defer = triageInterrupt(
    "Refactor auth-service",
    "After that, no rush, update the README docs"
  );
  assert.equal(defer.action, "FINISH_CURRENT_FIRST");

  const modify = triageInterrupt(
    "Add webhook retries to payments-api",
    "Actually, also make sure we encrypt the dead_letter column instead"
  );
  assert.equal(modify.action, "MODIFY_CURRENT_WITH_NEW_INFO");

  const ask = triageInterrupt(
    "Add webhook retries to payments-api",
    "Look into billing invoices in stripe"
  );
  assert.equal(ask.action, "ASK_MONARCH");
  assert.equal(ask.options.length, 3);
});

test("RegentChatQueue queues by default without interrupting, and supports Send Now preemption", async () => {
  const processed = [];
  const interrupts = [];

  const q = new RegentChatQueue({
    turnDelayMs: 60,
    onProcess: (turn) => processed.push(turn.text),
    onInterrupt: (evt) => interrupts.push(evt),
  });

  const first = q.enqueue("Task A: build feature");
  assert.equal(first.queued, false);
  assert.equal(q.getState().status, "PROCESSING");

  const second = q.enqueue("URGENT Task B: prod hotfix");
  assert.equal(second.queued, true);
  assert.equal(q.getState().queued.length, 1);

  // Interrupt immediately with Send Now -> Task B runs BEFORE Task A finishes
  const res = q.sendNow(second.item.id);
  assert.equal(res.interrupted, true);
  assert.equal(res.triage.action, "PRIORITIZE_NEW");
  assert.equal(interrupts.length, 1);

  await new Promise((r) => setTimeout(r, 200));
  assert.deepEqual(processed, ["URGENT Task B: prod hotfix", "Task A: build feature"]);
  assert.equal(q.getState().status, "IDLE");
});
