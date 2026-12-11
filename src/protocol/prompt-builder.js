/**
 * Lossless Minister Prompt Builder.
 *
 * Structurally guarantees that EVERY verbatim Monarch message and EVERY answered
 * Decision Card is delivered unedited to the Minister before any Regent research
 * or supplemental notes.
 */
export function buildLosslessMinisterPrompt(envelope) {
  const sections = [];

  sections.push(
    `# Task Envelope: ${envelope.taskId} (repo: ${envelope.repo}, branch: ${envelope.branch})`,
    "",
    "## 1. VERBATIM MONARCH INSTRUCTIONS (UNEDITED — HIGHEST PRIORITY)",
    "Follow every detail below literally. Do not drop constraints or edge cases.",
    ""
  );

  for (const msg of envelope.userVerbatim) {
    sections.push(`[${msg.timestamp}] (${msg.id}):`, msg.text, "");
  }

  const answered = (envelope.decisionsLog || []).filter((d) => d.status === "ANSWERED");
  if (answered.length > 0) {
    sections.push("## 2. RECORDED MONARCH DECISIONS (VERBATIM)", "");
    for (const dec of answered) {
      sections.push(`- Decision ${dec.decisionId}: ${dec.question}`);
      sections.push(`  Chosen: ${dec.chosenOption}`);
      if (dec.userNote) {
        sections.push(`  Verbatim Note: ${dec.userNote}`);
      }
    }
    sections.push("");
  }

  const { researchSummary, acceptanceCriteria } = envelope.pmContext || {};
  if (researchSummary || (acceptanceCriteria && acceptanceCriteria.length > 0)) {
    sections.push("## 3. REGENT SUPPLEMENTAL CONTEXT (DOES NOT OVERRIDE SECTION 1 OR 2)", "");
    if (researchSummary) {
      sections.push(researchSummary, "");
    }
    if (acceptanceCriteria && acceptanceCriteria.length > 0) {
      sections.push("Acceptance Criteria:");
      for (const item of acceptanceCriteria) {
        sections.push(`- ${item}`);
      }
      sections.push("");
    }
  }

  sections.push(
    "## 4. OPERATING RULES",
    "- Never request or read plaintext .env files or real production secrets.",
    "- Use host-provided MCP tools for schema inspection, leak scanning, or external actions.",
    "- If blocked on an ambiguous product/architecture choice, stop and report the exact options so Regent can present a Decision Card.",
    "- When complete, commit your changes on your task branch and output a concise summary + test results."
  );

  return sections.join("\n");
}
