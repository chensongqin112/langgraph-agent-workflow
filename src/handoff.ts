import type { Finding, Review, Task } from "./schemas.js";

export type TaskReport = {
  id: string;
  title: string;
  commit?: string;
  testExit?: number;
  lintExit?: number;
  typecheckExit?: number;
  attempts: number;
};

export type Handoff = {
  status: "finished" | "failed";
  reason?: string;
  repo: string;
  base: string;
  feature: string;
  featureCreated: boolean;
  taskBranch: string;
  worktree: string;
  runDir: string;
  commits: string;
  tasks: TaskReport[];
  review?: Review;
  testCommand?: string;
  lintCommand?: string;
  typecheckCommand?: string;
  auditCommand?: string;
};

export function renderReview(review: Review): string {
  const findings =
    review.findings.length === 0
      ? "None.\n"
      : review.findings
          .map((finding) => formatFinding(finding))
          .join("\n");
  return [
    "# Review",
    "",
    `Verdict: ${review.verdict}`,
    "",
    "## Findings",
    "",
    findings,
    "",
    "## Residual risk",
    "",
    review.residualRisk,
    "",
  ].join("\n");
}

export function renderHandoff(handoff: Handoff): string {
  const lines = [
    "# Handoff",
    "",
    `Status: ${handoff.status}`,
  ];
  if (handoff.reason) lines.push(`Reason: ${handoff.reason}`);
  lines.push(
    `Repo: ${handoff.repo}`,
    `Base: ${handoff.base}`,
    `Feature branch: ${handoff.feature}${handoff.featureCreated ? " (created from base)" : ""}`,
    `Task branch: ${handoff.taskBranch}`,
    `Worktree: ${handoff.worktree}`,
    `Run directory: ${handoff.runDir}`,
    handoff.testCommand ? `Test command: ${handoff.testCommand}` : "Test command: not set",
  );
  if (handoff.lintCommand) lines.push(`Lint command: ${handoff.lintCommand}`);
  if (handoff.typecheckCommand) lines.push(`Typecheck command: ${handoff.typecheckCommand}`);
  if (handoff.auditCommand) lines.push(`Audit command: ${handoff.auditCommand}`);
  lines.push("", "## Commits", "", handoff.commits || "None. Nothing was committed.", "", "## Tasks", "");
  if (handoff.tasks.length === 0) lines.push("None.");
  else lines.push(...handoff.tasks.map(formatTask));
  if (handoff.review) {
    lines.push("", "## Review", "", `Verdict: ${handoff.review.verdict}`, "");
    if (handoff.review.findings.length === 0) lines.push("Findings: none.");
    else lines.push(...handoff.review.findings.map((finding) => formatFinding(finding)));
    lines.push("", "Residual risk:", "", handoff.review.residualRisk);
  }
  lines.push(
    "",
    "## What you do",
    "",
    "Read the diff and the findings. The script does not push or merge.",
    "",
    "```bash",
    `git diff ${handoff.feature}...${handoff.taskBranch}`,
    `git checkout ${handoff.feature}`,
    `git merge --ff-only ${handoff.taskBranch}`,
    "```",
    "",
  );
  return `${lines.join("\n")}\n`;
}

export function scopeForFix(tasks: Task[], findings: Finding[]): string[] {
  const paths = new Set<string>();
  for (const task of tasks) {
    for (const entry of task.scope) paths.add(entry);
  }
  for (const finding of findings) {
    if (finding.path.trim()) paths.add(finding.path.trim());
  }
  return [...paths];
}

function formatTask(task: TaskReport): string {
  const parts = [
    task.commit ? `commit ${task.commit.slice(0, 12)}` : "not committed",
    `attempts ${task.attempts}`,
  ];
  if (task.testExit !== undefined) parts.push(`test exit ${task.testExit}`);
  if (task.lintExit !== undefined) parts.push(`lint exit ${task.lintExit}`);
  if (task.typecheckExit !== undefined) parts.push(`typecheck exit ${task.typecheckExit}`);
  return `- ${task.id}: ${task.title} — ${parts.join(", ")}`;
}

function formatFinding(finding: Finding): string {
  const where = finding.path ? ` \`${finding.path}\`` : "";
  return `- **${finding.severity}**${where} — ${finding.summary}`;
}
